'use server';

import { AuthorizationError } from '@/shared/errors';
import { withOrgContext } from '@/shared/auth/session';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { canOpenPanelDesigner } from './access';
import { listPanelBoards, loadPanelBoard, savePanelBoard } from './boards';
import { parsePanelDocument } from '../domain/document';
import { renderPanelBoqXlsx } from './boq-xlsx';
import { renderPanelPdf, type PanelPdfKind } from './pdf';
import { resolveDocumentBrand } from '@/modules/branding/application/resolve-document-brand';
import { listProjectsForOrg } from '@/modules/projects/application/list-projects';
import type { PanelBoardSummary } from './boards';
import type { PanelDocument } from '../domain/types';

export type PanelActionResult<T> = { ok: true; value: T } | { ok: false; message: string };

function failed(error: unknown): PanelActionResult<never> {
  if (error instanceof AuthorizationError) return { ok: false, message: 'אין הרשאה לתכנון לוחות' };
  const text = error instanceof Error ? error.message : '';
  if (text.includes('panel_schema_version')) return { ok: false, message: 'גרסת המסמך אינה נתמכת' };
  if (text.includes('panel_migration_pending')) return { ok: false, message: 'אין הרשאת שמירה לתכנון לוחות' };
  if (text.includes('panel_designer_boards') || text.includes('42P01') || text.includes('does not exist')) {
    return { ok: false, message: 'שמירת הלוח נכשלה. ייצוא JSON נשאר זמין.' };
  }
  return { ok: false, message: 'השמירה לא הושלמה' };
}

export async function savePanelBoardAction(raw: unknown): Promise<PanelActionResult<PanelDocument>> {
  try {
    const value = await withOrgContext((context) => savePanelBoard(context, raw));
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}

export async function listPanelBoardsAction(): Promise<PanelActionResult<PanelBoardSummary[]>> {
  try {
    const value = await withOrgContext((context) => listPanelBoards(context));
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}

export async function loadPanelBoardAction(id: string): Promise<PanelActionResult<PanelDocument | null>> {
  try {
    const value = await withOrgContext((context) => loadPanelBoard(context, id));
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}

export async function exportPanelPdfAction(raw: unknown, kind: PanelPdfKind = 'set'): Promise<PanelActionResult<string>> {
  try {
    const value = await withOrgContext(async (context) => {
      if (!canOpenPanelDesigner(context)) throw new AuthorizationError('panel');
      const document = parsePanelDocument(raw);
      let companyName = context.organization.name;
      try {
        const brand = await resolveDocumentBrand(context, {});
        companyName = brand.context.companyDisplayName || companyName;
      } catch {
        // Keep the organization name already on the session.
      }
      const bytes = await renderPanelPdf(document, kind, { companyName });
      return Buffer.from(bytes).toString('base64');
    });
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}

export async function exportPanelExcelAction(raw: unknown): Promise<PanelActionResult<string>> {
  try {
    const value = await withOrgContext(async (context) => {
      if (!canOpenPanelDesigner(context)) throw new AuthorizationError('panel');
      const bytes = await renderPanelBoqXlsx(parsePanelDocument(raw));
      return Buffer.from(bytes).toString('base64');
    });
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}

export async function listPanelProjectsAction(): Promise<PanelActionResult<{ id: string; name: string }[]>> {
  try {
    const value = await withOrgContext(async (context) => {
      if (!hasPermission(context, PERMISSIONS.PROJECTS_READ)) return [];
      const rows = await listProjectsForOrg(context, {});
      return rows.slice(0, 80).map((row) => ({ id: row.id, name: row.name }));
    });
    return { ok: true, value };
  } catch {
    return { ok: true, value: [] };
  }
}
