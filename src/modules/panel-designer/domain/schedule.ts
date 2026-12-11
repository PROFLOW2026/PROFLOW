import { resizeCabinet } from './cabinet';
import { applyReadyCircuit, railFreeModules, readyCircuits, readyModuleCount, shapeReady } from './circuit-library';
import {
  activeBoard,
  addCircuit,
  discardCircuitRecord,
  deleteDevice,
  newId,
  structuralIssues,
  updateCircuit,
  updateDevice,
  type CommandResult,
} from './document';
import { addEmptyBoard, renameActiveBoard, selectBoard, setBoardFeed } from './multi-board';
import type { ImportedScheduleRow } from './schedule-import';
import type { PanelBoard, PanelCircuit, PanelDevice, PanelDocument } from './types';

export type ScheduleBuildMode = 'initial' | 'add' | 'metadata' | 'compose' | 'rearrange';

export interface BuildRowReport {
  readonly circuitId: string;
  readonly circuitNumber: string;
  readonly status: 'ready' | 'missing' | 'no-template' | 'no-space' | 'reserve' | 'exists' | 'control';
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
      values: {
        ...(row.amps != null ? { amps: String(row.amps) } : {}),
        ...(row.poles != null ? { poles: String(row.poles) } : {}),
        ...(row.curve ? { curve: row.curve } : {}),
      },
    });
    if (added.ok) current = added.document;
  });
  return { ok: true, document: current };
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

function reportFor(document: PanelDocument, circuit: PanelCircuit): BuildRowReport {
  const number = circuitDisplayNumber(circuit, activeBoard(document).circuits.indexOf(circuit));
  if (circuit.reserve) return { circuitId: circuit.id, circuitNumber: number, status: 'reserve', message: 'רזרבה בלי ציוד', modules: 0 };
  if (circuit.listKind === 'control' && !circuit.templateId) return { circuitId: circuit.id, circuitNumber: number, status: 'control', message: 'שורת פיקוד בלי תבנית ציוד', modules: 0 };
  if (!circuit.templateId) return { circuitId: circuit.id, circuitNumber: number, status: 'no-template', message: 'אין תבנית, הציוד לא נבנה', modules: 0 };
  const spec = readyCircuits().find((item) => item.id === circuit.templateId);
  if (!spec) return { circuitId: circuit.id, circuitNumber: number, status: 'missing', message: 'התבנית לא נמצאה', modules: 0 };
  const missing = circuit.missingKeys ?? [];
  if (missing.length > 0) return { circuitId: circuit.id, circuitNumber: number, status: 'missing', message: `חסר: ${missing.join(', ')}`, modules: 0 };
  const shaped = shapeReady(spec, circuit.values ?? {}, false);
  const modules = readyModuleCount(shaped.parts) * Math.max(1, circuit.copies ?? 1);
  const free = railFreeModules(document, null);
  if (modules > free && !(circuit.bindings && circuit.bindings.length > 0)) {
    return { circuitId: circuit.id, circuitNumber: number, status: 'no-space', message: `נדרשים ${modules} מודולים`, modules };
  }
  if ((circuit.bindings?.length ?? 0) > 0) return { circuitId: circuit.id, circuitNumber: number, status: 'exists', message: 'כבר הוצב', modules };
  return { circuitId: circuit.id, circuitNumber: number, status: 'ready', message: 'אפשר ליצור', modules };
}

export function previewScheduleBuild(document: PanelDocument, mode: ScheduleBuildMode = 'add'): BuildPreview {
  const board = activeBoard(document);
  const rows = board.circuits.map((circuit) => reportFor(document, circuit));
  const modulesNeeded = rows.reduce((sum, row) => sum + (row.status === 'ready' ? row.modules : 0), 0);
  const modulesFree = board.rails.reduce((sum, rail) => sum + railFreeModules(document, rail.id), 0);
  const missingSections = board.circuits.filter((circuit) => circuit.sectionId && !board.sections.some((section) => section.id === circuit.sectionId)).map((circuit) => circuitDisplayNumber(circuit, 0));
  const reserves = board.rails.flatMap((rail) => (rail.reservedRanges ?? []).map((range) => `${rail.id}:${range.start}+${range.width}`));
  const shared = board.devices.filter((device) => device.shared).map((device) => device.tag);
  const collisions = structuralIssues(document).map((issue) => issue.message);
  const blocked = mode === 'rearrange'
    ? false
    : rows.some((row) => row.status === 'no-space' || row.status === 'missing');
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
  const board = activeBoard(document);
  const rail = board.rails.find((item) => !circuit.sectionId || item.sectionId === circuit.sectionId) ?? board.rails[0];
  const built = applyReadyCircuit(document, {
    templateId: circuit.templateId,
    values: { ...(circuit.values ?? {}), ...(circuit.amps != null ? { amps: String(circuit.amps) } : {}), ...(circuit.poles != null ? { poles: String(circuit.poles) } : {}) },
    description: circuit.description || circuit.name,
    cable: circuit.cable ?? '',
    busId: circuit.sourceId ?? document.sources[0]?.id ?? null,
    sectionId: circuit.sectionId ?? rail?.sectionId ?? null,
    railId: rail?.id ?? null,
    host: 'din',
    copies: circuit.copies ?? 1,
    controlMode: circuit.sharedControlDeviceId ? 'existing' : 'new',
    controlDeviceId: circuit.sharedControlDeviceId ?? null,
    shareControl: Boolean(circuit.sharedControlDeviceId),
    controlVoltage: circuit.controlVoltage ?? '',
  });
  if (!built.ok) return built;
  return foldBuilt(document, built.document, circuit.id);
}

export function commitScheduleBuild(
  document: PanelDocument,
  input: { mode: ScheduleBuildMode; circuitIds?: readonly string[]; allowPartial?: boolean; enlarge?: boolean },
): CommandResult & { preview: BuildPreview } {
  let current = document;
  if (input.enlarge) {
    const board = activeBoard(current);
    const grown = resizeCabinet(current, Math.max(1, board.rails.length), Math.max(12, (board.rails[0]?.modules ?? 12) + 6), Math.max(1, board.sections.length));
    if (!grown.ok) return { ...grown, preview: previewScheduleBuild(document, input.mode) };
    current = grown.document;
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
  const failing = preview.rows.filter((row) => chosen.has(row.circuitId) && (row.status === 'no-space' || row.status === 'missing'));
  if (failing.length > 0 && !input.allowPartial) {
    return { ok: false, document, message: 'יש שורות שלא נבנו. לא נשמר חלק מהלוח.', preview };
  }
  const targets = activeBoard(current).circuits.filter((circuit) => {
    if (!chosen.has(circuit.id)) return false;
    const row = preview.rows.find((item) => item.circuitId === circuit.id);
    if (!row || row.status === 'reserve' || row.status === 'control' || row.status === 'no-template') return false;
    if (input.mode === 'add' && row.status === 'exists') return false;
    if (input.mode === 'compose') return Boolean(circuit.templateId);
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
  if (applied === 0 && targets.length > 0) return { ok: false, document, message: 'אף מעגל לא נבנה', preview: previewScheduleBuild(current, input.mode) };
  return { ok: true, document: current, preview: previewScheduleBuild(current, input.mode) };
}

function rearrange(document: PanelDocument): CommandResult {
  const board = activeBoard(document);
  const order = new Map(board.circuits.map((circuit, index) => [circuit.id, index + 1]));
  let devices = [...board.devices];
  for (const section of board.sections) {
    const rails = board.rails.filter((rail) => rail.sectionId === section.id).sort((a, b) => a.order - b.order);
    const manual = new Set(board.circuits.filter((circuit) => circuit.manualOverride).map((circuit) => circuit.id));
    const moving = devices.filter((device) => device.sectionId === section.id && device.shared !== true && device.layout?.host !== 'plate' && !manual.has(device.circuitId ?? '')).sort((a, b) => (order.get(a.circuitId ?? '') ?? 0) - (order.get(b.circuitId ?? '') ?? 0));
    const fixed = devices.filter((device) => device.sectionId === section.id && (device.shared === true || device.layout?.host === 'plate' || manual.has(device.circuitId ?? '')));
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
  const needed = previewScheduleBuild(document).modulesNeeded;
  const perRail = board.rails[0]?.modules ?? 18;
  const extraRows = Math.ceil(needed / Math.max(1, perRail));
  return {
    rows: Math.max(board.rails.length, extraRows),
    modules: perRail,
    fields: Math.max(1, board.sections.length),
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
      reservedRanges: width > 0 && width < rail.modules ? [{ start: rail.modules - width, width, note: 'רזרבה' }] : [],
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
