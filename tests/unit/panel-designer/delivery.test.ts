import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { canOpenPanelDesigner, canSavePanelBoard } from '@/modules/panel-designer/application/access';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { PDFDocument } from 'pdf-lib';
import { renderPanelBoqXlsx } from '@/modules/panel-designer/application/boq-xlsx';
import { renderPanelPdf, visualRtl } from '@/modules/panel-designer/application/pdf';

function contextWith(keys: readonly string[]): OrgContext {
  return { permissions: new Set(keys) } as unknown as OrgContext;
}

describe('panel designer delivery gates', () => {
  it('records migration 0224 in the journal after owner approval', () => {
    const journal = readFileSync(join(process.cwd(), 'drizzle/migrations/meta/_journal.json'), 'utf8');
    expect(journal).toContain('0224_panel_designer');
  });

  it('opens the designer for an existing tools permission and saves only with the panel permission', () => {
    const viewer = contextWith([PERMISSIONS.TOOLS_EXTERNAL_VIEWER]);
    expect(canOpenPanelDesigner(viewer)).toBe(true);
    expect(canSavePanelBoard(viewer)).toBe(false);
    const designer = contextWith([PERMISSIONS.TOOLS_PANEL_DESIGNER]);
    expect(canSavePanelBoard(designer)).toBe(true);
    expect(canOpenPanelDesigner(contextWith([]))).toBe(false);
  });

  it('keeps Hebrew in visual order and Latin ratings readable', () => {
    expect(visualRtl('לוח')).toBe('חול');
    expect(visualRtl('C16')).toBe('C16');
    expect(visualRtl('מא״ז C16')).toContain('C16');
  });

  it('writes a Hebrew PDF that names the apartment board', async () => {
    const bytes = await renderPanelPdf(apartmentBoardDocument());
    expect(Buffer.from(bytes.subarray(0, 5)).toString('utf8')).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(4);
    const front = await PDFDocument.load(await renderPanelPdf(apartmentBoardDocument(), 'front'));
    expect(front.getPageCount()).toBe(1);
    const xlsx = await renderPanelBoqXlsx(apartmentBoardDocument());
    expect(Buffer.from(xlsx.subarray(0, 2)).toString('utf8')).toBe('PK');
  });
});
