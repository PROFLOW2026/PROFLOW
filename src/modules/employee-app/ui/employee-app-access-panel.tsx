'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import { useRouter } from '@/shared/i18n/navigation';
import { useTranslations } from 'next-intl';
import { ConfirmAction } from '@/components/patterns/confirm-action';
import { useCollapseUnsavedGuard } from '@/components/patterns/use-dialog-unsaved-guard';
import { Alert } from '@/components/ui/alert';
import { ContextualInfo } from '@/components/ui/contextual-info';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { CollapsibleSection } from '@/components/ui/collapsible-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useOptionalToast } from '@/components/ui/toast';
import { EMPLOYEE_PRESETS, type EmployeePresetKey } from '@/modules/employee-app/application/presets';
import {
  EMPLOYEE_DOCUMENT_CATEGORY_KEYS,
  EMPLOYEE_PERMISSION_EDITOR_GROUPS,
  buildSaveGrantsPayload,
  categoriesSetFromPreset,
  categoriesSetFromRecords,
  detectPresetFromState,
  actorCanGrantEmployeePermission,
  editorItemForPermission,
  employeeGrantsUseGrantedProjectsScope,
  grantsMapFromPreset,
  grantsMapFromRecords,
  presetTranslationKey,
  type EditorGrantState,
} from '@/modules/employee-app/application/permission-editor';
import {
  deriveEmployeeAccessStatusView,
  hasActiveTempPinWindow,
} from '@/modules/employee-app/domain/access-status';
import {
  buildEmployeeLoginUrl,
  formatCredentialExpiry,
} from '@/modules/employee-app/domain/credentials-share';
import {
  activateEmployeeAppAction,
  blockEmployeeAppAction,
  disableEmployeeAppAction,
  resetEmployeeAppPinAction,
  resumeEmployeeAppAction,
  revokeEmployeeAppSessionsAction,
  saveEmployeeAppGrantsEditorAction,
  suspendEmployeeAppAction,
} from '@/app/[locale]/(app)/workforce/employees/employee-app-actions';
import type { EmployeeAppAccountRecord, EmployeePermissionGrantRecord } from '@/modules/employee-app/domain/types';
import { PERMISSIONS, type PermissionKey } from '@/shared/permissions/catalog';
import type { PermissionScope } from '@/shared/permissions/scopes';
import { DOCUMENT_CATEGORIES, type DocumentCategory } from '@/modules/documents/domain/categories';
import { cn } from '@/shared/ui/cn';
import {
  ACCESS_CREDENTIALS_INSET_CLASS,
  ACCESS_CREDENTIAL_VALUE_CLASS,
  AccessInfoField,
} from './access-info-field';
import { EmployeeCredentialsShareDialog } from './employee-credentials-share-dialog';
import { useEmployeeDetailUnsaved } from '@/modules/workforce/ui/employee-detail-unsaved-context';

interface ShareableCredentials {
  readonly username: string;
  readonly temporaryPin: string;
  readonly temporaryPinExpiresAt: string;
}

export interface EmployeeAppProjectOption {
  readonly id: string;
  readonly name: string;
}

interface Props {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly employeeNumber: string | null;
  readonly employeePhone: string | null;
  readonly employeeEmail: string | null;
  readonly organizationName: string;
  readonly locale: string;
  readonly appOrigin: string;
  readonly account: EmployeeAppAccountRecord | null;
  readonly grants: readonly EmployeePermissionGrantRecord[];
  readonly documentCategories: ReadonlyMap<DocumentCategory, boolean>;
  readonly shareableCredentials: ShareableCredentials | null;
  readonly actorPermissions: readonly PermissionKey[];
  readonly assignableProjects: readonly EmployeeAppProjectOption[];
  readonly grantedProjectIds: readonly string[];
}

const PRESET_SELECT_KEYS = EMPLOYEE_PRESETS.filter((preset) => preset.key !== 'custom');

function scopeLabelKey(scope: PermissionScope): string {
  return `scopes.${scope}`;
}

function savedGrantsSignature(
  grants: Map<PermissionKey, EditorGrantState>,
): string {
  const entries = [...grants.values()]
    .filter((state) => state.granted && !state.roleBaseline)
    .map((state) => `${state.permissionKey}:${state.scope}`)
    .sort();
  return entries.join('|');
}

function categoriesSignature(categories: Set<DocumentCategory>): string {
  return [...categories].sort().join('|');
}

function projectIdsSignature(projectIds: Set<string>): string {
  return [...projectIds].sort().join('|');
}

export function EmployeeAppAccessPanel({
  employeeId,
  employeeName,
  employeePhone,
  employeeEmail,
  organizationName,
  locale,
  appOrigin,
  account,
  grants: initialGrants,
  documentCategories: initialCategories,
  shareableCredentials: serverShareableCredentials,
  actorPermissions,
  assignableProjects,
  grantedProjectIds: initialGrantedProjectIds,
}: Props) {
  const t = useTranslations('employeeApp.admin');
  const tStatus = useTranslations('employeeApp.status');
  const tPresets = useTranslations('employeeApp.presets');
  const tPermissions = useTranslations('employeeApp.permissions');
  const tDocCategories = useTranslations('documents.categories');
  const toast = useOptionalToast();
  const router = useRouter();

  const loginUrl = useMemo(
    () => buildEmployeeLoginUrl(appOrigin, locale, account?.username),
    [appOrigin, locale, account?.username],
  );

  const initialGrantMap = useMemo(
    () =>
      grantsMapFromRecords(initialGrants, {
        includeRoleBaseline: Boolean(account && account.status !== 'inactive'),
      }),
    [initialGrants, account],
  );
  const initialCategorySet = useMemo(
    () => categoriesSetFromRecords(initialCategories),
    [initialCategories],
  );
  const initialPreset = useMemo((): EmployeePresetKey => {
    const detected = detectPresetFromState(initialGrantMap, initialCategorySet);
    if (detected === 'custom' && initialGrants.length === 0 && !account) {
      return 'field_worker';
    }
    return detected;
  }, [initialGrantMap, initialCategorySet, initialGrants.length, account]);

  const actorPermissionSet = useMemo(
    () => new Set<PermissionKey>(actorPermissions),
    [actorPermissions],
  );
  const initialProjectIdSet = useMemo(
    () => new Set(initialGrantedProjectIds),
    [initialGrantedProjectIds],
  );

  const [grantState, setGrantState] = useState(() => initialGrantMap);
  const [categoryState, setCategoryState] = useState(() => initialCategorySet);
  const [projectIdState, setProjectIdState] = useState(() => initialProjectIdSet);
  const [selectedPreset, setSelectedPreset] = useState<EmployeePresetKey>(() => initialPreset);
  const [presetAppliedInSession, setPresetAppliedInSession] = useState(false);
  const [actionShareableCredentials, setActionShareableCredentials] =
    useState<ShareableCredentials | null>(null);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [saveMessage, setSaveMessage] = useState<'success' | 'error' | null>(null);
  const [pending, startTransition] = useTransition();

  const usesGrantedProjects = useMemo(
    () => employeeGrantsUseGrantedProjectsScope(grantState),
    [grantState],
  );

  const isDirty = useMemo(() => {
    return (
      savedGrantsSignature(grantState) !== savedGrantsSignature(initialGrantMap) ||
      categoriesSignature(categoryState) !== categoriesSignature(initialCategorySet) ||
      (usesGrantedProjects &&
        projectIdsSignature(projectIdState) !== projectIdsSignature(initialProjectIdSet))
    );
  }, [
    grantState,
    categoryState,
    projectIdState,
    initialGrantMap,
    initialCategorySet,
    initialProjectIdSet,
    usesGrantedProjects,
  ]);

  useEmployeeDetailUnsaved('employee-app-grants', isDirty);

  const permissionsCollapseGuard = useCollapseUnsavedGuard({
    dirty: isDirty,
    confirmMessage: t('unsavedCollapseConfirm'),
  });

  const showPresetRequiresSave =
    Boolean(account && account.status !== 'inactive') &&
    (presetAppliedInSession || selectedPreset !== initialPreset);

  const documentsReadGranted = grantState.get(PERMISSIONS.DOCUMENTS_READ)?.granted === true;
  const allFoldersGranted = useMemo(
    () => DOCUMENT_CATEGORIES.every((category) => categoryState.has(category)),
    [categoryState],
  );
  const statusView = account ? deriveEmployeeAccessStatusView(account) : null;
  const tempPinActive = account ? hasActiveTempPinWindow(account) : false;

  const effectiveShareableCredentials =
    serverShareableCredentials ?? actionShareableCredentials;
  const canShare = Boolean(
    effectiveShareableCredentials &&
      new Date(effectiveShareableCredentials.temporaryPinExpiresAt) > new Date() &&
      effectiveShareableCredentials.temporaryPin,
  );

  const shareDialogCredentials = useMemo(() => {
    if (!canShare || !effectiveShareableCredentials) return null;
    return {
      employeeName,
      organizationName,
      username: effectiveShareableCredentials.username,
      temporaryPin: effectiveShareableCredentials.temporaryPin,
      temporaryPinExpiresAt: new Date(effectiveShareableCredentials.temporaryPinExpiresAt),
      loginUrl,
    };
  }, [
    canShare,
    effectiveShareableCredentials,
    employeeName,
    organizationName,
    loginUrl,
  ]);

  const syncPresetDetection = useCallback(
    (grants: Map<PermissionKey, EditorGrantState>, categories: Set<DocumentCategory>) => {
      setSelectedPreset(detectPresetFromState(grants, categories));
    },
    [],
  );

  function openShareDialog(credentials: ShareableCredentials) {
    setActionShareableCredentials(credentials);
    setShareDialogOpen(true);
  }

  function run(action: () => Promise<unknown>) {
    startTransition(() => {
      void action();
    });
  }

  async function copyText(text: string, successMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast?.push(successMessage, 'success');
    } catch {
      toast?.push(t('copyFailed'), 'danger');
    }
  }

  function applyPreset(key: EmployeePresetKey) {
    if (key === 'custom') {
      setSelectedPreset('custom');
      setPresetAppliedInSession(true);
      return;
    }
    const grants = grantsMapFromPreset(key);
    if (account && account.status !== 'inactive') {
      grants.set(PERMISSIONS.ATTENDANCE_SELF, {
        permissionKey: PERMISSIONS.ATTENDANCE_SELF,
        scope: 'self_only',
        granted: true,
        roleBaseline: true,
      });
    }
    const categories = categoriesSetFromPreset(key);
    setGrantState(grants);
    setCategoryState(categories);
    setSelectedPreset(key);
    setPresetAppliedInSession(true);
  }

  function setPermissionGranted(permissionKey: PermissionKey, granted: boolean) {
    const existing = grantState.get(permissionKey);
    if (existing?.roleBaseline) return;
    if (granted && !actorCanGrantEmployeePermission(permissionKey, actorPermissionSet)) return;

    const nextGrants = new Map(grantState);
    if (granted) {
      const item = editorItemForPermission(permissionKey);
      nextGrants.set(permissionKey, {
        permissionKey,
        scope: item?.scopes[0] ?? 'self_only',
        granted: true,
      });
    } else {
      nextGrants.delete(permissionKey);
    }

    const nextCategories =
      !granted && permissionKey === PERMISSIONS.DOCUMENTS_READ
        ? new Set<DocumentCategory>()
        : categoryState;

    setGrantState(nextGrants);
    if (nextCategories !== categoryState) {
      setCategoryState(nextCategories);
    }
    syncPresetDetection(nextGrants, nextCategories);
  }

  function setPermissionScope(permissionKey: PermissionKey, scope: PermissionScope) {
    setGrantState((prev) => {
      const next = new Map(prev);
      const existing = next.get(permissionKey);
      if (!existing?.granted || existing.roleBaseline) return prev;
      next.set(permissionKey, { ...existing, scope });
      syncPresetDetection(next, categoryState);
      return next;
    });
  }

  function toggleCategory(category: DocumentCategory, checked: boolean) {
    setCategoryState((prev) => {
      const next = new Set(prev);
      if (checked) next.add(category);
      else next.delete(category);
      syncPresetDetection(grantState, next);
      return next;
    });
  }

  function selectAllGrantablePermissions() {
    const next = new Map(grantState);
    for (const group of EMPLOYEE_PERMISSION_EDITOR_GROUPS) {
      for (const item of group.items) {
        const existing = next.get(item.permissionKey);
        if (existing?.roleBaseline) continue;
        if (!actorCanGrantEmployeePermission(item.permissionKey, actorPermissionSet)) continue;
        next.set(item.permissionKey, {
          permissionKey: item.permissionKey,
          scope: existing?.scope ?? item.scopes[0] ?? 'self_only',
          granted: true,
        });
      }
    }
    setGrantState(next);
    syncPresetDetection(next, categoryState);
    setSelectedPreset('custom');
  }

  function clearAllGrantablePermissions() {
    const next = new Map(grantState);
    for (const group of EMPLOYEE_PERMISSION_EDITOR_GROUPS) {
      for (const item of group.items) {
        const existing = next.get(item.permissionKey);
        if (existing?.roleBaseline) continue;
        if (!actorCanGrantEmployeePermission(item.permissionKey, actorPermissionSet)) continue;
        next.delete(item.permissionKey);
      }
    }
    const nextCategories =
      next.get(PERMISSIONS.DOCUMENTS_READ)?.granted === true
        ? categoryState
        : new Set<DocumentCategory>();
    setGrantState(next);
    if (nextCategories !== categoryState) {
      setCategoryState(nextCategories);
    }
    syncPresetDetection(next, nextCategories);
    setSelectedPreset('custom');
  }

  function setAllProjects(selected: boolean) {
    setProjectIdState(() => {
      if (!selected) return new Set<string>();
      return new Set(assignableProjects.map((project) => project.id));
    });
  }

  function toggleProjectGrant(projectId: string, checked: boolean) {
    setProjectIdState((prev) => {
      const next = new Set(prev);
      if (checked) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  }

  async function savePermissions() {
    setSaveMessage(null);
    try {
      await saveEmployeeAppGrantsEditorAction(employeeId, {
        grants: buildSaveGrantsPayload(grantState),
        documentCategories: [...categoryState],
        projectIds: usesGrantedProjects ? [...projectIdState] : undefined,
      });
      setPresetAppliedInSession(false);
      setSaveMessage('success');
    } catch {
      setSaveMessage('error');
    }
  }

  async function handleActivate() {
    setSaveMessage(null);
    const presetKey = selectedPreset === 'custom' ? 'field_worker' : selectedPreset;
    const result = await activateEmployeeAppAction(employeeId, presetKey);

    await saveEmployeeAppGrantsEditorAction(employeeId, {
      grants: buildSaveGrantsPayload(grantState),
      documentCategories: [...categoryState],
      projectIds: employeeGrantsUseGrantedProjectsScope(grantState)
        ? [...projectIdState]
        : undefined,
    });

    openShareDialog({
      username: result.username,
      temporaryPin: result.temporaryPin,
      temporaryPinExpiresAt: result.temporaryPinExpiresAt,
    });
    router.refresh();
  }

  async function handleResetPin() {
    if (!account) return;
    const result = await resetEmployeeAppPinAction(employeeId);
    openShareDialog({
      username: account.username,
      temporaryPin: result.temporaryPin,
      temporaryPinExpiresAt: result.temporaryPinExpiresAt,
    });
    router.refresh();
  }

  async function handleCreateTempPin() {
    await handleResetPin();
  }

  const permissionEditor = (
    <div className="space-y-4">
      {isDirty ? (
        <Alert tone="warning">{t('unsavedGrantsWarning')}</Alert>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-[220px] flex-col gap-1">
          <span className="text-xs text-[var(--pf-text-secondary)]">{t('preset')}</span>
          <Select
            value={selectedPreset}
            onValueChange={(value) => applyPreset(value as EmployeePresetKey)}
            disabled={pending}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRESET_SELECT_KEYS.map((preset) => (
                <SelectItem key={preset.key} value={preset.key}>
                  {tPresets(presetTranslationKey(preset.key))}
                </SelectItem>
              ))}
              <SelectItem value="custom">{tPresets('custom')}</SelectItem>
            </SelectContent>
          </Select>
          {showPresetRequiresSave ? (
            <p className="text-xs text-[var(--pf-text-secondary)]">{t('presetRequiresSave')}</p>
          ) : null}
          {selectedPreset === 'external_consultant' ? (
            <ContextualInfo
              dialogTitle={tPresets('externalConsultant')}
              content={tPresets('externalConsultantHint')}
              size="sm"
            />
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={selectAllGrantablePermissions}
          >
            {t('selectAllPermissions')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={clearAllGrantablePermissions}
          >
            {t('clearAllPermissions')}
          </Button>
        </div>
      </div>

      <div className="space-y-5">
        {EMPLOYEE_PERMISSION_EDITOR_GROUPS.map((group) => (
          <section key={group.id} className="space-y-2">
            <h4 className="text-sm font-medium">{tPermissions(`groups.${group.labelKey}`)}</h4>
            <ul className="space-y-2">
              {group.items.map((item) => {
                const state = grantState.get(item.permissionKey);
                const checked = state?.granted === true;
                const locked = state?.roleBaseline === true;
                const grantable = actorCanGrantEmployeePermission(item.permissionKey, actorPermissionSet);
                const showScope = checked && item.scopes.length > 1 && !locked;

                return (
                  <li
                    key={item.permissionKey}
                    className="flex flex-col gap-2 rounded-md border border-[var(--pf-border)] px-3 py-2 sm:flex-row sm:items-center sm:justify-between" data-pf-region="employee"
                  >
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={checked}
                        disabled={locked || pending || !grantable}
                        onCheckedChange={(value) =>
                          setPermissionGranted(item.permissionKey, value === true)
                        }
                      />
                      <span>{tPermissions(`items.${item.labelKey}`)}</span>
                    </label>
                    {showScope ? (
                      <div className="flex min-w-[200px] flex-col gap-1 sm:items-end">
                        <span className="text-xs text-[var(--pf-text-secondary)]">
                          {t('scopeLabel')}
                        </span>
                        <Select
                          value={state?.scope ?? item.scopes[0]}
                          onValueChange={(value) =>
                            setPermissionScope(item.permissionKey, value as PermissionScope)
                          }
                          disabled={pending}
                        >
                          <SelectTrigger className="h-8">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {item.scopes.map((scope) => (
                              <SelectItem key={scope} value={scope}>
                                {tPermissions(scopeLabelKey(scope))}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {usesGrantedProjects && account && account.status !== 'inactive' ? (
        <section className="space-y-3 rounded-lg border border-[var(--pf-border-default)] p-3">
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <h4 className="text-sm font-medium">{t('projectScopeTitle')}</h4>
              <ContextualInfo dialogTitle={t('projectScopeTitle')} content={t('projectScopeHint')} size="sm" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={pending || assignableProjects.length === 0}
              onClick={() => setAllProjects(true)}
            >
              {t('selectAllProjects')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() => setAllProjects(false)}
            >
              {t('clearAllProjects')}
            </Button>
          </div>
          {assignableProjects.length === 0 ? (
            <p className="text-sm text-[var(--pf-text-muted)]">{t('projectScopeEmpty')}</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {assignableProjects.map((project) => (
                <li key={project.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={projectIdState.has(project.id)}
                      disabled={pending}
                      onCheckedChange={(value) => toggleProjectGrant(project.id, value === true)}
                    />
                    <span className="min-w-0 truncate">{project.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {account && account.status !== 'inactive' ? (
        <div className="flex flex-col gap-2">
          <Button type="button" disabled={pending} onClick={() => run(savePermissions)}>
            {t('savePermissions')}
          </Button>
          {saveMessage === 'success' ? (
            <Alert tone="success">{t('permissionsSaved')}</Alert>
          ) : null}
          {saveMessage === 'error' ? (
            <Alert tone="danger">{t('permissionsSaveFailed')}</Alert>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  function setAllCategories(checked: boolean) {
    setCategoryState(() => {
      const next = checked ? new Set<DocumentCategory>(DOCUMENT_CATEGORIES) : new Set<DocumentCategory>();
      syncPresetDetection(grantState, next);
      return next;
    });
  }

  const documentsSection =
    documentsReadGranted ? (
      <section className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1">
            <h4 className="text-sm font-medium">{t('folderAccessTitle')}</h4>
            <ContextualInfo dialogTitle={t('folderAccessTitle')} content={t('folderAccessHint')} size="sm" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={allFoldersGranted ? 'primary' : 'secondary'}
            disabled={pending}
            onClick={() => setAllCategories(true)}
          >
            {t('folderAccessAll')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={!allFoldersGranted && categoryState.size > 0 ? 'primary' : 'secondary'}
            disabled={pending}
            onClick={() => setAllCategories(false)}
          >
            {t('folderAccessSelected')}
          </Button>
        </div>
        {allFoldersGranted ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('folderAccessAllSummary')}</p>
        ) : (
          <>
            <div className="flex items-center gap-1">
              <h5 className="text-sm font-medium">{t('documentCategories')}</h5>
              <ContextualInfo
                dialogTitle={t('documentCategories')}
                content={t('documentCategoriesHint')}
                size="sm"
              />
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {EMPLOYEE_DOCUMENT_CATEGORY_KEYS.map((category) => (
                <li key={category}>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={categoryState.has(category)}
                      disabled={pending}
                      onCheckedChange={(value) => toggleCategory(category, value === true)}
                    />
                    <span>{tDocCategories(category)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    ) : null;

  const accessDetailsSection =
    account && account.status !== 'inactive' ? (
      <section className="max-w-sm space-y-4">
        <AccessInfoField
          label={t('status')}
          value={
            <span className="flex flex-col gap-0.5">
              <span>{tStatus(statusView!.statusKey)}</span>
              {statusView?.hintKey ? (
                <span className="text-xs font-normal text-[var(--pf-text-secondary)]">
                  {tStatus(statusView.hintKey)}
                </span>
              ) : null}
            </span>
          }
        />

        <div className={cn('flex flex-col gap-4', ACCESS_CREDENTIALS_INSET_CLASS)}>
          <AccessInfoField
            label={t('username')}
            value={account.username}
            valueDir="ltr"
            valueClassName={ACCESS_CREDENTIAL_VALUE_CLASS}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void copyText(account.username, t('usernameCopied'))}
              >
                {t('copy')}
              </Button>
            }
          />

          {canShare && effectiveShareableCredentials ? (
            <>
              <AccessInfoField
                label={t('tempPinLabel')}
                value={effectiveShareableCredentials.temporaryPin}
                valueDir="ltr"
                valueClassName={ACCESS_CREDENTIAL_VALUE_CLASS}
                actions={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void copyText(effectiveShareableCredentials.temporaryPin, t('pinCopied'))
                    }
                  >
                    {t('copy')}
                  </Button>
                }
              />
              <AccessInfoField
                label={t('tempPinExpiry')}
                value={formatCredentialExpiry(
                  new Date(effectiveShareableCredentials.temporaryPinExpiresAt),
                  locale,
                )}
                valueDir="ltr"
              />
            </>
          ) : (
            <AccessInfoField label={t('tempPinLabel')} value={t('tempPinInactive')} />
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {canShare ? (
            <Button type="button" disabled={pending} onClick={() => setShareDialogOpen(true)}>
              {t('shareCredentials')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => run(handleCreateTempPin)}
            >
              {t('createTempPin')}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" asChild>
            <a href={loginUrl} target="_blank" rel="noopener noreferrer">
              {t('openLoginPage')}
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void copyText(loginUrl, t('linkCopied'))}
          >
            {t('copyLoginLink')}
          </Button>
        </div>

        {!canShare && tempPinActive ? (
          <ContextualInfo dialogTitle={t('tempPinLabel')} content={t('legacyTempPinHint')} size="sm" />
        ) : null}
      </section>
    ) : (
      <section className="space-y-4">
        <div className="flex justify-end">
          <ContextualInfo dialogTitle={t('title')} content={t('noAccessHint')} size="sm" />
        </div>
        <Button type="button" disabled={pending} onClick={() => run(handleActivate)}>
          {t('activate')}
        </Button>
      </section>
    );

  const accountActionsSection =
    account && account.status !== 'inactive' ? (
      <section className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => run(handleResetPin)}
          >
            {t('resetPin')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => run(() => revokeEmployeeAppSessionsAction(employeeId))}
          >
            {t('revokeSessions')}
          </Button>
          {account.status === 'active' ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => run(() => suspendEmployeeAppAction(employeeId))}
            >
              {t('suspend')}
            </Button>
          ) : null}
          {account.status === 'suspended' ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => run(() => resumeEmployeeAppAction(employeeId))}
            >
              {t('resume')}
            </Button>
          ) : null}
          {account.status !== 'blocked' ? (
            <ConfirmAction
              title={t('confirm.blockTitle')}
              description={<p>{t('confirm.blockDescription', { name: employeeName })}</p>}
              confirmLabel={t('block')}
              successMessage={t('confirm.blockSuccess')}
              onConfirm={async () => {
                await blockEmployeeAppAction(employeeId);
                router.refresh();
              }}
              trigger={
                <Button type="button" variant="danger" disabled={pending}>
                  {t('block')}
                </Button>
              }
            />
          ) : null}
          <ConfirmAction
            title={t('confirm.disableTitle')}
            description={<p>{t('confirm.disableDescription', { name: employeeName })}</p>}
            confirmLabel={t('disable')}
            successMessage={t('confirm.disableSuccess')}
            onConfirm={async () => {
              await disableEmployeeAppAction(employeeId);
              router.refresh();
            }}
            trigger={
              <Button type="button" variant="secondary" disabled={pending}>
                {t('disable')}
              </Button>
            }
          />
        </div>
      </section>
    ) : null;

  const permissionsSaveCollapsed =
    account && account.status !== 'inactive' && isDirty ? (
      <Button type="button" size="sm" disabled={pending} onClick={() => run(savePermissions)}>
        {t('savePermissions')}
      </Button>
    ) : null;

  return (
    <Card className="min-w-0 max-w-full space-y-4 p-4 sm:p-6" data-pf-region="employee">
      <h2 className="text-lg font-semibold">{t('title')}</h2>

      <CollapsibleSection title={t('sectionAccess')}>{accessDetailsSection}</CollapsibleSection>

      {accountActionsSection ? (
        <CollapsibleSection title={t('sectionAccountActions')}>
          {accountActionsSection}
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection
        title={t('sectionPermissions')}
        summary={tPresets(presetTranslationKey(selectedPreset))}
        keepMounted
        collapsedActions={permissionsSaveCollapsed}
        onBeforeToggle={permissionsCollapseGuard}
      >
        {permissionEditor}
      </CollapsibleSection>

      {documentsSection ? (
        <CollapsibleSection title={t('sectionDocuments')}>{documentsSection}</CollapsibleSection>
      ) : null}

      {shareDialogCredentials ? (
        <EmployeeCredentialsShareDialog
          open={shareDialogOpen}
          onOpenChange={setShareDialogOpen}
          credentials={shareDialogCredentials}
          employeePhone={employeePhone}
          employeeEmail={employeeEmail}
        />
      ) : null}
    </Card>
  );
}
