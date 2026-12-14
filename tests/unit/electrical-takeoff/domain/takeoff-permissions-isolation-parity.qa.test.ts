/**
 * Agent 7 — takeoff three-surface parity + org/office isolation (focused, no DB).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aliasTargetAllowed } from '@/modules/electrical-takeoff/domain/org-office-isolation';
import {
  resolveTakeoffPermissions,
  type TakeoffPermissionFacts,
} from '@/modules/electrical-takeoff/domain/permissions';

const repoRoot = join(import.meta.dirname, '../../../../');

const matchingFacts = {
  canView: true,
  canManage: true,
  canApprove: true,
  canManageLibrary: true,
  analysisApproved: false,
  persistenceMode: 'persistent' as const,
  canPickFromProjectCloud: true,
};

function facts(overrides: Partial<TakeoffPermissionFacts> = {}): TakeoffPermissionFacts {
  return { external: false, ...matchingFacts, ...overrides };
}

describe('same permission ⇒ same takeoff capability on all three surfaces', () => {
  it('does not read employeeApp or reduce flags from facts.external', () => {
    const resolver = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/domain/permissions.ts'),
      'utf8',
    );
    expect(resolver).not.toMatch(/employeeApp/);
    expect(resolver).toMatch(/actor metadata only/);
    const body = resolver.slice(resolver.indexOf('export function resolveTakeoffPermissions'));
    expect(body).not.toMatch(/facts\.external/);
  });

  it('main / employee / contractor resolvers match when capability flags match', () => {
    const main = resolveTakeoffPermissions(facts({ external: false }));
    const employee = resolveTakeoffPermissions(facts({ external: false }));
    const contractor = resolveTakeoffPermissions(facts({ external: true }));
    expect(employee).toEqual(main);
    expect(contractor).toEqual(main);
    expect(main).toEqual({
      canRun: true,
      canEdit: true,
      canApprove: true,
      canManageLibrary: true,
      canReopen: true,
      canPickFromProjectCloud: true,
      canPurgeEphemeral: false,
      canRecoverLibrary: false,
    });
  });

  it('view-only grant is identical for internal employee and contractor', () => {
    const viewer = facts({
      canManage: false,
      canApprove: false,
      canManageLibrary: false,
      canPickFromProjectCloud: false,
    });
    expect(resolveTakeoffPermissions({ ...viewer, external: true })).toEqual(
      resolveTakeoffPermissions({ ...viewer, external: false }),
    );
  });

  it('shared TakeoffShell wires transport only — no employeeApp / document capability gate', () => {
    const shell = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/ui/takeoff-shell.tsx'), 'utf8');
    expect(shell).toContain("export type TakeoffSurface = 'main' | 'employee' | 'contractor'");
    expect(shell).not.toMatch(/employeeApp/);
    expect(shell).not.toMatch(/DOCUMENT_VIEW|DOCUMENT_UPLOAD/);
  });

  it('contractor takeoff pages gate on takeoff.view, never document.view/upload', () => {
    const listPage = readFileSync(
      join(repoRoot, 'src/app/[locale]/contractor/(portal)/projects/[projectId]/takeoff/page.tsx'),
      'utf8',
    );
    const workspacePage = readFileSync(
      join(
        repoRoot,
        'src/app/[locale]/contractor/(portal)/projects/[projectId]/takeoff/[analysisId]/page.tsx',
      ),
      'utf8',
    );
    for (const src of [listPage, workspacePage]) {
      expect(src).toMatch(/contractorHasTakeoffProjectView/);
      expect(src).not.toMatch(/DOCUMENT_VIEW|DOCUMENT_UPLOAD|document\.view|document\.upload/);
      expect(src).not.toMatch(/employeeApp/);
    }
  });

  it('employee hub and owner layout both use takeoff.view (not app type)', () => {
    const employeeHub = readFileSync(
      join(repoRoot, 'src/app/[locale]/employee/(shell)/projects/[projectId]/page.tsx'),
      'utf8',
    );
    const ownerLayout = readFileSync(
      join(repoRoot, 'src/app/[locale]/(app)/projects/[projectId]/layout.tsx'),
      'utf8',
    );
    expect(employeeHub).toMatch(/PERMISSIONS\.TAKEOFF_VIEW/);
    expect(employeeHub).toMatch(/canTakeoff: employeeHasPermission\(context, PERMISSIONS\.TAKEOFF_VIEW\)/);
    expect(ownerLayout).toMatch(/PERMISSIONS\.TAKEOFF_VIEW/);
  });
});

describe('office library is not leaked across organizations', () => {
  it('listLibrary and listLibraryEntriesByIds always filter organizationId', () => {
    const repoSrc = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'),
      'utf8',
    );
    const listFn = repoSrc.slice(repoSrc.indexOf('export async function listLibrary'));
    expect(listFn).toMatch(/eq\(takeoffPlannerSymbolLibrary\.organizationId,\s*organizationId\)/);
    expect(listFn).toMatch(/eq\(takeoffPlannerSymbolLibrary\.plannerKey,\s*plannerKey\)/);
    const byIds = repoSrc.slice(repoSrc.indexOf('export async function listLibraryEntriesByIds'));
    expect(byIds).toMatch(/eq\(takeoffPlannerSymbolLibrary\.organizationId,\s*organizationId\)/);
    expect(byIds).toMatch(/inArray\(takeoffPlannerSymbolLibrary\.id/);
  });

  it('library import persist and verify stay on context.organizationId', () => {
    const src = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/application/library-import.ts'),
      'utf8',
    );
    expect(src).toMatch(/organizationId:\s*context\.organizationId/);
    expect(src).toMatch(/listLibraryEntriesByIds\(context\.db,\s*context\.organizationId,\s*entryIds\)/);
    expect(src).toMatch(/findOfficeIdByPlannerKey\(\s*context\.db,\s*context\.organizationId,\s*planner/);
  });

  it('alias targets cannot cross org or office', () => {
    const officeA = { organizationId: 'org-1', officeId: 'off-1' };
    expect(aliasTargetAllowed({ alias: officeA, target: officeA })).toBe(true);
    expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-2', officeId: 'off-1' } })).toBe(
      false,
    );
    expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-1', officeId: 'off-2' } })).toBe(
      false,
    );
  });
});

describe('project scoping in takeoff queries', () => {
  it('listAnalysesForProject filters organizationId and projectId together', () => {
    const repoSrc = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'),
      'utf8',
    );
    const fn = repoSrc.slice(repoSrc.indexOf('export async function listAnalysesForProject'));
    expect(fn).toMatch(/eq\(takeoffAnalyses\.organizationId,\s*organizationId\)/);
    expect(fn).toMatch(/eq\(takeoffAnalyses\.projectId,\s*projectId\)/);
  });

  it('findAnalysis never looks up by id without organizationId', () => {
    const repoSrc = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'),
      'utf8',
    );
    const fn = repoSrc.slice(
      repoSrc.indexOf('export async function findAnalysis'),
      repoSrc.indexOf('export async function deleteAnalysis'),
    );
    expect(fn).toMatch(/eq\(takeoffAnalyses\.organizationId,\s*organizationId\)/);
    expect(fn).toMatch(/eq\(takeoffAnalyses\.id,\s*analysisId\)/);
  });

  it('chunk upload re-checks analysis manage (project + takeoff.manage / ext.takeoff.manage)', () => {
    const routes = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/routes.ts'), 'utf8');
    expect(routes).toMatch(
      /await assertAnalysisAccess\(internalActorFrom\(context\), file\.analysisId, 'manage'\)/,
    );
    expect(routes).toMatch(
      /await assertAnalysisAccess\(externalActorFrom\(external\), file\.analysisId, 'manage'\)/,
    );
  });
});

describe('documented essential limitations (not blanket app-type gates)', () => {
  it('T1 contractor raw cloud pick is forced false in loadPermissionFacts, not in the resolver', () => {
    const access = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/application/access.ts'),
      'utf8',
    );
    expect(access).toMatch(/canPickFromProjectCloud: false/);
    expect(access).toMatch(/T1/);
    const contractorWithCloudFlag = resolveTakeoffPermissions(
      facts({ external: true, canPickFromProjectCloud: true }),
    );
    const employeeWithCloudFlag = resolveTakeoffPermissions(
      facts({ external: false, canPickFromProjectCloud: true }),
    );
    expect(contractorWithCloudFlag.canPickFromProjectCloud).toBe(employeeWithCloudFlag.canPickFromProjectCloud);
  });

  it('employeeHasPermission is the effective permission set, not an employeeApp blanket', () => {
    const src = readFileSync(
      join(repoRoot, 'src/modules/employee-app/application/load-employee-app-context.ts'),
      'utf8',
    );
    const fn = src.slice(src.indexOf('export function employeeHasPermission'));
    expect(fn).toMatch(/return context\.permissions\.has\(permission\)/);
  });
});
