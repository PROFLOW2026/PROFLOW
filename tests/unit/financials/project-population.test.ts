import { describe, expect, it } from 'vitest';
import {
  isActiveOperationsProject,
  isBusinessResultsProject,
  resolveProjectPopulation,
  type ProjectPopulationRow,
} from '@/modules/financials/domain/project-population';

function row(
  partial: Partial<ProjectPopulationRow> & Pick<ProjectPopulationRow, 'id'>,
): ProjectPopulationRow & { id: string } {
  return {
    status: 'active',
    archivedAt: null,
    startDate: null,
    actualEndDate: null,
    hasFinancialHistory: false,
    ...partial,
  };
}

describe('project population resolver', () => {
  const samples = [
    row({ id: 'active', status: 'active' }),
    row({ id: 'hold', status: 'on_hold' }),
    row({ id: 'done', status: 'completed' }),
    row({ id: 'archived', status: 'archived', archivedAt: '2026-01-01' }),
    row({ id: 'cancel-clean', status: 'cancelled' }),
    row({ id: 'cancel-with-history', status: 'cancelled', hasFinancialHistory: true }),
    row({ id: 'draft', status: 'draft' }),
  ];

  it('active_operations keeps only live active projects', () => {
    expect(resolveProjectPopulation(samples, 'active_operations')).toEqual(['active']);
    expect(isActiveOperationsProject(samples[0]!)).toBe(true);
    expect(isActiveOperationsProject(samples[1]!)).toBe(false);
  });

  it('business_results keeps cumulative commercial populations', () => {
    const ids = resolveProjectPopulation(samples, 'business_results');
    expect(ids).toContain('active');
    expect(ids).toContain('hold');
    expect(ids).toContain('done');
    expect(ids).toContain('archived');
    expect(ids).toContain('cancel-with-history');
    expect(ids).not.toContain('cancel-clean');
    expect(ids).not.toContain('draft');
    expect(isBusinessResultsProject(samples[2]!)).toBe(true);
  });

  it('period_activity delegates to the supplied overlap predicate', () => {
    const ids = resolveProjectPopulation(samples, 'period_activity', (project) => project.id === 'done');
    expect(ids).toEqual(['done']);
  });
});