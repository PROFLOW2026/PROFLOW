import type { FeedLink, PanelBoard, PanelDocument, PanelSource, StructuralIssue } from './types';

export function isIndependentSource(source: PanelSource): boolean {
  if (source.role === 'downstream' || source.kind === 'ups') return false;
  return true;
}

interface Edge {
  readonly fromId: string;
  readonly toId: string;
  readonly scenarioIds: readonly string[] | null;
}

function linkTarget(link: FeedLink): string | null {
  if (link.targetKind === 'busbar') return link.toBusbarId ?? null;
  return link.toDeviceId || null;
}

/** Feed edges. A bus fedFromId is included only when no link already says the same thing. */
export function feedEdges(board: PanelBoard): readonly Edge[] {
  const edges: Edge[] = [];
  for (const link of board.links) {
    if (link.role !== 'power') continue;
    const toId = linkTarget(link);
    if (!toId) continue;
    edges.push({ fromId: link.fromId, toId, scenarioIds: link.scenarioIds ?? null });
  }
  for (const bar of board.busbars) {
    if (!bar.fedFromId) continue;
    if (edges.some((edge) => edge.fromId === bar.fedFromId && edge.toId === bar.id)) continue;
    edges.push({ fromId: bar.fedFromId, toId: bar.id, scenarioIds: null });
  }
  return edges;
}

/** Absent scenario ids stay closed. A listed scenario is closed only while that scenario is selected. */
export function linkClosed(link: { readonly scenarioIds?: readonly string[] | null }, scenarioId: string | null): boolean {
  if (!link.scenarioIds || link.scenarioIds.length === 0) return true;
  return scenarioId != null && link.scenarioIds.includes(scenarioId);
}

function closedEdges(edges: readonly Edge[], scenarioId: string | null): readonly Edge[] {
  return edges.filter((edge) => linkClosed(edge, scenarioId));
}

export function linkToId(link: { readonly targetKind?: 'device' | 'busbar' | null; readonly toDeviceId: string; readonly toBusbarId?: string | null }): string {
  if (link.targetKind === 'busbar') return link.toBusbarId ?? '';
  return link.toDeviceId;
}

function reachable(edges: readonly Edge[], origin: string): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const list = next.get(edge.fromId) ?? [];
    list.push(edge.toId);
    next.set(edge.fromId, list);
  }
  const seen = new Set<string>();
  const stack = [...(next.get(origin) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const child of next.get(id) ?? []) stack.push(child);
  }
  return seen;
}

/**
 * A scenario ties two independent sources when both can reach the same node.
 * A downstream source such as a UPS is not an independent source.
 * declared-unverified is the only opt-in, and no template sets it.
 */
export function sourceTieIssues(board: PanelBoard, sources: readonly PanelSource[]): StructuralIssue[] {
  const independent = sources.filter(isIndependentSource);
  if (independent.length < 2) return [];
  const edges = feedEdges(board);
  const scenarios = board.scenarios ?? [];
  const views: { id: string | null; name: string; paralleling: false | 'declared-unverified' }[] = [
    { id: null, name: 'קשרים קבועים', paralleling: false },
    ...scenarios.map((scenario) => ({ id: scenario.id, name: scenario.name, paralleling: scenario.paralleling })),
  ];
  const issues: StructuralIssue[] = [];
  for (const view of views) {
    if (view.paralleling === 'declared-unverified') continue;
    const closed = closedEdges(edges, view.id);
    const reach = independent.map((source) => ({ source, nodes: reachable(closed, source.id) }));
    for (let i = 0; i < reach.length; i += 1) {
      for (let j = i + 1; j < reach.length; j += 1) {
        const left = reach[i]!;
        const right = reach[j]!;
        const shared = [...left.nodes].some((id) => right.nodes.has(id));
        if (!shared) continue;
        issues.push({
          code: 'source-tie',
          message: `${left.source.name} ו־${right.source.name} נפגשים בתרחיש «${view.name}» בלי חיבור מקביל שהוצהר`,
        });
        return issues;
      }
    }
  }
  return issues;
}

export function linkTargetKnown(board: PanelBoard, link: FeedLink, devices: ReadonlySet<string>, buses: ReadonlySet<string>): boolean {
  if (link.targetKind === 'busbar') return Boolean(link.toBusbarId && buses.has(link.toBusbarId));
  return devices.has(link.toDeviceId);
}

export function scenarioGraphIssues(document: PanelDocument): StructuralIssue[] {
  const issues: StructuralIssue[] = [];
  for (const board of document.boards) {
    issues.push(...sourceTieIssues(board, document.sources));
  }
  return issues;
}

/** Nodes reached from one source in one scenario. The check follows the same edges as the tie test. */
export function sourceReach(board: PanelBoard, sourceId: string, scenarioId: string | null): Set<string> {
  return reachable(closedEdges(feedEdges(board), scenarioId), sourceId);
}

/**
 * A child board is fed only while the parent circuit is reached.
 * A closed link on the child is not itself an available source.
 * Null means the board is not fed from another board's circuit.
 */
export function parentCircuitReached(document: PanelDocument, board: PanelBoard, scenarioId: string | null): boolean | null {
  if (!board.fedFromBoardId || !board.fedFromCircuitId) return null;
  const parent = document.boards.find((item) => item.id === board.fedFromBoardId);
  const circuit = parent?.circuits.find((item) => item.id === board.fedFromCircuitId);
  if (!parent || !circuit) return false;
  const deviceId = parent.devices.find((device) => device.circuitId === circuit.id)?.id ?? null;
  const target = circuit.busbarId || deviceId;
  if (!target) return false;
  return document.sources.filter(isIndependentSource).some((source) => sourceReach(parent, source.id, scenarioId).has(target));
}

/**
 * FeedLink is the only feed record.
 * busbar.fedFromId is a mirror of the single always-closed power link into that bus,
 * so an older reader still sees one parent. It is cleared when the bus has several
 * links or only scenario links, because one field cannot say two different things.
 * A bus with no FeedLink keeps the fedFromId an older document already stored.
 */
export function reconcileBusFeed(board: PanelBoard): PanelBoard {
  let changed = false;
  const busbars = board.busbars.map((bar) => {
    const incoming = board.links.filter((link) => link.role === 'power' && link.targetKind === 'busbar' && link.toBusbarId === bar.id);
    if (incoming.length === 0) return bar;
    const always = incoming.filter((link) => !link.scenarioIds || link.scenarioIds.length === 0);
    const single = always.length === 1 ? always[0] : null;
    if (single && (single.fromKind === 'source' || single.fromKind === 'device')) {
      if (bar.fedFromId === single.fromId && bar.fedFromKind === single.fromKind) return bar;
      changed = true;
      return { ...bar, fedFromId: single.fromId, fedFromKind: single.fromKind };
    }
    if (bar.fedFromId == null && bar.fedFromKind == null) return bar;
    changed = true;
    return { ...bar, fedFromId: null, fedFromKind: null };
  });
  return changed ? { ...board, busbars } : board;
}
