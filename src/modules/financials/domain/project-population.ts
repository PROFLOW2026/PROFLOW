/**
 * Three project populations. Financial screens must not filter status=active themselves.
 */

export type ProjectPopulationKind = 'active_operations' | 'business_results' | 'period_activity';

export interface ProjectPopulationRow {
  readonly id: string;
  readonly status: string;
  readonly archivedAt: Date | string | null;
  readonly startDate: string | null;
  readonly actualEndDate: string | null;
  readonly hasFinancialHistory: boolean;
}

export function isActiveOperationsProject(project: ProjectPopulationRow): boolean {
  return project.status === 'active' && project.archivedAt == null;
}

export function isBusinessResultsProject(project: ProjectPopulationRow): boolean {
  if (project.status === 'draft') return false;
  if (project.status === 'cancelled' && !project.hasFinancialHistory) return false;
  return (
    project.hasFinancialHistory ||
    project.status === 'active' ||
    project.status === 'on_hold' ||
    project.status === 'completed' ||
    project.status === 'archived' ||
    project.archivedAt != null
  );
}

export function resolveProjectPopulation(
  projects: readonly ProjectPopulationRow[],
  kind: ProjectPopulationKind,
  isActiveInPeriod?: (project: ProjectPopulationRow) => boolean,
): readonly string[] {
  return projects
    .filter((project) => {
      if (kind === 'active_operations') return isActiveOperationsProject(project);
      if (kind === 'business_results') return isBusinessResultsProject(project);
      return isActiveInPeriod ? isActiveInPeriod(project) : false;
    })
    .map((project) => project.id);
}
