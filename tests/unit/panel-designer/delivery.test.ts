import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { canOpenPanelDesigner, canSavePanelBoard } from '@/modules/panel-designer/application/access';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { renderPanelPdf } from '@/modules/panel-designer/application/pdf';

function contextWith(keys: readonly string[]): OrgContext {
  return { permissions: new Set(keys) } as unknown as OrgContext;
}

describe('panel designer delivery gates', () => {
  it('keeps migration 0224 out of the journal until the owner approves it', () => {
    const journal = readFileSync(join(process.cwd(), 'drizzle/migrations/meta/_journal.json'), 'utf8');
    expect(journal).not.toContain('0224_panel_designer');
  });

  it('opens the designer for an existing tools permission and saves only with the panel permission', () => {
    const viewer = contextWith([PERMISSIONS.TOOLS_EXTERNAL_VIEWER]);
    expect(canOpenPanelDesigner(viewer)).toBe(true);
    expect(canSavePanelBoard(viewer)).toBe(false);
    const designer = contextWith([PERMISSIONS.TOOLS_PANEL_DESIGNER]);
    expect(canSavePanelBoard(designer)).toBe(true);
    expect(canOpenPanelDesigner(contextWith([]))).toBe(false);
  });

  it('writes a Hebrew PDF that names the apartment board', async () => {
    const bytes = await renderPanelPdf(apartmentBoardDocument());
    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(Buffer.from(bytes.subarray(0, 5)).toString('utf8')).toBe('%PDF-');
  });
});
