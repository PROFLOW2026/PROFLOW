import 'server-only';

import type { OrgContext } from '@/shared/auth/context';
import { AuthorizationError, DomainRuleError, NotFoundError } from '@/shared/errors';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  employeePermissionScope,
  isEmployeeAppUser,
} from '@/modules/employee-app/application/load-employee-app-context';
import {
  browseOrgStorageFolder,
  loadOrgFileBrowserInitial,
  resolveOrgBrowserRuntime,
  type OrgFileBrowserInitialLoad,
  type OrgBrowserListingResult,
} from '@/modules/external-storage/application/org-browser-service';
import { assertFolderWithinProjectTree } from '@/modules/external-storage/application/browser-scope';
import { isOrganizationStorageConfigured } from '@/modules/external-storage/application/org-storage-gate';
import { isDrawingName } from '../domain/local-files';
import { canBrowseExternalToolsCloud, serverCloudAccessDenied } from '../domain/cloud-access';
import {
  collectCloudDrawingTree,
  type CloudDrawingFile,
} from '../domain/cloud-drawing-tree';

export async function resolveExternalToolsCloudAccess(context: OrgContext): Promise<boolean> {
  return canBrowseExternalToolsCloud({
    storageConfigured: await isOrganizationStorageConfigured(context),
    hasDocumentsRead: hasPermission(context, PERMISSIONS.DOCUMENTS_READ),
    isEmployee: isEmployeeAppUser(context),
    documentsReadScope: employeePermissionScope(context, PERMISSIONS.DOCUMENTS_READ),
    isContractor: false,
  });
}

export function assertExternalToolsCloudAccess(context: OrgContext): void {
  const denied = serverCloudAccessDenied({
    hasToolPermission:
      hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_VIEWER) ||
      hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_TAKEOFF),
    hasDocumentsRead: hasPermission(context, PERMISSIONS.DOCUMENTS_READ),
    isEmployee: isEmployeeAppUser(context),
    documentsReadScope: employeePermissionScope(context, PERMISSIONS.DOCUMENTS_READ),
  });
  if (denied === 'tools') {
    throw new AuthorizationError(
      `${PERMISSIONS.TOOLS_EXTERNAL_VIEWER} | ${PERMISSIONS.TOOLS_EXTERNAL_TAKEOFF}`,
    );
  }
  if (denied) {
    throw new AuthorizationError(PERMISSIONS.DOCUMENTS_READ);
  }
}

export async function loadExternalToolsCloudBrowser(
  context: OrgContext,
): Promise<OrgFileBrowserInitialLoad> {
  assertExternalToolsCloudAccess(context);
  return loadOrgFileBrowserInitial(context);
}

export async function browseExternalToolsCloudFolder(
  context: OrgContext,
  input: { folderExternalId?: string | null; folderName?: string | null },
): Promise<OrgBrowserListingResult> {
  assertExternalToolsCloudAccess(context);
  return browseOrgStorageFolder(context, input);
}

export async function collectExternalToolsCloudTree(
  context: OrgContext,
  input: { folderId?: string | null; folderName?: string | null; fileId?: string | null },
): Promise<{ files: readonly CloudDrawingFile[]; hostRelativePath: string | null }> {
  assertExternalToolsCloudAccess(context);
  const runtime = await resolveOrgBrowserRuntime(context);
  const fileId = input.fileId?.trim() || null;
  const folderId = input.folderId?.trim() || null;

  let rootFolderId: string;
  let rootFolderName: string;
  let hostRelativePath: string | null = null;

  if (fileId) {
    const meta = await runtime.adapter.getFileMetadata(runtime.accessToken, fileId);
    if (!meta?.parentId) throw new NotFoundError('File');
    if (!isDrawingName(meta.name)) {
      throw new DomainRuleError('Selected file is not a drawing', 'externalTools.cloud.not_drawing');
    }
    await assertOrgFolderReachable(runtime, meta.parentId);
    rootFolderId = meta.parentId;
    if (meta.parentId === runtime.organizationRootFolderId) {
      rootFolderName = runtime.organizationRootMapping.displayName;
    } else {
      const parent = await runtime.adapter.getFolder(runtime.accessToken, meta.parentId);
      rootFolderName = parent?.name ?? runtime.organizationRootMapping.displayName;
    }
    hostRelativePath = `${rootFolderName}/${meta.name}`.replace(/\\/g, '/');
  } else if (folderId) {
    await assertOrgFolderReachable(runtime, folderId);
    rootFolderId = folderId;
    if (folderId === runtime.organizationRootFolderId) {
      rootFolderName = runtime.organizationRootMapping.displayName;
    } else {
      rootFolderName =
        input.folderName?.trim() ||
        (await runtime.adapter.getFolder(runtime.accessToken, folderId))?.name ||
        'folder';
    }
  } else {
    throw new DomainRuleError('Folder or file is required', 'externalTools.cloud.empty');
  }

  const result = await collectCloudDrawingTree({
    rootFolderId,
    rootFolderName,
    listFolder: async (id) => {
      await assertOrgFolderReachable(runtime, id);
      const listing = await runtime.adapter.listFolder(runtime.accessToken, id);
      return {
        folders: listing.folders,
        files: listing.files,
        incomplete: listing.incomplete,
      };
    },
  });

  if (!result.ok) {
    throw new DomainRuleError(`Cloud tree ${result.reason}`, `externalTools.cloud.${result.reason}`);
  }

  if (hostRelativePath && !result.files.some((file) => file.relativePath === hostRelativePath)) {
    throw new DomainRuleError('Selected drawing missing from folder', 'externalTools.cloud.empty');
  }

  return { files: result.files, hostRelativePath };
}

async function assertOrgFolderReachable(
  runtime: Awaited<ReturnType<typeof resolveOrgBrowserRuntime>>,
  folderId: string,
): Promise<void> {
  if (folderId === runtime.organizationRootFolderId) return;
  if (runtime.protectedFolderIds.has(folderId)) return;
  await assertFolderWithinProjectTree(
    runtime.adapter,
    runtime.accessToken,
    folderId,
    new Set([runtime.organizationRootFolderId]),
  );
}
