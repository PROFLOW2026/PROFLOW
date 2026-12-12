import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { activeBoard, type CommandResult } from '@/modules/panel-designer/domain/document';
import { applyFieldSizeLines } from '@/modules/panel-designer/domain/physical';
import type { PanelDocument } from '@/modules/panel-designer/domain/types';
import { PanelDesignerScreen } from '@/modules/panel-designer/ui/panel-designer-screen';
import { PanelFeedPlan } from '@/modules/panel-designer/ui/panel-feed-plan';
import { PanelStructure } from '@/modules/panel-designer/ui/panel-structure';

function sized(): PanelDocument {
  const created = emptyPanelDocument({ name: 'לוח בדיקה', kind: 'public', rows: 2, modules: 18, fields: 2, sourceName: 'רשת' });
  const sizedDocument = applyFieldSizeLines(created, 'כניסה, 800, 2000, 600\nחלוקה, 600, 2000, 600');
  if (!sizedDocument.ok) throw new Error(sizedDocument.message);
  return sizedDocument.document;
}

function StructureHarness({ initial }: { initial: PanelDocument }) {
  const [document, setDocument] = useState(initial);
  return (
    <PanelStructure
      document={document}
      onApply={(result: CommandResult) => {
        if (result.ok) setDocument(result.document);
      }}
    />
  );
}

function FeedHarness({ initial }: { initial: PanelDocument }) {
  const [document, setDocument] = useState(initial);
  return (
    <PanelFeedPlan
      document={document}
      onApply={(result: CommandResult) => {
        if (result.ok) setDocument(result.document);
      }}
    />
  );
}

describe('industrial panel editing before save', () => {
  it('changes a field, adds one, and keeps the edit on the screen', () => {
    render(<StructureHarness initial={sized()} />);
    const sectionId = activeBoard(sized()).sections[0]!.id;
    fireEvent.change(screen.getAllByDisplayValue('800')[0]!, { target: { value: '900' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'שמירת מידות' })[0]!);
    expect(screen.getByDisplayValue('900')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'הוספת שדה' }));
    expect(screen.getAllByRole('button', { name: 'שמירת מידות' })).toHaveLength(3);
    expect(sectionId).toBeTruthy();
  });

  it('adds a source and a scenario from the feed panel', () => {
    render(<FeedHarness initial={sized()} />);
    fireEvent.change(screen.getByLabelText('מקור'), { target: { value: 'גנרטור חירום' } });
    fireEvent.click(screen.getByRole('button', { name: 'הוספת מקור' }));
    expect(screen.getAllByText(/גנרטור חירום/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'הוספת תרחיש' }));
    expect(screen.getAllByRole('option', { name: 'רשת' }).length).toBeGreaterThan(1);
  });

  it('switches the full front and a field front, then opens export without saving', async () => {
    const user = userEvent.setup();
    const exported = viExport();
    const document = sized();
    const fieldId = activeBoard(document).sections[1]!.id;
    render(
      <NextIntlClientProvider locale="he-IL" messages={{}}>
        <PanelDesignerScreen initial={document} onExportPdf={exported} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByTestId('panel-lineup').textContent).toContain('1400');
    await user.click(screen.getByTestId(`lineup-field-${fieldId}`));
    expect(screen.getByTestId('field-front-label').textContent).toContain('חלוקה');
    expect(screen.getAllByTestId('panel-rail').length).toBeLessThan(4);
    await user.click(screen.getByTestId('lineup-all'));
    expect(screen.queryByTestId('field-front-label')).toBeNull();
    await user.click(screen.getByTestId('documents-menu'));
    await user.click(screen.getByRole('menuitem', { name: 'חזית הלוח' }));
    expect(screen.getByTestId('export-dialog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'הפקה' }));
    expect(exported.kind).toBe('front');
  });
});

function viExport(): { (document: PanelDocument, kind: string): Promise<string | null>; kind: string | null } {
  const fn = Object.assign(async (_document: PanelDocument, kind: string) => {
    fn.kind = kind;
    return null;
  }, { kind: null as string | null });
  return fn;
}
