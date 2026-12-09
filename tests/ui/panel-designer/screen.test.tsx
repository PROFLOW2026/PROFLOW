import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { PanelDesignerScreen } from '@/modules/panel-designer/ui/panel-designer-screen';
import { PanelHome } from '@/modules/panel-designer/ui/panel-home';

describe('panel designer screen', () => {
  it('keeps the apartment board consistent across front, single-line and quantities', () => {
    render(<PanelDesignerScreen initial={apartmentBoardDocument()} />);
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
  });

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
    fireEvent.click(screen.getByRole('button', { name: 'לוח חדש' }));
    fireEvent.click(screen.getByRole('button', { name: 'יצירה' }));
    const document = created.mock.calls[0]?.[0];
    expect(document.boards[0].devices).toHaveLength(0);
    expect(document.boards[0].rails).toHaveLength(3);
    expect(document.boards[0].rails[0].modules).toBe(18);

    render(<PanelDesignerScreen initial={emptyPanelDocument({ name: 'ריק', kind: 'apartment', rows: 3, modules: 18, fields: 1 })} />);
    expect(screen.queryByTestId('device-dev-q1')).toBeNull();
    fireEvent.click(screen.getByTestId('catalog-main-3-40'));
    fireEvent.click(screen.getByRole('button', { name: 'הצב במקום פנוי' }));
    expect(screen.getByText('Q1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'חד־קווי' }));
    expect(screen.getByTestId('panel-sld')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'כמויות' }));
    expect(screen.getByTestId('panel-boq').textContent).toContain('מפסק ראשי');
  });
});
