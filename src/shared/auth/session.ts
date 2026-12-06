import 'server-only';
import { cache } from 'react';
import { revalidateTag } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { redirect } from '@/shared/i18n/navigation';
import { performance } from 'node:perf_hooks';
import { armProbeFromRequest, noteOrgAuthz, probeForRequest } from '@/shared/perf/prod-probe';
import { getSupabaseUser, isSupabaseConfigured } from '@/shared/supabase/server';
import { isDatabaseConfigured, withUserContext } from '@/shared/db/client';
import type { AuthenticatedUser, OrgContext, OrganizationSummary } from '@/shared/auth/context';
import {
  getRequestOrgAuthzMemo,
  orgAuthzMemoKey,
  orgContextFromAuthzSnapshot,
} from '@/shared/auth/org-authz-memo';
import { loadCachedOrgAuthz, orgAuthzCacheTag } from '@/shared/auth/cached-authz';
import { loadCachedSessionDb, sessionDbCacheTag } from '@/shared/auth/cached-session-db';
import {
  getOrgRequestTxFrame,
  runInOrgRequestTxFrame,
  type OrgRequestTxFrame,
} from '@/shared/auth/org-request-tx';
import { canReuseNestedOrgRequestFrame } from '@/shared/auth/org-context-nesting';
import { setActiveOrganizationPreference } from '@/modules/identity/application/ensure-profile';
import { getModuleVisibility } from '@/modules/tenancy/application/read-module-visibility';
import { loadShellOrgSettings } from '@/modules/tenancy/application/shell-org-settings';
import { getBusinessProfile } from '@/modules/tenancy/domain/business-profiles';
import { dashboardCardsForPersona } from '@/modules/tenancy/domain/experience-dashboard';
import { applyComplexityToVisibility } from '@/modules/tenancy/domain/experience-complexity';
import {
  personaForBusinessProfile,
  resolveExperienceRoleSurface,
} from '@/modules/tenancy/domain/experience-persona';
import type { ModuleVisibility } from '@/modules/tenancy/domain/types';
import { getShellOrgLogoUrl } from '@/modules/branding';
import {
  canUseExperiencePreview,
  resolveExperiencePreview,
} from '@/modules/tenancy/domain/experience-preview';
import { readExperiencePreviewCookie } from '@/modules/tenancy/application/experience-preview';
import { serverEnv } from '@/shared/env/server';
import { resolveExperienceFamily } from '@/modules/tenancy/domain/experience-family';
import { AuthenticationRequiredError, AppError } from '@/shared/errors';

/**
 * Server-side session and tenant resolution (docs 72 §5, 73 §4).
 *
 * Everything the app renders for a signed-in user flows through here, which is
 * what keeps "is this person allowed to see this organization?" a single
 * answered question rather than a per-page decision.
 */

export type SessionState =
  | { status: 'unconfigured' }
  | { status: 'anonymous' }
  | {
      status: 'authenticated';
      user: AuthenticatedUser;
      memberships: (OrganizationSummary & { membershipId: string })[];
      activeOrganizationId: string | null;
    };

/**
 * Cached per request: a page and its layout both need the session, and neither
 * should trigger a second round trip to the auth server.
 */
export const getSessionState = cache(async (): Promise<SessionState> => {
  await armProbeFromRequest();
  const store = await probeForRequest();
  const t0 = store ? performance.now() : 0;
  try {
  if (!isSupabaseConfigured() || !isDatabaseConfigured()) return { status: 'unconfigured' };

  const tAuth = store ? performance.now() : 0;
  const authUser = await getSupabaseUser();
  if (store) store.authProviderMs = Math.round(performance.now() - tAuth);
  if (!authUser?.email) return { status: 'anonymous' };

  const tDb = store ? performance.now() : 0;
  const dbState = await loadCachedSessionDb({
    userId: authUser.id,
    email: authUser.email,
    displayName:
      (authUser.user_metadata?.display_name as string | undefined) ??
      (authUser.user_metadata?.full_name as string | undefined) ??
      null,
    metadata: authUser.user_metadata as Record<string, unknown> | undefined,
  });

  const active =
    dbState.memberships.find((membership) => membership.id === dbState.preferredOrganizationId)
      ?.id ??
    dbState.memberships[0]?.id ??
    null;

  if (store) store.sessionDbMs = Math.round(performance.now() - tDb);
  return {
    status: 'authenticated',
    user: dbState.user,
    memberships: dbState.memberships,
    activeOrganizationId: active,
  } as const;
  } finally {
    if (store) store.authMs = Math.round(performance.now() - t0);
  }
});

export async function requireSession(): Promise<
  Extract<SessionState, { status: 'authenticated' }>
> {
  const session = await getSessionState();

  if (session.status === 'unconfigured') redirect({ href: '/setup', locale: await getLocale() });
  if (session.status === 'anonymous') redirect({ href: '/sign-in', locale: await getLocale() });

  return session as Extract<SessionState, { status: 'authenticated' }>;
}

/**
 * Runs `fn` inside a transaction bound to the acting user, with a verified
 * `OrgContext`.
 *
 * The context has to be built inside the transaction because the RLS identity
 * is set with `SET LOCAL`; handing out a context whose executor outlives the
 * transaction would silently produce unfiltered queries.
 */
export type WithOrgContextOptions = {
  /** Merges project-scoped role permissions after `can_access_project` (0174 app parity). */
  readonly projectId?: string;
};

export async function withOrgContext<T>(
  fn: (context: OrgContext) => Promise<T>,
  options?: WithOrgContextOptions,
): Promise<T> {
  await armProbeFromRequest();
  const session = await requireSession();

  if (!session.activeOrganizationId) {
    redirect({ href: '/onboarding', locale: await getLocale() });
  }

  return runInOrgContext(session.user.id, session.activeOrganizationId!, fn, options);
}

/** Project routes: org-wide permissions plus roles scoped to this project only. */
export async function withProjectOrgContext<T>(
  projectId: string,
  fn: (context: OrgContext) => Promise<T>,
): Promise<T> {
  return withOrgContext(fn, { projectId });
}

/** Same as `withOrgContext` but for an organization named explicitly in the URL. */
export async function withOrgContextFor<T>(
  organizationId: string,
  fn: (context: OrgContext) => Promise<T>,
): Promise<T> {
  const session = await requireSession();
  return runInOrgContext(session.user.id, organizationId, fn);
}

/**
 * Opens a fresh RLS-bound transaction for `fn`, but reuses membership /
 * permission / organization rows already resolved earlier in this request.
 *
 * AppShell (`getShellContext`) and page bodies (`withOrgContext`) previously
 * each re-ran `resolveOrgContext` (membership + org + effective permissions).
 * That work is identical within one navigation and is safe to memoize per
 * `(userId, organizationId, locale)` - never across requests or tenants, and
 * never for financial payloads.
 */
export async function runInOrgContext<T>(
  userId: string,
  organizationId: string,
  fn: (context: OrgContext) => Promise<T>,
  options?: WithOrgContextOptions,
): Promise<T> {
  const nested = getOrgRequestTxFrame();
  const locale = await getLocale();

  // Nested reuse is only safe for the *same* organization. Reusing the active
  // org snapshot when callers pass another organizationId (e.g. multi-org
  // switcher open-task badges) would attribute counts/permissions to the wrong tenant.
  if (
    nested &&
    canReuseNestedOrgRequestFrame(nested.snapshot.organizationId, organizationId)
  ) {
    const { enrichOrgContextWithEmployeeApp } = await import(
      '@/modules/employee-app/application/enrich-context'
    );
    const { scopeOrgContextToProject } = await import(
      '@/modules/rbac/application/scope-org-context-to-project'
    );
    const base = orgContextFromAuthzSnapshot(nested.snapshot, {
      userId,
      locale,
      db: nested.tx,
    });
    let context = await enrichOrgContextWithEmployeeApp(base);
    if (options?.projectId) {
      context = await scopeOrgContextToProject(context, options.projectId);
    }
    return fn(context);
  }

  const memo = getRequestOrgAuthzMemo();
  const key = orgAuthzMemoKey(userId, organizationId, locale);
  const memoHit = memo.get(key);

  const orgStore = await probeForRequest();
  const orgStarted = orgStore ? performance.now() : 0;
  const snapshot =
    memoHit ?? (await loadCachedOrgAuthz(userId, organizationId, locale));
  if (orgStore) {
    noteOrgAuthz(memoHit ? 0 : Math.round(performance.now() - orgStarted), Boolean(memoHit), orgStore);
  }
  if (!memoHit) {
    memo.set(key, snapshot);
  }

  return withUserContext(userId, async (tx) => {
    const frame: OrgRequestTxFrame = { tx: tx as OrgRequestTxFrame['tx'], snapshot };
    return runInOrgRequestTxFrame(frame, async () => {
      const { enrichOrgContextWithEmployeeApp } = await import(
        '@/modules/employee-app/application/enrich-context'
      );
      const { scopeOrgContextToProject } = await import(
        '@/modules/rbac/application/scope-org-context-to-project'
      );
      const base = orgContextFromAuthzSnapshot(snapshot, {
        userId,
        locale,
        db: tx,
      });
      let context = await enrichOrgContextWithEmployeeApp(base);
      if (options?.projectId) {
        context = await scopeOrgContextToProject(context, options.projectId);
      }
      return fn(context);
    });
  });
}

/** Switches the remembered organization after re-checking membership. */
export async function setActiveOrganization(organizationId: string): Promise<void> {
  const session = await requireSession();

  const allowed = session.memberships.some((membership) => membership.id === organizationId);
  if (!allowed) throw new AuthenticationRequiredError();

  await withUserContext(session.user.id, async (tx) => {
    await setActiveOrganizationPreference(tx, session.user.id, organizationId);
  });
  revalidateTag(sessionDbCacheTag(session.user.id), 'max');
  revalidateTag(orgAuthzCacheTag(session.user.id, organizationId), 'max');
}

/**
 * Read-only slice of the context used by the app shell - organization name,
 * permissions, role keys and which optional modules are in play. Cached so the
 * sidebar, top bar and page body share one resolution instead of each opening
 * its own transaction.
 */
export const getShellContext = cache(async () => {
  const session = await getSessionState();
  if (session.status !== 'authenticated' || !session.activeOrganizationId) return null;

  try {
    const shell = await runInOrgContext(session.user.id, session.activeOrganizationId, async (context) => {
      const { assertOwnerAppSurface } = await import(
        '@/modules/employee-app/application/session-guard'
      );
      assertOwnerAppSurface(context);

      const { readDemoKind } = await import("@/modules/demo/application/guards");
      const { isDemoOrganization } = await import("@/modules/demo/domain/demo-org");
      const [modules, orgSettings, previewSelection, organizationLogoUrl, demoKind] = await Promise.all([
        getModuleVisibility(context),
        loadShellOrgSettings(context.db, context.organizationId),
        readExperiencePreviewCookie(),
        getShellOrgLogoUrl(context).catch(() => null),
        readDemoKind(context.db, context.organizationId),
      ]);
      const demoActive = isDemoOrganization(demoKind);

      const {
        workMix,
        businessProfileKey,
        complexity,
        customizationMode,
        experienceFamily: storedExperienceFamily,
        experienceProjectsPrimary,
        suggestedDefaults,
      } = orgSettings;

      const env = serverEnv();
      const previewAllowed = canUseExperiencePreview(
        context.roleKeys,
        env.APP_ENV,
        env.PF_EXPERIENCE_PREVIEW,
      );
      const preview = resolveExperiencePreview(previewAllowed ? previewSelection : 'actual');

      const effectiveProfileKey =
        preview.active && preview.profileKey ? preview.profileKey : businessProfileKey;
      const persona = personaForBusinessProfile(effectiveProfileKey);
      const roleSurface = resolveExperienceRoleSurface(context.roleKeys);
      const effectiveWorkMix =
        preview.active && preview.workMix != null ? preview.workMix : workMix;
      const effectiveSuggestedDefaults =
        preview.active && preview.suggestedDefaults
          ? preview.suggestedDefaults
          : suggestedDefaults;
      const experienceFamily = resolveExperienceFamily({
        businessProfileKey: effectiveProfileKey,
        workMix: effectiveWorkMix,
        preferServiceSurface: Boolean(effectiveSuggestedDefaults?.preferServiceSurface),
        customizationMode,
        storedFamily: storedExperienceFamily,
        projectsPrimary: experienceProjectsPrimary,
      });

      let resolvedModules: ModuleVisibility =
        preview.active && preview.modules ? preview.modules : modules;
      // Preview shows the selected profile's recommended surface at full depth so
      // Owner QA is not masked by the org's stored complexity setting.
      const complexityForSurface = preview.active ? 'full' : complexity;
      if (!preview.active && customizationMode === 'profile') {
        const recommended =
          getBusinessProfile(effectiveProfileKey)?.visibleModules ?? [];
        resolvedModules = applyComplexityToVisibility(
          resolvedModules,
          recommended,
          complexityForSurface,
          persona,
          customizationMode,
        ) as ModuleVisibility;
      }

      return {
        user: session.user,
        memberships: session.memberships,
        organization: context.organization,
        organizationId: context.organizationId,
        organizationLogoUrl,
        demoActive,
        permissions: context.permissions,
        roleKeys: context.roleKeys,
        businessProfileKey,
        persona,
        roleSurface,
        complexity,
        dashboardCards: dashboardCardsForPersona(persona),
        modules: resolvedModules,
        workMix: effectiveWorkMix,
        suggestedDefaults: effectiveSuggestedDefaults,
        experienceFamily,
        customizationMode,
        experienceUiOverrides: orgSettings.experienceUiOverrides,
        experiencePreview: {
          allowed: previewAllowed,
          selection: preview.selection,
          active: preview.active,
          labelKey: preview.labelKey,
        },
      };
    });

    // Load other-org badges *outside* the active-org tx frame so nested
    // runInOrgContext cannot reuse the active snapshot for a different org.
    const organizationOpenTaskCounts =
      session.memberships.length > 1
        ? await (
            await import('@/modules/tenancy/application/organization-switcher-open-tasks')
          ).loadOrganizationSwitcherOpenTaskCounts(
            session.user.id,
            session.memberships,
            shell.organizationId,
          )
        : {};

    return { ...shell, organizationOpenTaskCounts };
  } catch (error) {
    // A revoked membership should show the org picker, not an error page.
    if (error instanceof AppError) return null;
    throw error;
  }
});

export type ShellContext = NonNullable<Awaited<ReturnType<typeof getShellContext>>>;

/**
 * App shell permissions merged with project-scoped RBAC (tabs/chrome on project routes).
 * Org-wide cached authz is unchanged; project overlay is computed per `(request, projectId)`.
 */
export async function getShellContextForProject(projectId: string): Promise<ShellContext | null> {
  const base = await getShellContext();
  if (!base) return null;

  const session = await getSessionState();
  if (session.status !== 'authenticated' || !session.activeOrganizationId) return base;

  const scoped = await runInOrgContext(
    session.user.id,
    session.activeOrganizationId,
    async (context) => ({
      permissions: context.permissions,
      roleKeys: context.roleKeys,
    }),
    { projectId },
  );

  return { ...base, permissions: scoped.permissions, roleKeys: scoped.roleKeys };
}

/** Deferred Quick Create prefs — not awaited by AppShell layout. */
export const getShellQuickCreatePrefs = cache(async () => {
  const session = await getSessionState();
  if (session.status !== 'authenticated' || !session.activeOrganizationId) return null;

  return runInOrgContext(session.user.id, session.activeOrganizationId, async (context) => {
    const [orgSettings, previewSelection] = await Promise.all([
      loadShellOrgSettings(context.db, context.organizationId),
      readExperiencePreviewCookie(),
    ]);

    const env = serverEnv();
    const previewAllowed = canUseExperiencePreview(
      context.roleKeys,
      env.APP_ENV,
      env.PF_EXPERIENCE_PREVIEW,
    );
    const preview = resolveExperiencePreview(previewAllowed ? previewSelection : 'actual');

    return {
      workMix: preview.active && preview.workMix != null ? preview.workMix : orgSettings.workMix,
      quickCreateEmphasis:
        preview.active && preview.quickCreateEmphasis
          ? preview.quickCreateEmphasis
          : orgSettings.quickCreateEmphasis,
    };
  });
});
