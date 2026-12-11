import { renderTablePages, type DrawingContext, type DrawnPage } from './drawing';
import { scheduleTable, type ScheduleExportKind, type ScheduleQuery } from './schedule-lists';
import type { PanelDocument } from './types';

/** Lines and MTEXT. Not an AutoCAD TABLE entity. */
export function scheduleListPages(document: PanelDocument, context: DrawingContext, kind: ScheduleExportKind, scope?: string | ScheduleQuery | null): DrawnPage[] {
  const table = scheduleTable(document, kind, scope, 'sheet');
  return renderTablePages(document, context, table.title, table.columns, table.rows, 'אין שורות ברשימה.');
}
