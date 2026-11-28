'use server';

import { AppError, AuthorizationError, DomainRuleError } from '@/shared/errors';
import { withOrgContext } from '@/shared/auth/session';
import {
  browseExternalToolsCloudFolder,
  collectExternalToolsCloudTree,
  loadExternalToolsCloudBrowser,
} from '../application/cloud-source';
import { cloudTreeErrorMessage } from '../domain/cloud-access';

function mapCloudActionError(error: unknown): string {
  if (error instanceof DomainRuleError && error.messageKey.startsWith('externalTools.cloud.')) {
    return cloudTreeErrorMessage(error.messageKey.slice('externalTools.cloud.'.length));
  }
  if (error instanceof AuthorizationError) {
    return 'אין הרשאה לפתיחה מהענן.';
  }
  if (error instanceof AppError && error.messageKey) {
    const key = error.messageKey.replace(/^externalStorage\.errors\./, '');
    if (key === 'notConnected' || key === 'reconnectRequired' || key === 'providerNotConfigured' || key === 'connectionNotFound') {
      return 'חיבור הענן אינו זמין.';
    }
    if (key === 'outOfScope') return 'התיקייה מחוץ להרשאה.';
    if (key === 'fileUnavailable') return 'הקובץ אינו זמין בענן.';
  }
  return 'פתיחה מהענן נכשלה.';
}

export async function loadExternalToolsCloudBrowserAction() {
  try {
    const result = await withOrgContext((context) => loadExternalToolsCloudBrowser(context));
    return {
      context: result.context,
      folderExternalId: result.folderExternalId,
      folderName: result.folderName,
      folders: result.folders,
      files: result.files,
    };
  } catch (error) {
    return { error: mapCloudActionError(error) };
  }
}

export async function browseExternalToolsCloudFolderAction(input: {
  folderExternalId?: string | null;
  folderName?: string | null;
}) {
  try {
    const result = await withOrgContext((context) => browseExternalToolsCloudFolder(context, input));
    return {
      folderExternalId: result.folderExternalId,
      folderName: result.folderName,
      folders: result.listing.folders,
      files: result.listing.files,
    };
  } catch (error) {
    return { error: mapCloudActionError(error) };
  }
}

export async function collectExternalToolsCloudTreeAction(input: {
  folderId?: string | null;
  folderName?: string | null;
  fileId?: string | null;
}) {
  try {
    const result = await withOrgContext((context) => collectExternalToolsCloudTree(context, input));
    return { files: result.files, hostRelativePath: result.hostRelativePath };
  } catch (error) {
    return { error: mapCloudActionError(error) };
  }
}
