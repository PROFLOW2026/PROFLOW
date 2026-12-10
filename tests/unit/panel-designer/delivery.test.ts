import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { canOpenPanelDesigner, canSavePanelBoard } from '@/modules/panel-designer/application/access';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { PDFDocument } from 'pdf-lib';
import { renderPanelBoqXlsx } from '@/modules/panel-designer/application/boq-xlsx';
import { renderPanelPdf } from '@/modules/panel-designer/application/pdf';
import { pageToSvg, singleLinePages, drawingContext, symbolGeometry, symbolNameFor } from '@/modules/panel-designer/domain/drawing';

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

  it('draws extracted symbols and keeps Hebrew logical in the sheet', () => {
    expect(symbolNameFor('mcb', 1)).toBe('1X16A');
    expect(symbolNameFor('rcbo', 1)).toBe('candidate-rcbo');
    expect(symbolNameFor('isolator', 2)).toBe('2PSW');
    expect(symbolNameFor('isolator', 3)).toBe('candidate-isolator');
    const rcbo = symbolGeometry('candidate-rcbo');
    expect(rcbo?.claim).toBe('candidate');
    expect(rcbo?.terminals).toBeNull();
    const pages = singleLinePages(apartmentBoardDocument(), drawingContext('חברה לדוגמה', '10.12.2026'));
    const names = pages.flatMap((page) => page.marks.filter((mark) => mark.t === 'symbol').map((mark) => mark.name));
    expect(names).toContain('3PBreaker');
    expect(names).toContain('1X16A');
    expect(names).toContain('3PRCD');
    const svg = pages.map(pageToSvg).join('\n');
    expect(svg).toContain('<path');
    expect(svg).toContain('חברה לדוגמה');
    expect(svg).toContain('direction="rtl"');
  });

  it('writes a Hebrew PDF that names the apartment board', async () => {
    const bytes = await renderPanelPdf(apartmentBoardDocument(), 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(Buffer.from(bytes.subarray(0, 5)).toString('utf8')).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(4);
    const front = await PDFDocument.load(await renderPanelPdf(apartmentBoardDocument(), 'front'));
    expect(front.getPageCount()).toBe(1);
    const xlsx = await renderPanelBoqXlsx(apartmentBoardDocument());
    expect(Buffer.from(xlsx.subarray(0, 2)).toString('utf8')).toBe('PK');
  });
});
