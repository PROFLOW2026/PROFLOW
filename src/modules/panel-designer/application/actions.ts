'use server';

import { AuthorizationError } from '@/shared/errors';
import { withOrgContext } from '@/shared/auth/session';
import { canOpenPanelDesigner } from './access';
import { listPanelBoards, loadPanelBoard, savePanelBoard } from './boards';
import { parsePanelDocument } from '../domain/document';
import { renderPanelPdf } from './pdf';
import type { PanelBoardSummary } from './boards';
import type { PanelDocument } from '../domain/types';

export type PanelActionResult<T> = { ok: true; value: T } | { ok: false; message: string };

function failed(error: unknown): PanelActionResult<never> {
  if (error instanceof AuthorizationError) return { ok: false, message: 'אין הרשאה לתכנון לוחות' };
  const text = error instanceof Error ? error.message : '';
  if (text.includes('panel_schema_version')) return { ok: false, message: 'גרסת המסמך אינה נתמכת' };
  if (text.includes('panel_migration_pending') || text.includes('panel_designer_boards') || text.includes('42P01') || text.includes('does not exist')) {
    return { ok: false, message: 'השמירה בארגון ממתינה לאישור מיגרציה 0224. הורדת JSON נשארת זמינה.' };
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

export async function exportPanelPdfAction(raw: unknown): Promise<PanelActionResult<string>> {
  try {
    const value = await withOrgContext(async (context) => {
      if (!canOpenPanelDesigner(context)) throw new AuthorizationError('panel');
      const document = parsePanelDocument(raw);
      const bytes = await renderPanelPdf(document);
      return Buffer.from(bytes).toString('base64');
    });
    return { ok: true, value };
  } catch (error) {
    return failed(error);
  }
}
