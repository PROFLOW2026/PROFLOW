/**
 * Wave 2 Agent 10 — plannerKey isolation + three-surface parity (read-only source contracts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { importOfficeLibraryUseCase } from '@/modules/electrical-takeoff/application/library-import';
import { TakeoffError } from '@/modules/electrical-takeoff/domain/errors';
import { isUnknownPlannerKey, normalizePlannerKey } from '@/modules/electrical-takeoff/domain/planner-key';
import { resolveTakeoffPermissions } from '@/modules/electrical-takeoff/domain/permissions';

const repoRoot = join(import.meta.dirname, '../../../..');

describe('QA wave 2 — unknown plannerKey', () => {
  it('normalize + isUnknownPlannerKey block empty and literal unknown', () => {
    expect(isUnknownPlannerKey(normalizePlannerKey(undefined))).toBe(true);
    expect(isUnknownPlannerKey(normalizePlannerKey(''))).toBe(true);
    expect(isUnknownPlannerKey(normalizePlannerKey('unknown'))).toBe(true);
    expect(isUnknownPlannerKey(normalizePlannerKey('planner-7155'))).toBe(false);
  });

  it('importOfficeLibraryUseCase throws planner_key_required for unknown', async () => {
    await expect(importOfficeLibraryUseCase({} as never, 'unknown', [])).rejects.toBeInstanceOf(TakeoffError);
    await expect(importOfficeLibraryUseCase({} as never, 'unknown', [])).rejects.toMatchObject({
      takeoffCode: 'planner_key_required',
    });
  });

  it('createAnalysisUseCase allows unknown plannerKey for a regular BOQ without an office', () => {
    const src = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/application/use-cases.ts'), 'utf8');
    const fn = src.slice(src.indexOf('export async function createAnalysisUseCase'), src.indexOf('export async function linkTakeoffCloudFile'));
    expect(fn).toMatch(/let plannerKey = 'unknown'/);
    expect(fn).not.toMatch(/throw new TakeoffError\('planner_key_required'\)/);
  });

  it('persistLibraryFromReclassify guards unknown plannerKey', () => {
    const src = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/application/use-cases.ts'), 'utf8');
    const fn = src.slice(src.indexOf('async function persistLibraryFromReclassify'));
    expect(fn).toMatch(/if \(isUnknownPlannerKey\(plannerKey\)\)/);
    expect(fn).toMatch(/throw new TakeoffError\('planner_key_required'\)/);
  });
});

describe('QA wave 2 — three-surface parity', () => {
  it('owner, employee, and contractor entry pages all mount TakeoffShell', () => {
    const paths = [
      'src/app/[locale]/(app)/projects/[projectId]/takeoff/takeoff-owner-client.tsx',
      'src/app/[locale]/employee/(shell)/projects/[projectId]/takeoff/takeoff-employee-client.tsx',
      'src/app/[locale]/contractor/(portal)/projects/[projectId]/takeoff/page.tsx',
    ];
    for (const rel of paths) {
      expect(readFileSync(join(repoRoot, rel), 'utf8')).toContain('TakeoffShell');
    }
  });

  it('TakeoffShell wires surface only for routes/upload (no employeeApp capability gate)', () => {
    const shell = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/ui/takeoff-shell.tsx'), 'utf8');
    expect(shell).toContain("export type TakeoffSurface = 'main' | 'employee' | 'contractor'");
    expect(shell).not.toMatch(/employeeApp/);
  });

  it('library toolbar uses canManageLibrary from permission resolver (not app type)', () => {
    const workspace = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/ui/takeoff-workspace.tsx'), 'utf8');
    expect(workspace).not.toMatch(/employeeApp/);
    expect(workspace).toMatch(/permissions\.canManageLibrary/);
    const resolver = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/domain/permissions.ts'), 'utf8');
    expect(resolver).toMatch(/Same permission or grant/);
    expect(resolveTakeoffPermissions({
      external: true,
      canView: true,
      canManage: true,
      canApprove: false,
      canManageLibrary: true,
      analysisApproved: false,
      persistenceMode: 'persistent',
      canPickFromProjectCloud: false,
    }).canManageLibrary).toBe(true);
  });
});