import type { PermissionKey } from '@/shared/permissions/catalog';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { OrgContext } from '@/shared/auth/context';
import { hasPermission } from '@/shared/permissions/assert';
import { isOcrIngestionFlagOn } from '@/modules/ocr/domain/feature-gate';

/** Client-safe — settings nav runs in the browser; do not import server DB modules here. */
function isEmployeeAppUser(context: OrgContext): boolean {
  return context.roleKeys.includes('employee') && Boolean(context.employeeApp);
}

export type SettingsSectionKey =
  | 'business'
  | 'calendar'
  | 'branding'
  | 'people'
  | 'roles'
  | 'features'
  | 'costCategories'
  | 'businessCatalogs'
  | 'catalog'
  | 'templates'
  | 'tax'
  | 'numbering'
  | 'approvals'
  | 'portal'
  | 'customFields'
  | 'forms'
  | 'api'
  | 'activity'
  | 'app'
  | 'offlineDrafts'
  | 'banking'
  | 'ocr'
  | 'profile'
  | 'integrations'
  | 'storage'
  // Universal Work Management settings
  | 'stages'
  | 'labels'
  | 'taskTemplates'
  | 'projectTaskTemplates'
  | 'projectTemplates'
  | 'orgProfile'
  | 'modules'
  | 'adoption'
  | 'openSource';

export type SettingsNavGroup =
  | 'myBusiness'
  | 'money'
  | 'peoplePermissions'
  | 'workflow'
  | 'connectionsStorage'
  | 'advanced'
  | 'developers';

export interface SettingsSection {
  readonly key: SettingsSectionKey;
  readonly href: string;
  readonly permission: PermissionKey | null;
  readonly group: SettingsNavGroup;
  /** Hidden from normal Settings nav (route may still exist). */
  readonly hideFromNav?: boolean;
}

/**
 * Settings IA: MY BUSINESS → MONEY → PEOPLE → WORKFLOW → CONNECTIONS → ADVANCED → DEVELOPERS.
 * Portal foundation is not listed for normal customers.
 */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { key: 'business', href: '/settings/business', permission: PERMISSIONS.ORG_READ, group: 'myBusiness' },
  { key: 'calendar', href: '/settings/calendar', permission: PERMISSIONS.ORG_READ, group: 'myBusiness' },
  { key: 'branding', href: '/settings/branding', permission: PERMISSIONS.ORG_READ, group: 'myBusiness' },
  { key: 'profile', href: '/settings/profile', permission: null, group: 'myBusiness' },
  { key: 'orgProfile', href: '/settings/org-profile', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'myBusiness' },
  {
    key: 'businessCatalogs',
    href: '/settings/business-catalogs',
    permission: PERMISSIONS.SETTINGS_MANAGE,
    group: 'myBusiness',
  },

  { key: 'tax', href: '/settings/tax', permission: PERMISSIONS.TAX_MANAGE, group: 'money' },
  { key: 'numbering', href: '/settings/numbering', permission: PERMISSIONS.ORG_READ, group: 'money' },
  { key: 'banking', href: '/settings/banking', permission: PERMISSIONS.BANKING_READ, group: 'money' },
  { key: 'costCategories', href: '/settings/cost-categories', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'money' },
  {
    key: 'integrations',
    href: '/settings/integrations',
    permission: PERMISSIONS.INTEGRATIONS_READ,
    group: 'money',
  },

  { key: 'people', href: '/settings/people', permission: PERMISSIONS.MEMBERS_READ, group: 'peoplePermissions' },
  { key: 'roles', href: '/settings/roles', permission: PERMISSIONS.ROLES_MANAGE, group: 'peoplePermissions' },
  { key: 'approvals', href: '/settings/approvals', permission: PERMISSIONS.APPROVALS_MANAGE, group: 'peoplePermissions' },

  { key: 'features', href: '/settings/features', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'advanced' },
  { key: 'templates', href: '/settings/templates', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'workflow' },
  { key: 'catalog', href: '/settings/catalog', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'workflow' },
  // Universal Work Management workflow settings
  { key: 'stages', href: '/settings/stages', permission: PERMISSIONS.STAGES_MANAGE, group: 'workflow' },
  { key: 'labels', href: '/settings/labels', permission: PERMISSIONS.LABELS_MANAGE, group: 'workflow' },
  { key: 'taskTemplates', href: '/settings/task-templates', permission: PERMISSIONS.TASK_TEMPLATES_MANAGE, group: 'workflow' },
  {
    key: 'projectTaskTemplates',
    href: '/settings/project-task-templates',
    permission: PERMISSIONS.TASK_TEMPLATES_MANAGE,
    group: 'workflow',
  },
  { key: 'projectTemplates', href: '/settings/project-templates', permission: PERMISSIONS.PROJECT_TEMPLATES_MANAGE, group: 'workflow' },
  { key: 'forms', href: '/settings/forms', permission: PERMISSIONS.FORMS_MANAGE, group: 'workflow' },
  { key: 'adoption', href: '/settings/adoption', permission: PERMISSIONS.SETTINGS_MANAGE, group: 'workflow', hideFromNav: true },

  {
    key: 'storage',
    href: '/settings/storage',
    permission: PERMISSIONS.INTEGRATIONS_READ,
    group: 'connectionsStorage',
  },
  {
    key: 'ocr',
    href: '/settings/ocr',
    permission: PERMISSIONS.SETTINGS_MANAGE,
    group: 'connectionsStorage',
    /** Listed in nav only when OCR_INGESTION_ENABLED is on - see accessibleSections. */
    hideFromNav: true,
  },
  { key: 'offlineDrafts', href: '/settings/offline-drafts', permission: null, group: 'connectionsStorage' },

  { key: 'modules', href: '/settings/modules', permission: PERMISSIONS.MODULES_MANAGE, group: 'advanced' },
  { key: 'customFields', href: '/settings/custom-fields', permission: PERMISSIONS.CUSTOM_FIELDS_MANAGE, group: 'advanced' },
  { key: 'activity', href: '/settings/activity', permission: PERMISSIONS.AUDIT_READ, group: 'advanced' },
  { key: 'app', href: '/settings/app', permission: null, group: 'advanced' },
  {
    key: 'openSource',
    href: '/settings/open-source',
    permission: PERMISSIONS.ORG_READ,
    group: 'connectionsStorage',
  },

  {
    key: 'api',
    href: '/settings/api',
    permission: PERMISSIONS.API_MANAGE,
    group: 'developers',
    /** Listed in nav only when API_MANAGE is granted - see accessibleSections. */
    hideFromNav: true,
  },

  // Foundation only - not in customer Settings nav
  {
    key: 'portal',
    href: '/settings/portal',
    permission: PERMISSIONS.PORTAL_MANAGE,
    group: 'developers',
    hideFromNav: true,
  },
];

export const SETTINGS_NAV_GROUP_ORDER: readonly SettingsNavGroup[] = [
  'myBusiness',
  'money',
  'peoplePermissions',
  'workflow',
  'connectionsStorage',
  'advanced',
  'developers',
];

export function canAccessSection(context: OrgContext, section: SettingsSection): boolean {
  if (isEmployeeAppUser(context)) return false;
  if (!section.permission) return true;
  return hasPermission(context, section.permission);
}

export function accessibleSections(context: OrgContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => {
    if (section.key === 'ocr') {
      return isOcrIngestionFlagOn() && canAccessSection(context, section);
    }
    if (section.key === 'api') {
      return canAccessSection(context, section);
    }
    return !section.hideFromNav && canAccessSection(context, section);
  });
}

export function groupSettingsSections(
  sections: readonly SettingsSection[],
): { group: SettingsNavGroup; items: SettingsSection[] }[] {
  const result: { group: SettingsNavGroup; items: SettingsSection[] }[] = [];
  for (const group of SETTINGS_NAV_GROUP_ORDER) {
    const items = sections.filter((section) => section.group === group);
    if (items.length > 0) result.push({ group, items });
  }
  return result;
}

export function canManageSection(context: OrgContext, sectionKey: SettingsSectionKey): boolean {
  switch (sectionKey) {
    case 'business':
    case 'calendar':
    case 'branding':
      return hasPermission(context, PERMISSIONS.ORG_UPDATE);
    case 'numbering':
      return hasPermission(context, PERMISSIONS.ORG_UPDATE);
    case 'people':
      return hasPermission(context, PERMISSIONS.MEMBERS_MANAGE);
    case 'roles':
      return hasPermission(context, PERMISSIONS.ROLES_MANAGE);
    case 'stages':
      return hasPermission(context, PERMISSIONS.STAGES_MANAGE);
    case 'labels':
    case 'taskTemplates':
    case 'projectTaskTemplates':
      return hasPermission(context, PERMISSIONS.TASK_TEMPLATES_MANAGE);
    case 'projectTemplates':
      return hasPermission(context, PERMISSIONS.PROJECT_TEMPLATES_MANAGE);
    case 'orgProfile':
    case 'modules':
    case 'adoption':
      return hasPermission(context, PERMISSIONS.SETTINGS_MANAGE);
    case 'features':
    case 'costCategories':
    case 'businessCatalogs':
    case 'catalog':
    case 'templates':
      return hasPermission(context, PERMISSIONS.SETTINGS_MANAGE);
    case 'tax':
      return hasPermission(context, PERMISSIONS.TAX_MANAGE);
    case 'approvals':
      return hasPermission(context, PERMISSIONS.APPROVALS_MANAGE);
    case 'portal':
      return hasPermission(context, PERMISSIONS.PORTAL_MANAGE);
    case 'customFields':
      return hasPermission(context, PERMISSIONS.CUSTOM_FIELDS_MANAGE);
    case 'forms':
      return hasPermission(context, PERMISSIONS.FORMS_MANAGE);
    case 'api':
      return hasPermission(context, PERMISSIONS.API_MANAGE);
    case 'banking':
      return hasPermission(context, PERMISSIONS.BANKING_MANAGE);
    case 'activity':
    case 'app':
    case 'offlineDrafts':
    case 'profile':
      return false;
    case 'ocr':
      return hasPermission(context, PERMISSIONS.SETTINGS_MANAGE);
    case 'integrations':
      return hasPermission(context, PERMISSIONS.SETTINGS_MANAGE);
    case 'openSource':
      return false;
    default:
      return false;
  }
}
