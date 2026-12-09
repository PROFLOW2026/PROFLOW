import 'server-only';

import { and, desc, eq } from 'drizzle-orm';
import { panelDesignerBoards } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { canSavePanelBoard } from './access';
import { parsePanelDocument } from '../domain/document';
import type { PanelDocument } from '../domain/types';

export interface PanelBoardSummary {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function requireDesigner(context: OrgContext): void {
  if (!canSavePanelBoard(context)) throw new Error('panel_migration_pending');
}

export async function listPanelBoards(context: OrgContext): Promise<PanelBoardSummary[]> {
  requireDesigner(context);
  const rows = await context.db
    .select({
      id: panelDesignerBoards.id,
      name: panelDesignerBoards.name,
      createdAt: panelDesignerBoards.createdAt,
      updatedAt: panelDesignerBoards.updatedAt,
    })
    .from(panelDesignerBoards)
    .where(eq(panelDesignerBoards.organizationId, context.organizationId))
    .orderBy(desc(panelDesignerBoards.updatedAt));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function loadPanelBoard(context: OrgContext, id: string): Promise<PanelDocument | null> {
  requireDesigner(context);
  const rows = await context.db
    .select({ document: panelDesignerBoards.document })
    .from(panelDesignerBoards)
    .where(and(eq(panelDesignerBoards.organizationId, context.organizationId), eq(panelDesignerBoards.id, id)))
    .limit(1);
  const document = rows[0]?.document;
  if (!document) return null;
  return parsePanelDocument(document);
}

export async function savePanelBoard(context: OrgContext, raw: unknown): Promise<PanelDocument> {
  requireDesigner(context);
  const document = parsePanelDocument(raw);
  await context.db
    .insert(panelDesignerBoards)
    .values({
      organizationId: context.organizationId,
      id: document.id,
      createdByUserId: context.userId,
      name: document.name,
      schemaVersion: document.schemaVersion,
      document,
    })
    .onConflictDoUpdate({
      target: [panelDesignerBoards.organizationId, panelDesignerBoards.id],
      set: {
        name: document.name,
        schemaVersion: document.schemaVersion,
        document,
        updatedAt: new Date(),
      },
    });
  return document;
}
