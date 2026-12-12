import { activeBoard, addOperatingScenario, addPowerLink, replacePowerLinks, type CommandResult } from './document';
import type { PanelDocument } from './types';

function ensureScenarios(document: PanelDocument, names: readonly string[]): CommandResult & { ids?: Record<string, string> } {
  let current = document;
  for (const name of names) {
    if ((activeBoard(current).scenarios ?? []).some((item) => item.name === name)) continue;
    const added = addOperatingScenario(current, name);
    if (!added.ok) return added;
    current = added.document;
  }
  const ids: Record<string, string> = {};
  for (const name of names) {
    const id = (activeBoard(current).scenarios ?? []).find((item) => item.name === name)?.id;
    if (!id) return { ok: false, document: current, message: 'התרחיש לא נמצא' };
    ids[name] = id;
  }
  return { ok: true, document: current, ids };
}

function link(document: PanelDocument, input: Parameters<typeof addPowerLink>[1]): CommandResult {
  const board = activeBoard(document);
  const same = board.links.some((item) => item.role === 'power'
    && item.fromId === input.fromId
    && (input.targetKind === 'busbar' ? item.toBusbarId === input.toId : item.toDeviceId === input.toId)
    && (item.scenarioIds ?? null)?.join('|') === (input.scenarioIds ?? null)?.join('|')
    && (item.port ?? null) === (input.port ?? null));
  if (same) return { ok: true, document };
  return addPowerLink(document, input);
}

/**
 * Grid and generator each have an incomer. Only one incomer is closed in a scenario.
 * The transfer device output feeds the chosen bus. A non-essential bus, when given,
 * is fed from the grid incomer only in the grid scenario.
 */
export function linkTransfer(document: PanelDocument, input: {
  gridSourceId: string;
  generatorSourceId: string;
  gridBreakerId: string;
  generatorBreakerId: string;
  transferId: string;
  outputBusId: string;
  gridOnlyBusId?: string | null;
}): CommandResult {
  const named = ensureScenarios(document, ['רשת', 'גנרטור']);
  if (!named.ok || !named.ids) return named;
  let current = named.document;
  const grid = named.ids['רשת']!;
  const generator = named.ids['גנרטור']!;
  const steps = [
    link(current, { fromId: input.gridSourceId, fromKind: 'source', toId: input.gridBreakerId, targetKind: 'device' }),
  ];
  current = steps[0]!.ok ? steps[0]!.document : current;
  if (!steps[0]?.ok) return steps[0]!;
  const rest = [
    () => link(current, { fromId: input.generatorSourceId, fromKind: 'source', toId: input.generatorBreakerId, targetKind: 'device' }),
    () => link(current, { fromId: input.gridBreakerId, fromKind: 'device', toId: input.transferId, targetKind: 'device', port: 'in', scenarioIds: [grid] }),
    () => link(current, { fromId: input.generatorBreakerId, fromKind: 'device', toId: input.transferId, targetKind: 'device', port: 'in', scenarioIds: [generator] }),
    () => link(current, { fromId: input.transferId, fromKind: 'device', toId: input.outputBusId, targetKind: 'busbar', port: 'out' }),
  ];
  for (const step of rest) {
    const result = step();
    if (!result.ok) return result;
    current = result.document;
  }
  if (input.gridOnlyBusId) {
    const only = link(current, { fromId: input.gridBreakerId, fromKind: 'device', toId: input.gridOnlyBusId, targetKind: 'busbar', scenarioIds: [grid] });
    if (!only.ok) return only;
    current = only.document;
  }
  return { ok: true, document: current };
}

/**
 * The feeding source reaches the UPS input. The UPS output reaches the UPS bus
 * only in the UPS scenario. A bypass reaches that bus only when a bypass device was given.
 */
export function linkUps(document: PanelDocument, input: {
  sourceId: string;
  incomerId: string;
  upsId: string;
  busId: string;
  bypassId?: string | null;
  /** Scenario names that close the UPS output. The default is the UPS scenario only. */
  outputScenarioNames?: readonly string[];
}): CommandResult {
  const outputNames = input.outputScenarioNames && input.outputScenarioNames.length > 0 ? input.outputScenarioNames : ['אל־פסק'];
  const names = [...new Set([...outputNames, ...(input.bypassId ? ['מעקף'] : [])])];
  const named = ensureScenarios(document, names);
  if (!named.ok || !named.ids) return named;
  let current = named.document;
  const outputIds = outputNames.map((name) => named.ids?.[name]).filter((id): id is string => Boolean(id));
  const chain = [
    () => link(current, { fromId: input.sourceId, fromKind: 'source', toId: input.incomerId, targetKind: 'device' }),
    () => link(current, { fromId: input.incomerId, fromKind: 'device', toId: input.upsId, targetKind: 'device', port: 'in' }),
    () => link(current, { fromId: input.upsId, fromKind: 'device', toId: input.busId, targetKind: 'busbar', port: 'out', scenarioIds: outputIds }),
  ];
  for (const step of chain) {
    const result = step();
    if (!result.ok) return result;
    current = result.document;
  }
  if (input.bypassId) {
    const bypass = named.ids['מעקף']!;
    const fromIncomer = link(current, { fromId: input.incomerId, fromKind: 'device', toId: input.bypassId, targetKind: 'device' });
    if (!fromIncomer.ok) return fromIncomer;
    const toBus = link(fromIncomer.document, { fromId: input.bypassId, fromKind: 'device', toId: input.busId, targetKind: 'busbar', port: 'out', scenarioIds: [bypass] });
    if (!toBus.ok) return toBus;
    current = toBus.document;
  }
  return { ok: true, document: current };
}

/**
 * Adds one scenario to every power link that already closes in another scenario.
 * Always-closed links are left unchanged. This does not invent a new path.
 */
export function shareScenarioLinks(document: PanelDocument, fromName: string, toName: string): CommandResult {
  const board = activeBoard(document);
  const from = (board.scenarios ?? []).find((item) => item.name === fromName);
  const to = (board.scenarios ?? []).find((item) => item.name === toName);
  if (!from || !to) return { ok: false, document, message: 'התרחיש לא נמצא' };
  const links = board.links.map((item) => {
    if (item.role !== 'power' || !item.scenarioIds || item.scenarioIds.length === 0) return item;
    if (!item.scenarioIds.includes(from.id) || item.scenarioIds.includes(to.id)) return item;
    return { ...item, scenarioIds: [...item.scenarioIds, to.id] };
  });
  return replacePowerLinks(document, links);
}

/**
 * Normal: each source feeds its own bus and the coupler is open.
 * Source A or source B can feed both buses through the coupler.
 * Both incomers are not closed together with the coupler.
 */
export function linkCoupler(document: PanelDocument, input: {
  sourceAId: string;
  breakerAId: string;
  busAId: string;
  sourceBId: string;
  breakerBId: string;
  busBId: string;
  couplerId: string;
}): CommandResult {
  const named = ensureScenarios(document, ['שני מקורות', 'מקור א', 'מקור ב']);
  if (!named.ok || !named.ids) return named;
  let current = named.document;
  const both = named.ids['שני מקורות']!;
  const fromA = named.ids['מקור א']!;
  const fromB = named.ids['מקור ב']!;
  const steps = [
    () => link(current, { fromId: input.sourceAId, fromKind: 'source', toId: input.breakerAId, targetKind: 'device' }),
    () => link(current, { fromId: input.sourceBId, fromKind: 'source', toId: input.breakerBId, targetKind: 'device' }),
    () => link(current, { fromId: input.breakerAId, fromKind: 'device', toId: input.busAId, targetKind: 'busbar', scenarioIds: [both, fromA] }),
    () => link(current, { fromId: input.breakerBId, fromKind: 'device', toId: input.busBId, targetKind: 'busbar', scenarioIds: [both, fromB] }),
    () => link(current, { fromId: input.busAId, fromKind: 'busbar', toId: input.couplerId, targetKind: 'device', scenarioIds: [fromA] }),
    () => link(current, { fromId: input.couplerId, fromKind: 'device', toId: input.busBId, targetKind: 'busbar', scenarioIds: [fromA] }),
    () => link(current, { fromId: input.busBId, fromKind: 'busbar', toId: input.couplerId, targetKind: 'device', scenarioIds: [fromB] }),
    () => link(current, { fromId: input.couplerId, fromKind: 'device', toId: input.busAId, targetKind: 'busbar', scenarioIds: [fromB] }),
  ];
  for (const step of steps) {
    const result = step();
    if (!result.ok) return result;
    current = result.document;
  }
  return { ok: true, document: current };
}
