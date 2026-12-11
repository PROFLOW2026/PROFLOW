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
import type { ScheduleQuery } from '../domain/schedule-lists';
import { resolveDocumentBrand } from '@/modules/branding/application/resolve-document-brand';
import { listProjectsForOrg } from '@/modules/projects/application/list-projects';
import type { PanelBoardSummary } from './boards';
import type { PanelDocument } from '../domain/types';
import { createQuote, getQuoteById, updateQuote } from '@/modules/quotes';
import { createRfq } from '@/modules/procurement/application/rfqs';
import { listMaterialsForOrg } from '@/modules/procurement/application/materials';
import { HANDOFF_MESSAGES, planPanelHandoff, type HandoffRequest } from '../domain/pricing';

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

export async function exportPanelPdfAction(raw: unknown, kind: PanelPdfKind = 'set', schedule?: ScheduleQuery | null): Promise<PanelActionResult<string>> {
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
      const bytes = await renderPanelPdf(document, kind, { companyName, schedule: schedule ?? undefined });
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

export async function listPanelPriceHintsAction(): Promise<PanelActionResult<{ id: string; name: string; unitPrice: string | null }[]>> {
  try {
    const value = await withOrgContext(async (context) => {
      if (!hasPermission(context, PERMISSIONS.MATERIALS_READ)) return [];
      const rows = await listMaterialsForOrg(context);
      return rows.filter((row) => !row.archivedAt).slice(0, 80).map((row) => ({
        id: row.id,
        name: row.name,
        unitPrice: row.defaultUnitPrice ?? null,
      }));
    });
    return { ok: true, value };
  } catch {
    return { ok: true, value: [] };
  }
}

export async function handoffPanelQuoteAction(input: HandoffRequest): Promise<PanelActionResult<{ quoteId: string }>> {
  const plan = planPanelHandoff({
    mode: input.mode === 'append' ? 'append' : 'new',
    quoteId: input.quoteId,
    title: input.title,
    lines: input.lines,
    supplierNote: input.supplierNote,
    projectId: input.projectId,
    previousFingerprint: input.previousFingerprint,
  });
  if (!plan.ok) return plan;
  if (plan.writes !== 'draft-quote') return { ok: false, message: HANDOFF_MESSAGES.quoteFailed };
  try {
    const quoteId = await withOrgContext(async (context) => {
      const lines = plan.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceAmount: line.unitPriceAmount,
        notes: line.notes,
      }));
      if (plan.mode === 'append' && plan.quoteId) {
        const existing = await getQuoteById(context, plan.quoteId);
        const kept = existing.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
          unitPriceAmount: line.unitPriceAmount,
          estimatedUnitCostAmount: line.estimatedUnitCostAmount,
          notes: line.notes,
        }));
        const notes = [existing.notes, plan.notes].filter(Boolean).join('\n').slice(0, 5000);
        const updated = await updateQuote(context, { quoteId: existing.id, notes, lines: [...kept, ...lines] });
        return updated.id;
      }
      const created = await createQuote(context, {
        title: plan.title,
        taxMode: plan.taxMode,
        notes: plan.notes,
        lines,
      });
      return created.id;
    });
    return { ok: true, value: { quoteId } };
  } catch (error) {
    if (error instanceof AuthorizationError) return { ok: false, message: HANDOFF_MESSAGES.quoteDenied };
    return { ok: false, message: HANDOFF_MESSAGES.quoteFailed };
  }
}

export async function handoffPanelRfqAction(input: HandoffRequest): Promise<PanelActionResult<{ rfqId: string }>> {
  const plan = planPanelHandoff({
    mode: 'rfq',
    title: input.title,
    lines: input.lines,
    supplierNote: input.supplierNote,
    projectId: input.projectId,
    previousFingerprint: input.previousFingerprint,
  });
  if (!plan.ok) return plan;
  try {
    const rfqId = await withOrgContext(async (context) => {
      const created = await createRfq(context, {
        title: plan.title,
        projectId: plan.projectId,
        notes: plan.notes,
        lines: plan.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
        })),
      });
      return created.id;
    });
    return { ok: true, value: { rfqId } };
  } catch (error) {
    if (error instanceof AuthorizationError) return { ok: false, message: HANDOFF_MESSAGES.rfqDenied };
    return { ok: false, message: HANDOFF_MESSAGES.rfqFailed };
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
