/**
 * Agent 7 — takeoff project / grant scoping (focused, mocked I/O).
 */
import { describe, expect, it, vi } from 'vitest';
import { AuthorizationError } from '@/shared/errors';
import { EXTERNAL_CAPABILITIES, type ExternalContext, type ExternalGrantView } from '@/shared/external';
import type { OrgContext } from '@/shared/auth/context';
import type { TakeoffError } from '@/modules/electrical-takeoff/domain/errors';
import { resolveTakeoffPermissions } from '@/modules/electrical-takeoff/domain/permissions';

const PROJECT_A = '00000000-0000-4000-8000-0000000000aa';
const PROJECT_B = '00000000-0000-4000-8000-0000000000bb';
const ORG = '00000000-0000-4000-8000-000000000001';
const ANALYSIS = '00000000-0000-4000-8000-0000000000cc';

vi.mock('@/modules/project-team/application/capability-guard', () => ({
  assertProjectCapability: vi.fn(async (_ctx: unknown, projectId: string) => {
    if (projectId !== PROJECT_A) throw new AuthorizationError('project.view');
  }),
  hasProjectCapability: vi.fn(async (_ctx: unknown, projectId: string) => projectId === PROJECT_A),
}));

vi.mock('@/modules/electrical-takeoff/data/takeoff.repository', () => ({
  findAnalysis: vi.fn(),
}));

const { findAnalysis } = await import('@/modules/electrical-takeoff/data/takeoff.repository');
const {
  authorizeTakeoffProject,
  assertAnalysisAccess,
  contractorHasTakeoffProjectView,
  loadPermissionFacts,
} = await import('@/modules/electrical-takeoff/application/access');

function internalContext(perms: string[]): OrgContext {
  return {
    organizationId: ORG,
    userId: '00000000-0000-4000-8000-000000000002',
    permissions: new Set(perms),
    roleKeys: [],
    db: {},
  } as unknown as OrgContext;
}

function grant(
  overrides: Partial<Omit<ExternalGrantView, 'capabilities'>> & { capabilities: readonly string[] },
): ExternalGrantView {
  return {
    grantId: overrides.grantId ?? 'g1',
    organizationId: overrides.organizationId ?? ORG,
    vendorId: overrides.vendorId ?? 'vendor-a',
    projectId: overrides.projectId === undefined ? PROJECT_A : overrides.projectId,
    subcontractAgreementId: overrides.subcontractAgreementId ?? 'agr-1',
    capabilities: new Set(overrides.capabilities),
    expiresAt: overrides.expiresAt ?? null,
  };
}

function externalActor(grants: ExternalGrantView[], principalId = 'principal-1'): {
  kind: 'external';
  context: ExternalContext;
} {
  return {
    kind: 'external',
    context: {
      principalId,
      authUserId: 'auth-1',
      displayName: null,
      locale: 'he',
      grants,
      db: {} as ExternalContext['db'],
    },
  };
}

describe('authorizeTakeoffProject — project scoping', () => {
  it('internal view requires takeoff.view plus project.view on that project', async () => {
    const ctx = internalContext(['takeoff.view']);
    await expect(
      authorizeTakeoffProject({ kind: 'internal', context: ctx }, PROJECT_A, 'view'),
    ).resolves.toBeUndefined();
    await expect(
      authorizeTakeoffProject({ kind: 'internal', context: ctx }, PROJECT_B, 'view'),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('internal manage is denied without takeoff.manage even on an in-scope project', async () => {
    const ctx = internalContext(['takeoff.view']);
    await expect(
      authorizeTakeoffProject({ kind: 'internal', context: ctx }, PROJECT_A, 'manage'),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('contractor takeoff.view on project A does not cover project B', async () => {
    const actor = externalActor([grant({ capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })]);
    await expect(authorizeTakeoffProject(actor, PROJECT_A, 'view')).resolves.toBeUndefined();
    await expect(authorizeTakeoffProject(actor, PROJECT_B, 'view')).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('contractor document.view is not a takeoff capability', async () => {
    const actor = externalActor([
      grant({ capabilities: [EXTERNAL_CAPABILITIES.DOCUMENT_VIEW, EXTERNAL_CAPABILITIES.DOCUMENT_UPLOAD] }),
    ]);
    await expect(authorizeTakeoffProject(actor, PROJECT_A, 'view')).rejects.toBeInstanceOf(AuthorizationError);
    await expect(authorizeTakeoffProject(actor, PROJECT_A, 'manage')).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('contractor takeoff.view on A cannot manage A', async () => {
    const actor = externalActor([grant({ capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })]);
    await expect(authorizeTakeoffProject(actor, PROJECT_A, 'manage')).rejects.toBeInstanceOf(AuthorizationError);
  });
});

describe('contractorHasTakeoffProjectView — page discovery', () => {
  it('opens when ext.takeoff.view covers the project, even without document grants', () => {
    const grants = [grant({ capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })];
    expect(contractorHasTakeoffProjectView(grants, PROJECT_A)).toBe(true);
    expect(contractorHasTakeoffProjectView(grants, PROJECT_B)).toBe(false);
  });

  it('stays closed for document-only grants (the previous blanket page gate)', () => {
    const grants = [
      grant({
        capabilities: [EXTERNAL_CAPABILITIES.DOCUMENT_VIEW, EXTERNAL_CAPABILITIES.DOCUMENT_UPLOAD],
      }),
    ];
    expect(contractorHasTakeoffProjectView(grants, PROJECT_A)).toBe(false);
  });

  it('vendor-wide grant (projectId null) covers any project in that org', () => {
    const grants = [grant({ projectId: null, capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })];
    expect(contractorHasTakeoffProjectView(grants, PROJECT_A)).toBe(true);
    expect(contractorHasTakeoffProjectView(grants, PROJECT_B)).toBe(true);
  });
});

describe('loadPermissionFacts — equivalent caps, no app-type reduction', () => {
  const input = {
    projectId: PROJECT_A,
    analysisApproved: false,
    persistenceMode: 'persistent' as const,
    canPickFromProjectCloud: true,
  };

  it('maps matching internal takeoff.* to the same resolver output as contractor ext.takeoff.*', async () => {
    const internalFacts = await loadPermissionFacts(
      {
        kind: 'internal',
        context: internalContext([
          'takeoff.view',
          'takeoff.manage',
          'takeoff.approve',
          'takeoff.library.manage',
        ]),
      },
      input,
    );
    const contractorFacts = await loadPermissionFacts(
      externalActor([
        grant({
          capabilities: [
            EXTERNAL_CAPABILITIES.TAKEOFF_VIEW,
            EXTERNAL_CAPABILITIES.TAKEOFF_MANAGE,
            EXTERNAL_CAPABILITIES.TAKEOFF_APPROVE,
            EXTERNAL_CAPABILITIES.TAKEOFF_LIBRARY_MANAGE,
          ],
        }),
      ]),
      input,
    );
    expect(resolveTakeoffPermissions(internalFacts)).toEqual(
      resolveTakeoffPermissions({ ...contractorFacts, canPickFromProjectCloud: true }),
    );
    expect(contractorFacts.canPickFromProjectCloud).toBe(false);
    expect(internalFacts.canPickFromProjectCloud).toBe(true);
  });

  it('clears view/manage/approve when the internal user lacks project.view on that project', async () => {
    const facts = await loadPermissionFacts(
      {
        kind: 'internal',
        context: internalContext(['takeoff.view', 'takeoff.manage', 'takeoff.approve']),
      },
      { ...input, projectId: PROJECT_B },
    );
    expect(facts.canView).toBe(false);
    expect(facts.canManage).toBe(false);
    expect(facts.canApprove).toBe(false);
  });
});

describe('assertAnalysisAccess — vendor + approve project scope', () => {
  it('forbids a contractor from a vendor-tagged analysis they did not create', async () => {
    vi.mocked(findAnalysis).mockResolvedValue({
      id: ANALYSIS,
      projectId: PROJECT_A,
      vendorId: 'vendor-a',
      createdByPrincipalId: 'someone-else',
    } as never);
    await expect(
      assertAnalysisAccess(
        externalActor([grant({ capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })]),
        ANALYSIS,
        'view',
      ),
    ).rejects.toMatchObject({ takeoffCode: 'forbidden' } satisfies Partial<TakeoffError>);
  });

  it('allows office analyses (no vendorId) when the project grant covers takeoff.view', async () => {
    vi.mocked(findAnalysis).mockResolvedValue({
      id: ANALYSIS,
      projectId: PROJECT_A,
      vendorId: null,
      createdByPrincipalId: null,
    } as never);
    await expect(
      assertAnalysisAccess(
        externalActor([grant({ capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW] })]),
        ANALYSIS,
        'view',
      ),
    ).resolves.toMatchObject({ id: ANALYSIS });
  });

  it('does not let takeoff.approve on project A approve an analysis on project B', async () => {
    vi.mocked(findAnalysis).mockResolvedValue({
      id: ANALYSIS,
      projectId: PROJECT_B,
      vendorId: null,
      createdByPrincipalId: null,
    } as never);
    await expect(
      assertAnalysisAccess(
        externalActor([
          grant({
            projectId: PROJECT_A,
            capabilities: [EXTERNAL_CAPABILITIES.TAKEOFF_VIEW, EXTERNAL_CAPABILITIES.TAKEOFF_APPROVE],
          }),
        ]),
        ANALYSIS,
        'approve',
      ),
    ).rejects.toMatchObject({ takeoffCode: 'forbidden' } satisfies Partial<TakeoffError>);
  });
});
