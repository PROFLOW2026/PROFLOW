import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { PanelDesignerScreen } from '@/modules/panel-designer/ui/panel-designer-screen';
import { PanelHome } from '@/modules/panel-designer/ui/panel-home';

function renderUi(ui: ReactElement) {
  return render(<NextIntlClientProvider locale="he-IL" messages={{}}>{ui}</NextIntlClientProvider>);
}

function deviceButton(tag: string): HTMLButtonElement | undefined {
  return screen.getAllByRole('button').find((button) => button.getAttribute('data-testid')?.startsWith('device-') && button.textContent?.includes(tag)) as HTMLButtonElement | undefined;
}

describe('panel designer screen', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps the apartment board consistent across front, single-line and quantities', () => {
    renderUi(<PanelDesignerScreen initial={apartmentBoardDocument()} />);
    expect(screen.getByTestId('device-dev-q1')).toBeTruthy();
    expect(screen.getByTestId('device-dev-q12')).toBeTruthy();

    fireEvent.click(screen.getByTestId('device-dev-main'));
    fireEvent.change(screen.getByTestId('device-amps'), { target: { value: '25' } });

    fireEvent.click(screen.getByRole('button', { name: 'חד־קווי' }));
    expect(screen.getByTestId('sld-dev-main').textContent).toContain('25A');

    fireEvent.click(screen.getByRole('button', { name: 'כמויות' }));
    expect(screen.getByTestId('panel-boq').textContent).toContain('25');

    fireEvent.click(screen.getByRole('button', { name: 'מעגלים' }));
    expect(screen.getByTestId('panel-circuits').textContent).toContain('תאורה כללית');
    expect(screen.getByTestId('panel-circuits').textContent).toContain('מעגל כללי');
  }, 15_000);

  it('opens an empty cabinet and places a breaker without sample data', () => {
    const created = vi.fn();
    render(
      <PanelHome
        boards={[]}
        projects={[]}
        notice={null}
        onOpen={() => undefined}
        onCreate={created}
        onDuplicate={() => undefined}
        onRename={() => undefined}
      />,
    );
    expect(screen.getByTestId('panel-home')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'לוח ריק' }));
    fireEvent.click(screen.getByRole('button', { name: 'יצירה' }));
    const document = created.mock.calls[0]?.[0];
    expect(document.boards[0].devices).toHaveLength(0);
    expect(document.boards[0].rails).toHaveLength(3);
    expect(document.boards[0].rails[0].modules).toBe(18);

    renderUi(<PanelDesignerScreen initial={emptyPanelDocument({ name: 'ריק', kind: 'apartment', rows: 3, modules: 18, fields: 1 })} />);
    expect(screen.queryByTestId('device-dev-q1')).toBeNull();
    fireEvent.click(screen.getByTestId('catalog-main-3-40'));
    fireEvent.click(screen.getByRole('button', { name: 'הצב במקום פנוי' }));
    expect(deviceButton('Q1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'חד־קווי' }));
    expect(screen.getByTestId('panel-sld')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'כמויות' }));
    expect(screen.getByTestId('panel-boq').textContent).toContain('מפסק ראשי');
  }, 15_000);

  it('builds a board and connects a group from the screen', async () => {
    renderUi(<PanelDesignerScreen initial={emptyPanelDocument({ name: 'לוח חדש', kind: 'apartment', rows: 3, modules: 18, fields: 1 })} />);
    fireEvent.change(screen.getByLabelText('מקור הזנה'), { target: { value: 'רשת' } });
    fireEvent.blur(screen.getByLabelText('מקור הזנה'));
    fireEvent.click(screen.getByTestId('catalog-main-3-40'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    fireEvent.click(screen.getByTestId('catalog-rcd-4-40-30'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    fireEvent.change(screen.getByLabelText('כמות'), { target: { value: '4' } });
    fireEvent.click(screen.getByTestId('catalog-mcb-1-c10'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    fireEvent.click(screen.getByTestId('catalog-mcb-1-c16'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    expect(screen.getByTestId('work-status').textContent).toContain('בלי הזנה');
    fireEvent.click(screen.getByTestId('approve-feed'));
    expect(screen.getByTestId('work-status').textContent).toContain('מחוברים');
    fireEvent.click(screen.getByRole('button', { name: 'חד־קווי' }));
    expect(screen.getByTestId('panel-sld').innerHTML).toContain('<line');
    expect(screen.getByTestId('panel-sld').textContent).not.toContain('אביזרים ללא הזנה');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('documents-menu'));
    expect(screen.getByRole('menuitem', { name: 'חזית הלוח' })).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: 'חזית הלוח' }));
    expect(screen.getByTestId('export-dialog')).toBeTruthy();
    expect(screen.getByTestId('data-status').textContent).toContain('נתונים');
    expect(screen.getByTestId('verify-status').textContent).toContain('אימות מקצועי');
    expect(screen.getByTestId('work-status').textContent).not.toContain('שלמים');
  }, 15_000);

  it('shows every module and the combined drawing', () => {
    renderUi(<PanelDesignerScreen initial={emptyPanelDocument({ name: 'ריק', kind: 'apartment', rows: 3, modules: 18, fields: 1 })} />);
    const rails = screen.getAllByTestId('panel-rail');
    expect(rails).toHaveLength(3);
    for (const rail of rails) expect(rail.getAttribute('data-modules')).toBe('18');
    fireEvent.click(screen.getByRole('button', { name: 'משולב' }));
    expect(screen.getByTestId('split-view')).toBeTruthy();
    expect(screen.getByTestId('panel-front')).toBeTruthy();
    expect(screen.getByTestId('panel-sld')).toBeTruthy();
    expect(screen.getByTestId('catalog-draft').getAttribute('draggable')).toBe('true');
    expect(screen.getByTestId('catalog-draft').textContent).toContain('גנרי');
    expect(screen.getByTestId('panel-front').getAttribute('data-fit')).toBe('natural');
    expect(screen.getByRole('button', { name: 'התאמת החזית לרוחב' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'התאמת החזית לחלון' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'התאמת החד־קווי לחלון' })).toBeTruthy();
  });

  it('draws a full apartment board beside the front without the sheet title', async () => {
    const user = userEvent.setup();
    renderUi(<PanelDesignerScreen initial={apartmentBoardDocument()} initialView="split" />);
    expect(screen.getByTestId('split-view')).toBeTruthy();
    expect(screen.getAllByTestId('panel-rail')).toHaveLength(2);
    const sld = screen.getByTestId('panel-sld');
    expect(sld.textContent).toContain('תאורה כללית');
    expect(sld.textContent).toContain('מעגל כללי');
    expect(sld.innerHTML).not.toContain('מספר תוכנית');
    expect(sld.querySelector('svg')?.innerHTML ?? '').not.toContain('תאריך');
    expect(sld.textContent).toContain('גיליון 1 מתוך 2');
    expect(sld.innerHTML).toContain('המשך');
    expect(sld.getAttribute('data-zoom')).toBe('1');
    expect(screen.getByTestId('panel-front').getAttribute('data-zoom')).toBe('1');
    await user.click(screen.getByTestId('documents-menu'));
    await user.click(screen.getByRole('menuitem', { name: 'תצוגה מקדימה' }));
    expect(screen.getByTestId('panel-preview').innerHTML).toContain('הארגון');
    expect(screen.getByTestId('panel-preview').innerHTML).toContain('תאריך');
  });

  it('changes the board direction without moving devices already placed', () => {
    renderUi(<PanelDesignerScreen initial={emptyPanelDocument({ name: 'כיוון', kind: 'apartment', rows: 1, modules: 12, fields: 1 })} />);
    fireEvent.click(screen.getByTestId('catalog-mcb-1-c16'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    const first = deviceButton('Q1');
    expect(first).toBeTruthy();
    const rightBefore = first?.style.right;
    fireEvent.click(screen.getByText('ניהול לוחות'));
    const direction = screen.getByLabelText('כיוון סידור האביזרים');
    expect((direction as HTMLSelectElement).value).toBe('rtl');
    fireEvent.change(direction, { target: { value: 'ltr' } });
    expect((screen.getByLabelText('כיוון סידור האביזרים') as HTMLSelectElement).value).toBe('ltr');
    expect(deviceButton('Q1')?.style.right).toBe(rightBefore);
    fireEvent.click(screen.getByTestId('catalog-mcb-1-c16'));
    fireEvent.click(screen.getByTestId('catalog-add'));
    const added = Number.parseFloat(deviceButton('Q2')?.style.right ?? '0');
    expect(added).toBeGreaterThan(Number.parseFloat(rightBefore ?? '0'));
  });

  it('saves, duplicates, and restores a rating with undo', async () => {
    const onSave = vi.fn().mockResolvedValue('הלוח נשמר');
    renderUi(<PanelDesignerScreen initial={apartmentBoardDocument()} onSave={onSave} />);
    fireEvent.click(screen.getByTestId('device-dev-q12'));
    fireEvent.change(screen.getByTestId('device-amps'), { target: { value: '25' } });
    expect((screen.getByTestId('device-amps') as HTMLInputElement).value).toBe('25');
    fireEvent.click(screen.getByRole('button', { name: 'בטל' }));
    expect((screen.getByTestId('device-amps') as HTMLInputElement).value).toBe('10');
    fireEvent.click(screen.getByRole('button', { name: 'חזור' }));
    expect((screen.getByTestId('device-amps') as HTMLInputElement).value).toBe('25');
    fireEvent.click(screen.getByRole('button', { name: /^שכפול$/ }));
    expect(screen.getAllByRole('button').filter((button) => button.getAttribute('data-testid')?.startsWith('device-')).length).toBeGreaterThan(14);
    fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
    expect(onSave).toHaveBeenCalled();
    expect(screen.getByLabelText('קטלוג')).toBeTruthy();
    expect(screen.getByLabelText('מאפיינים')).toBeTruthy();
  }, 15000);
});
