import { shiftedReserve } from './cabinet';
import { applyReadyCircuit, railFreeModules, readyCircuits, readyPartWidths } from './circuit-library';
import {
  activeBoard,
  addCircuit,
  discardCircuitRecord,
  deleteDevice,
  fieldFreeModules,
  largestOpenSpan,
  newId,
  planSpans,
  structuralIssues,
  updateCircuit,
  updateDevice,
  type CommandResult,
  type OccupiedSpan,
} from './document';
import { assignNamedBoardFeeds, collectFeedGaps, connectDefinedSupply, feedGapPrefix, isFeedGapKey, isMeterTemplate, sharedControlDeviceId, supplyParentFor, type FeedGap } from './feed-structure';
import { settleInstallation } from './installation';
import { addEmptyBoard, renameActiveBoard, selectBoard, setBoardFeed } from './multi-board';
import type { ImportedScheduleRow } from './schedule-import';
import type { PanelBoard, PanelCircuit, PanelDevice, PanelDocument } from './types';

export type ScheduleBuildMode = 'initial' | 'add' | 'metadata' | 'compose' | 'rearrange';

export interface BuildRowReport {
  readonly circuitId: string;
  readonly circuitNumber: string;
  readonly status: 'ready' | 'missing' | 'no-template' | 'no-space' | 'reserve' | 'exists' | 'control' | 'feed-gap';
  readonly message: string;
  readonly modules: number;
}

export interface BuildPreview {
  readonly rows: readonly BuildRowReport[];
  readonly modulesNeeded: number;
  readonly modulesFree: number;
  readonly missingSections: readonly string[];
  readonly collisions: readonly string[];
  readonly shared: readonly string[];
  readonly reserves: readonly string[];
  readonly canEnlarge: boolean;
  readonly blocked: boolean;
  /** Geometric capacity only. It is not a thermal or standards check. */
  readonly capacityNote?: string;
  /** User-named feed links that are not on the board. A full build stays blocked until they are completed or explicitly allowed. */
  readonly feedGaps: readonly FeedGap[];
}

export function circuitDisplayNumber(circuit: PanelCircuit, index: number): string {
  const number = circuit.circuitNumber?.trim();
  if (number) return number;
  const name = circuit.name.trim();
  if (name) return name;
  return String(index + 1);
}

export function fillMissingNumbers(document: PanelDocument): CommandResult {
  const board = activeBoard(document);
  const taken = new Set(board.circuits.map((circuit) => circuit.circuitNumber?.trim() ?? '').filter(Boolean));
  let next = 1;
  const circuits = board.circuits.map((circuit) => {
    if (circuit.circuitNumber?.trim() || circuit.reserve) return circuit;
    while (taken.has(String(next))) next += 1;
    const circuitNumber = String(next);
    taken.add(circuitNumber);
    next += 1;
    return { ...circuit, circuitNumber };
  });
  return {
    ok: true,
    document: { ...document, boards: document.boards.map((item) => (item.id === board.id ? { ...board, circuits } : item)) },
  };
}

export function numberBySection(document: PanelDocument): CommandResult {
  const board = activeBoard(document);
  const counters = new Map<string, number>();
  const circuits = board.circuits.map((circuit) => {
    if (circuit.circuitNumber?.trim()) return circuit;
    const key = circuit.sectionId ?? '';
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return { ...circuit, circuitNumber: String(next) };
  });
  return {
    ok: true,
    document: { ...document, boards: document.boards.map((item) => (item.id === board.id ? { ...board, circuits } : item)) },
  };
}

/** Moves a row in the stored list. Circuit numbers stay as written. */
export function moveScheduleRow(document: PanelDocument, circuitId: string, delta: number): CommandResult {
  const board = activeBoard(document);
  const index = board.circuits.findIndex((circuit) => circuit.id === circuitId);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= board.circuits.length) return { ok: true, document };
  const circuits = [...board.circuits];
  const [row] = circuits.splice(index, 1);
  circuits.splice(next, 0, row!);
  return { ok: true, document: replaceBoard(document, { ...board, circuits }) };
}

export function addScheduleRow(document: PanelDocument, input: Partial<PanelCircuit> & { description?: string }): CommandResult {
  const created = addCircuit(document, input.name?.trim() || input.description?.trim() || 'מעגל', input.description ?? '');
  if (!created.ok) return created;
  const circuit = activeBoard(created.document).circuits.at(-1);
  if (!circuit) return created;
  return updateCircuit(created.document, circuit.id, {
    ...input,
    listKind: input.listKind ?? 'circuit',
    origin: input.origin ?? 'manual',
  });
}

export function rowsFromImport(document: PanelDocument, rows: readonly ImportedScheduleRow[], selected?: readonly number[]): CommandResult {
  const indexes = new Set(selected ?? rows.map((_, index) => index));
  let current = document;
  rows.forEach((row, index) => {
    if (!indexes.has(index)) return;
    if (row.sectionName.trim()) {
      const ensured = ensureNamedSection(current, row.sectionName);
      if (ensured.ok) current = ensured.document;
    }
    const section = activeBoard(current).sections.find((item) => item.name === row.sectionName.trim());
    const added = addScheduleRow(current, {
      name: row.description || row.circuitNumber || 'מעגל',
      description: row.description,
      circuitNumber: row.circuitNumber || null,
      templateId: resolveTemplateId(row.templateId),
      cable: row.cable || null,
      phase: row.phase,
      poles: row.poles,
      amps: row.amps,
      curve: row.curve,
      kiloAmps: row.kiloAmps,
      powerKw: row.powerKw,
      loadAmps: row.loadAmps,
      outletCount: row.outletCount,
      copies: row.copies,
      rcdGroupKey: row.rcdGroupKey || null,
      reserve: row.reserve,
      listKind: row.listKind,
      linkedCircuitNumber: row.linkedCircuitNumber || null,
      sectionId: section?.id ?? null,
      missingKeys: row.missingKeys,
      raw: row.raw,
      origin: row.origin,
      busbarName: row.busName.trim() || null,
      controlGroupKey: row.controlGroup.trim() || null,
      controlVoltage: row.controlVoltage.trim() || null,
      coilVoltage: row.coilVoltage.trim() || null,
      controlSupplyKind: row.controlSupplyKind || null,
      feedsBoardName: row.feedsBoard.trim() || null,
      planningRole: isMeterTemplate(resolveTemplateId(row.templateId)) ? 'auxiliary' : 'outgoing',
      values: templateValues(row),
    });
    if (added.ok) current = added.document;
  });
  return { ok: true, document: current };
}

function templateValues(row: ImportedScheduleRow): Record<string, string> {
  const values: Record<string, string> = {};
  if (row.amps != null) values.amps = String(row.amps);
  if (row.poles != null) values.poles = String(row.poles);
  if (row.curve) values.curve = row.curve;
  if (row.kiloAmps != null) values.ka = String(row.kiloAmps);
  if (row.phase === 'L1L2L3') values.phase = '3';
  if (row.phase === 'L1' || row.phase === 'L2' || row.phase === 'L3') values.phase = '1';
  for (const piece of row.options.split(/[;\n]/)) {
    const [key, raw] = piece.split('=');
    const name = key?.trim();
    if (!name || raw == null) continue;
    values[name] = raw.trim();
  }
  return values;
}

function resolveTemplateId(value: string | null): string | null {
  if (!value) return null;
  const library = readyCircuits();
  const found = library.find((item) => item.id === value || item.title === value);
  return found?.id ?? null;
}

function primaryDevice(document: PanelDocument, circuit: PanelCircuit): PanelDevice | null {
  const board = activeBoard(document);
  const bound = (circuit.bindings ?? []).map((binding) => board.devices.find((device) => device.id === binding.deviceId)).filter((device): device is PanelDevice => Boolean(device));
  const role = bound.find((device) => /מא״ז|מפסק|rcd|rcbo/i.test(device.scheduleRole ?? device.rating.description));
  if (role) return role;
  return board.devices.find((device) => device.circuitId === circuit.id && device.shared !== true) ?? null;
}

export function patchScheduleCircuit(document: PanelDocument, circuitId: string, patch: Partial<Omit<PanelCircuit, 'id'>>): CommandResult {
  const updated = updateCircuit(document, circuitId, patch);
  if (!updated.ok) return updated;
  const circuit = activeBoard(updated.document).circuits.find((item) => item.id === circuitId);
  if (!circuit) return updated;
  const device = primaryDevice(updated.document, circuit);
  if (!device || circuit.manualOverride) return updated;
  const rating = {
    ...device.rating,
    amps: patch.amps !== undefined ? patch.amps : device.rating.amps,
    curve: patch.curve !== undefined ? patch.curve : device.rating.curve,
    kiloAmps: patch.kiloAmps !== undefined ? patch.kiloAmps : device.rating.kiloAmps,
  };
  const moved = updateDevice(updated.document, device.id, {
    rating,
    poles: patch.poles ?? device.poles,
    sectionId: patch.sectionId ?? device.sectionId,
  });
  return moved.ok ? moved : updated;
}

export function reflectDeviceRating(document: PanelDocument, deviceId: string, rating: PanelDevice['rating'], poles?: number): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  const written = updateDevice(document, deviceId, { rating, poles: poles ?? device.poles });
  if (!written.ok || !device.circuitId) return written;
  const circuit = activeBoard(written.document).circuits.find((item) => item.id === device.circuitId);
  if (!circuit) return written;
  const sameRole = (circuit.bindings ?? []).filter((binding) => binding.role === (device.scheduleRole ?? device.rating.description));
  if (sameRole.length > 1 && !sameRole.some((binding, index) => binding.deviceId === device.id && index === 0)) return written;
  const descriptionChanged = rating.description !== device.rating.description && rating.description.trim().length > 0;
  return updateCircuit(written.document, circuit.id, {
    amps: rating.amps,
    curve: rating.curve,
    kiloAmps: rating.kiloAmps,
    poles: poles ?? circuit.poles,
    ...(descriptionChanged ? { description: rating.description, name: rating.description } : {}),
  });
}

export function reflectDeviceRatings(
  document: PanelDocument,
  deviceIds: readonly string[],
  patch: Partial<PanelDevice['rating']>,
): CommandResult {
  let current = document;
  for (const id of deviceIds) {
    const device = activeBoard(current).devices.find((item) => item.id === id);
    if (!device) continue;
    const next = reflectDeviceRating(current, id, { ...device.rating, ...patch });
    if (next.ok) current = next.document;
  }
  return { ok: true, document: current };
}

function reportFor(document: PanelDocument, circuit: PanelCircuit, claimed: readonly OccupiedSpan[] = []): { row: BuildRowReport; spans: OccupiedSpan[] } {
  const number = circuitDisplayNumber(circuit, activeBoard(document).circuits.indexOf(circuit));
  const plain = (status: BuildRowReport['status'], message: string, modules = 0): { row: BuildRowReport; spans: OccupiedSpan[] } => ({
    row: { circuitId: circuit.id, circuitNumber: number, status, message, modules },
    spans: [],
  });
  if (circuit.reserve) return plain('reserve', 'רזרבה בלי ציוד');
  if (circuit.listKind === 'control' && !circuit.templateId) return plain('control', 'שורת פיקוד בלי תבנית ציוד');
  if (!circuit.templateId) return plain('no-template', 'אין תבנית, הציוד לא נבנה');
  const spec = readyCircuits().find((item) => item.id === circuit.templateId);
  if (!spec) return plain('missing', 'התבנית לא נמצאה');
  const missing = (circuit.missingKeys ?? []).filter((key) => !isFeedGapKey(key));
  if (missing.length > 0) return plain('missing', `חסר: ${missing.join(', ')}`);
  const widths = readyPartWidths(spec, circuit.values ?? {}, circuit.copies ?? 1);
  const modules = widths.reduce((sum, width) => sum + width, 0);
  const board = activeBoard(document);
  const planned = planSpans(board, circuit.sectionId ?? null, widths, claimed);
  if (!planned && !(circuit.bindings && circuit.bindings.length > 0)) {
    const section = circuit.sectionId ? board.sections.find((item) => item.id === circuit.sectionId) : null;
    const name = section?.name ?? 'הלוח';
    const largest = largestOpenSpan(board, circuit.sectionId ?? null, claimed);
    const widest = widths.reduce((best, width) => Math.max(best, width), 0);
    const message = widest > largest
      ? `בשדה ${name} אין רצף פנוי של ${widest} מודולים. הרצף הגדול הוא ${largest}. חסרים ${widest - largest} מודולים ברצף.`
      : `בשדה ${name} אין מסילה שקולטת את אביזרי המעגל ברצף. נדרשים ${modules} מודולים, והרצף הגדול הוא ${largest}.`;
    return plain('no-space', message, modules);
  }
  if ((circuit.bindings?.length ?? 0) > 0) return plain('exists', 'כבר הוצב', modules);
  const gaps = collectFeedGaps(document).filter((gap) => gap.circuitIds.includes(circuit.id));
  if (gaps.length > 0) {
    const detail = gaps.map((gap) => `${feedGapPrefix(gap.kind)}:${gap.name}`).join(', ');
    return { row: plain('feed-gap', `חסר קשר הזנה: ${detail}`, modules).row, spans: planned ?? [] };
  }
  return { row: plain('ready', 'אפשר ליצור', modules).row, spans: planned ?? [] };
}

export function previewScheduleBuild(document: PanelDocument, mode: ScheduleBuildMode = 'add'): BuildPreview {
  const board = activeBoard(document);
  const claimed = new Map<string, OccupiedSpan[]>();
  const rows = board.circuits.map((circuit) => {
    const key = circuit.sectionId ?? '';
    const spans = claimed.get(key) ?? [];
    const assessed = reportFor(document, circuit, spans);
    if (assessed.row.status === 'ready' || assessed.row.status === 'feed-gap') claimed.set(key, [...spans, ...assessed.spans]);
    return assessed.row;
  });
  const modulesNeeded = rows.reduce((sum, row) => sum + (row.status === 'ready' || row.status === 'feed-gap' ? row.modules : 0), 0);
  const modulesFree = board.rails.reduce((sum, rail) => sum + railFreeModules(document, rail.id), 0);
  const missingSections = board.circuits.filter((circuit) => circuit.sectionId && !board.sections.some((section) => section.id === circuit.sectionId)).map((circuit) => circuitDisplayNumber(circuit, 0));
  const reserves = board.rails.flatMap((rail) => (rail.reservedRanges ?? []).map((range) => `${rail.id}:${range.start}+${range.width}`));
  const shared = board.devices.filter((device) => device.shared).map((device) => device.tag);
  const collisions = structuralIssues(document).map((issue) => issue.message);
  const feedGaps = collectFeedGaps(document);
  const blocked = mode === 'rearrange'
    ? false
    : rows.some((row) => row.status === 'no-space' || row.status === 'missing' || row.status === 'feed-gap');
  return {
    rows,
    modulesNeeded,
    modulesFree,
    missingSections,
    collisions,
    shared,
    reserves,
    canEnlarge: modulesNeeded > modulesFree,
    blocked,
    feedGaps,
  };
}

function foldBuilt(before: PanelDocument, after: PanelDocument, targetId: string): CommandResult {
  const previousDevices = new Set(activeBoard(before).devices.map((device) => device.id));
  const previousCircuits = new Set(activeBoard(before).circuits.map((circuit) => circuit.id));
  let current = after;
  const board = activeBoard(current);
  const newcomers = board.devices.filter((device) => !previousDevices.has(device.id));
  const extras = board.circuits.filter((circuit) => !previousCircuits.has(circuit.id));
  const mainExtra = extras[0];
  for (const device of newcomers) {
    if (device.circuitId && device.circuitId !== mainExtra?.id) continue;
    const patched = updateDevice(current, device.id, { circuitId: targetId, scheduleRole: device.rating.description || null });
    if (!patched.ok) return patched;
    current = patched.document;
  }
  const bindings = newcomers.filter((device) => !device.circuitId || device.circuitId === mainExtra?.id || device.circuitId === targetId).map((device) => ({
    bindingId: newId('bind'),
    role: device.rating.description || device.tag,
    deviceId: device.id,
  }));
  const noted = updateCircuit(current, targetId, { bindings });
  if (noted.ok) current = noted.document;
  for (const extra of extras.slice(1)) {
    const linked = updateCircuit(current, extra.id, { parentCircuitId: targetId });
    if (linked.ok) current = linked.document;
  }
  if (mainExtra) {
    const dropped = discardCircuitRecord(current, mainExtra.id, targetId);
    if (!dropped.ok) return dropped;
    current = dropped.document;
  }
  return { ok: true, document: current };
}

function buildOne(document: PanelDocument, circuit: PanelCircuit): CommandResult {
  if (!circuit.templateId || circuit.reserve) return { ok: true, document };
  const prepared = connectDefinedSupply(document);
  const board = activeBoard(prepared);
  const parent = supplyParentFor(prepared, circuit);
  const controlId = sharedControlDeviceId(board, circuit);
  const built = applyReadyCircuit(prepared, {
    templateId: circuit.templateId,
    values: {
      ...(circuit.values ?? {}),
      ...(circuit.amps != null ? { amps: String(circuit.amps) } : {}),
      ...(circuit.poles != null ? { poles: String(circuit.poles) } : {}),
      ...(circuit.curve ? { curve: circuit.curve } : {}),
      ...(circuit.kiloAmps != null ? { ka: String(circuit.kiloAmps) } : {}),
      ...(circuit.phase === 'L1L2L3' ? { phase: '3' } : {}),
    },
    description: circuit.description || circuit.name,
    cable: circuit.cable ?? '',
    busId: parent?.id ?? null,
    sectionId: circuit.sectionId ?? null,
    railId: null,
    host: 'din',
    copies: circuit.copies ?? 1,
    controlMode: controlId ? 'existing' : 'new',
    controlDeviceId: controlId,
    shareControl: Boolean(controlId),
    controlVoltage: circuit.controlVoltage ?? '',
    coilVoltage: circuit.coilVoltage ?? '',
    controlSupplyKind: circuit.controlSupplyKind ?? '',
  });
  if (!built.ok) return built;
  const folded = foldBuilt(prepared, built.document, circuit.id);
  if (!folded.ok || !circuit.controlGroupKey?.trim()) return folded;
  const owned = activeBoard(folded.document).devices.find((device) => device.circuitId === circuit.id && /פיקוד/.test(`${device.scheduleRole ?? ''} ${device.rating.description}`));
  if (!owned) return folded;
  const shared = updateDevice(folded.document, owned.id, { shared: true });
  if (!shared.ok) return folded;
  const noted = updateCircuit(shared.document, circuit.id, { sharedControlDeviceId: owned.id });
  return noted.ok ? noted : shared;
}

export function commitScheduleBuild(
  document: PanelDocument,
  input: { mode: ScheduleBuildMode; circuitIds?: readonly string[]; allowPartial?: boolean; allowMissingFeeds?: boolean; enlarge?: boolean },
): CommandResult & { preview: BuildPreview } {
  let current = connectDefinedSupply(document);
  let capacityNote = '';
  if (input.enlarge) {
    const grown = growShortFields(current);
    current = grown.document;
    capacityNote = grown.note;
  }
  if (input.mode === 'rearrange') {
    const arranged = rearrange(current);
    return { ...arranged, preview: previewScheduleBuild(arranged.ok ? arranged.document : current, 'rearrange') };
  }
  if (input.mode === 'metadata') {
    return { ok: true, document: current, preview: previewScheduleBuild(current, 'metadata') };
  }
  const preview = previewScheduleBuild(current, input.mode);
  const chosen = new Set(input.circuitIds ?? preview.rows.map((row) => row.circuitId));
  const feedFailing = preview.rows.filter((row) => chosen.has(row.circuitId) && row.status === 'feed-gap');
  const failing = preview.rows.filter((row) => chosen.has(row.circuitId) && (row.status === 'no-space' || row.status === 'missing'));
  if ((feedFailing.length > 0 && !input.allowMissingFeeds) || (failing.length > 0 && !input.allowPartial)) {
    const gapNames = preview.feedGaps.map((gap) => `${gap.name} (${gap.circuitNumbers.join(', ')})`).join(' · ');
    const detail = failing.slice(0, 4).map((row) => `${row.circuitNumber}: ${row.message}`).join(' ');
    const message = [
      feedFailing.length > 0 && !input.allowMissingFeeds ? `חסרים קשרי הזנה שהוגדרו. ${gapNames}` : '',
      failing.length > 0 && !input.allowPartial ? `יש שורות שלא נבנו. לא נשמר חלק מהלוח. ${detail}` : '',
    ].filter(Boolean).join(' ');
    return { ok: false, document, message, preview: { ...preview, capacityNote } };
  }
  const targets = activeBoard(current).circuits.filter((circuit) => {
    if (!chosen.has(circuit.id)) return false;
    const row = preview.rows.find((item) => item.circuitId === circuit.id);
    if (!row || row.status === 'reserve' || row.status === 'control' || row.status === 'no-template') return false;
    if (input.mode === 'add' && row.status === 'exists') return false;
    if (input.mode === 'compose') return Boolean(circuit.templateId);
    if (row.status === 'feed-gap') return input.allowMissingFeeds === true;
    return row.status === 'ready';
  });
  if (input.mode === 'compose') {
    for (const circuit of targets) {
      const board = activeBoard(current);
      const privateDevices = board.devices.filter((device) => device.circuitId === circuit.id && device.shared !== true);
      for (const device of privateDevices) {
        const removed = deleteDevice(current, device.id);
        if (!removed.ok) return { ...removed, preview };
        current = removed.document;
      }
      const cleared = updateCircuit(current, circuit.id, { bindings: [] });
      if (cleared.ok) current = cleared.document;
    }
  }
  let applied = 0;
  for (const circuit of targets) {
    const step = buildOne(current, activeBoard(current).circuits.find((item) => item.id === circuit.id) ?? circuit);
    if (!step.ok) {
      if (!input.allowPartial) return { ok: false, document, message: step.message, preview };
      continue;
    }
    current = step.document;
    applied += 1;
  }
  if (applied === 0 && targets.length > 0) return { ok: false, document, message: 'אף מעגל לא נבנה', preview: { ...previewScheduleBuild(current, input.mode), capacityNote } };
  const settled = { ...current, boards: current.boards.map((board) => settleInstallation(board)) };
  const linked = stampFeedGaps(assignNamedBoardFeeds(settled));
  return { ok: true, document: linked, preview: { ...previewScheduleBuild(linked, input.mode), capacityNote } };
}

function stampFeedGaps(document: PanelDocument): PanelDocument {
  let current = document;
  for (const board of document.boards) {
    const view = { ...current, activeBoardId: board.id };
    const gaps = collectFeedGaps(view);
    const extra = new Map<string, string[]>();
    for (const gap of gaps) {
      const key = `${feedGapPrefix(gap.kind)}:${gap.name}`;
      for (const id of gap.circuitIds) {
        const list = extra.get(id) ?? [];
        if (!list.includes(key)) list.push(key);
        extra.set(id, list);
      }
    }
    const active = activeBoard(view);
    const circuits = active.circuits.map((circuit) => {
      const kept = (circuit.missingKeys ?? []).filter((key) => !isFeedGapKey(key));
      const next = [...kept, ...(extra.get(circuit.id) ?? [])];
      const previous = circuit.missingKeys ?? [];
      if (next.length === previous.length && next.every((key, index) => key === previous[index])) return circuit;
      return { ...circuit, missingKeys: next };
    });
    current = replaceBoard(current, { ...active, circuits });
  }
  return current;
}

function rearrange(document: PanelDocument): CommandResult {
  const board = activeBoard(document);
  const order = new Map(board.circuits.map((circuit, index) => [circuit.id, index + 1]));
  let devices = [...board.devices];
  for (const section of board.sections) {
    const rails = board.rails.filter((rail) => rail.sectionId === section.id).sort((a, b) => a.order - b.order);
    const manual = new Set(board.circuits.filter((circuit) => circuit.manualOverride).map((circuit) => circuit.id));
    const moving = devices.filter((device) => device.sectionId === section.id && device.shared !== true && device.layout?.host !== 'plate' && device.layout?.host !== 'door' && !manual.has(device.circuitId ?? '')).sort((a, b) => (order.get(a.circuitId ?? '') ?? 0) - (order.get(b.circuitId ?? '') ?? 0));
    const fixed = devices.filter((device) => device.sectionId === section.id && (device.shared === true || device.layout?.host === 'plate' || device.layout?.host === 'door' || manual.has(device.circuitId ?? '')));
    const ltr = board.mountDirection === 'ltr';
    let cursorRail = 0;
    let cursor = ltr ? (rails[0]?.modules ?? 0) : 0;
    const placed = new Map<string, { railId: string; moduleIndex: number }>();
    for (const device of moving) {
      let parked = false;
      while (cursorRail < rails.length) {
        const rail = rails[cursorRail]!;
        const index = ltr ? cursor - device.widthModules : cursor;
        const reserved = index >= 0 && (rail.reservedRanges ?? []).some((range) => index < range.start + range.width && index + device.widthModules > range.start);
        const blocked = index >= 0 && fixed.some((item) => item.railId === rail.id && index < item.moduleIndex + item.widthModules && index + device.widthModules > item.moduleIndex);
        if (index >= 0 && !reserved && !blocked && index + device.widthModules <= rail.modules) {
          placed.set(device.id, { railId: rail.id, moduleIndex: index });
          cursor = ltr ? index : index + device.widthModules;
          parked = true;
          break;
        }
        cursor += ltr ? -1 : 1;
        const exhausted = ltr ? cursor - device.widthModules < 0 : cursor >= rail.modules;
        if (exhausted) {
          cursorRail += 1;
          const next = rails[cursorRail];
          cursor = next ? (ltr ? next.modules : 0) : 0;
        }
      }
      if (!parked) return { ok: false, document, message: 'אין מקום לסידור מחדש בלי להזיז ציוד משותף' };
    }
    devices = devices.map((device) => {
      const next = placed.get(device.id);
      return next ? { ...device, railId: next.railId, moduleIndex: next.moduleIndex } : device;
    });
  }
  const next = { ...document, boards: document.boards.map((item) => (item.id === board.id ? { ...board, devices } : item)) };
  const issues = structuralIssues(next);
  if (issues.length > 0) return { ok: false, document, message: issues[0]!.message };
  return { ok: true, document: next };
}

export function suggestEnlarge(document: PanelDocument): { rows: number; modules: number; fields: number } {
  const board = activeBoard(document);
  const perField = Math.max(1, ...board.sections.map((section) => board.rails.filter((rail) => rail.sectionId === section.id).length));
  return {
    rows: perField,
    modules: board.rails[0]?.modules ?? 18,
    fields: Math.max(1, board.sections.length),
  };
}

function fieldCapacity(board: PanelBoard): string {
  return board.sections.map((section) => {
    const rails = board.rails.filter((rail) => rail.sectionId === section.id);
    return `${section.name}: ${rails.length} מסילות × ${rails[0]?.modules ?? 0}, פנוי ${fieldFreeModules(board, section.id)}`;
  }).join(' · ');
}

function widenField(document: PanelDocument, sectionId: string, modules: number): PanelDocument {
  const board = activeBoard(document);
  const rails = board.rails.map((rail) => (rail.sectionId === sectionId
    ? { ...rail, modules, reservedRanges: shiftedReserve(rail, modules) }
    : rail));
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? { ...board, rails } : item)) };
}

function addFieldRail(document: PanelDocument, sectionId: string): PanelDocument {
  const board = activeBoard(document);
  const rails = board.rails.filter((rail) => rail.sectionId === sectionId);
  const sample = rails[rails.length - 1];
  if (!sample || rails.length >= 24) return document;
  const rail = {
    id: newId('rail'),
    sectionId,
    order: Math.max(-1, ...rails.map((item) => item.order)) + 1,
    modules: sample.modules,
    reservedRanges: shiftedReserve(sample, sample.modules),
  };
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? { ...board, rails: [...board.rails, rail] } : item)) };
}

/** Adds modules or rails only in fields that cannot hold their own circuits. */
function growShortFields(document: PanelDocument): { document: PanelDocument; note: string } {
  const before = fieldCapacity(activeBoard(document));
  let current = document;
  for (let guard = 0; guard < 40; guard += 1) {
    const board = activeBoard(current);
    const short = previewScheduleBuild(current, 'initial').rows.filter((row) => row.status === 'no-space');
    if (short.length === 0) break;
    const sectionIds = [...new Set(short.map((row) => board.circuits.find((circuit) => circuit.id === row.circuitId)?.sectionId ?? board.sections[0]?.id).filter((id): id is string => Boolean(id)))];
    let changed = false;
    for (const sectionId of sectionIds) {
      const rails = activeBoard(current).rails.filter((rail) => rail.sectionId === sectionId);
      const modules = rails[0]?.modules ?? 12;
      if (modules < 36) {
        current = widenField(current, sectionId, Math.min(36, modules + 6));
        changed = true;
      } else if (rails.length < 24) {
        current = addFieldRail(current, sectionId);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return {
    document: current,
    note: `קיבולת גיאומטרית לפני: ${before}. אחרי: ${fieldCapacity(activeBoard(current))}. זו אינה בדיקת חום, מרווחי בטיחות או התאמה לתקן.`,
  };
}

function replaceBoard(document: PanelDocument, board: PanelBoard): PanelDocument {
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? board : item)) };
}

/** Renames an unused default section, or adds a section and one rail. */
export function ensureNamedSection(document: PanelDocument, name: string): CommandResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: true, document };
  const board = activeBoard(document);
  if (board.sections.some((section) => section.name === trimmed)) return { ok: true, document };
  const unused = board.sections.find((section) => /^שדה \d+$/.test(section.name) && !board.circuits.some((circuit) => circuit.sectionId === section.id));
  if (unused) {
    const sections = board.sections.map((section) => (section.id === unused.id ? { ...section, name: trimmed } : section));
    return { ok: true, document: replaceBoard(document, { ...board, sections }) };
  }
  const section = { id: newId('section'), name: trimmed, order: board.sections.length };
  const modules = board.rails[0]?.modules ?? 18;
  const rail = { id: newId('rail'), sectionId: section.id, order: 0, modules };
  return { ok: true, document: replaceBoard(document, { ...board, sections: [...board.sections, section], rails: [...board.rails, rail] }) };
}

export interface ReserveChoice {
  readonly mode: 'modules' | 'percent' | 'field' | 'rail';
  readonly modules?: number;
  readonly percent?: number;
  readonly sectionId?: string | null;
  readonly railId?: string | null;
}

/** Empty module spans. They are not devices and they stay out of the quantities. */
export function applyReserve(document: PanelDocument, choice: ReserveChoice): CommandResult {
  const board = activeBoard(document);
  const rails = board.rails.map((rail) => {
    const selected = choice.mode === 'field'
      ? rail.sectionId === choice.sectionId
      : choice.mode === 'rail'
        ? rail.id === choice.railId
        : true;
    if (!selected) return rail;
    const width = choice.mode === 'percent'
      ? Math.round(rail.modules * Math.min(90, Math.max(0, choice.percent ?? 0)) / 100)
      : Math.max(0, Math.floor(choice.modules ?? 0));
    return {
      ...rail,
      reservedRanges: width > 0 && width < rail.modules ? [{
        start: rail.modules - width,
        width,
        note: 'רזרבה',
        percent: choice.mode === 'percent' ? Math.min(90, Math.max(0, choice.percent ?? 0)) : null,
      }] : [],
    };
  });
  return { ok: true, document: replaceBoard(document, { ...board, rails }) };
}

/** Empty modules at the end of every rail. They are not quantities. */
export function setActiveReserveModules(document: PanelDocument, modules: number): CommandResult {
  return applyReserve(document, { mode: 'modules', modules });
}

/** A manual move keeps the circuit's devices where the user put them. */
export function preservePlacement(document: PanelDocument, deviceIds: readonly string[]): CommandResult {
  const board = activeBoard(document);
  const ids = new Set(deviceIds);
  const circuitIds = new Set(board.devices.filter((device) => ids.has(device.id) && device.circuitId).map((device) => device.circuitId as string));
  let current = document;
  for (const id of circuitIds) {
    const next = updateCircuit(current, id, { manualOverride: true });
    if (next.ok) current = next.document;
  }
  return { ok: true, document: current };
}

/**
 * One central list can create several boards. A "לוח מזין" cell becomes a feed
 * link only when that board name exists. Row order is not a feed.
 */
export function importAcrossBoards(document: PanelDocument, rows: readonly ImportedScheduleRow[]): CommandResult {
  const groups = new Map<string, ImportedScheduleRow[]>();
  for (const row of rows) {
    const key = row.boardName.trim() || activeBoard(document).name;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let current = document;
  const names = [...groups.keys()];
  if (names[0] && activeBoard(current).circuits.length === 0 && activeBoard(current).name !== names[0]) {
    current = renameActiveBoard(current, names[0]);
  }
  for (const [name, group] of groups) {
    const existing = current.boards.find((item) => item.name === name);
    if (!existing) {
      const added = addEmptyBoard(current, name);
      if (!added.ok) return added;
      current = renameActiveBoard(added.document, name);
    } else {
      const selected = selectBoard(current, existing.id);
      if (!selected.ok) return selected;
      current = selected.document;
    }
    const imported = rowsFromImport(current, group);
    if (!imported.ok) return imported;
    current = imported.document;
  }
  for (const row of rows) {
    const childName = row.boardName.trim() || names[0];
    const parentName = row.fedFrom.trim();
    if (!childName || !parentName) continue;
    const child = current.boards.find((item) => item.name === childName);
    const parent = current.boards.find((item) => item.name === parentName);
    if (!child || !parent || child.id === parent.id) continue;
    const fed = setBoardFeed(current, child.id, parent.id);
    if (fed.ok) current = fed.document;
  }
  const first = current.boards[0];
  if (first) {
    const selected = selectBoard(current, first.id);
    if (selected.ok) current = selected.document;
  }
  return { ok: true, document: current };
}
