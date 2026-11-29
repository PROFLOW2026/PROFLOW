import type { AnalysisView, BoqLine } from '../domain/contracts';
import { isLinearExcluded } from '../domain/edits';

/** Linear run ids that belong to a length BOQ line (same type key, not user-excluded). */
export function linearIdsForBoqLine(view: AnalysisView, line: BoqLine): string[] {
  if (line.lineKind !== 'length') return [];
  const edits = view.appliedEdits ?? [];
  const fromLine = line.detectionIds.filter((id) => view.linear.some((run) => run.id === id));
  const ids = fromLine.length > 0 ? fromLine : view.linear.filter((run) => run.typeKey === line.typeKey).map((run) => run.id);
  return ids.filter((id) => !isLinearExcluded(edits, id));
}