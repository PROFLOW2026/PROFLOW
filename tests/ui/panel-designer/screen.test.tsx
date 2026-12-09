import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PanelDesignerScreen } from '@/modules/panel-designer/ui/panel-designer-screen';

describe('panel designer screen', () => {
  it('keeps the apartment board consistent across front, single-line and quantities', () => {
    render(<PanelDesignerScreen />);
    expect(screen.getByTestId('device-dev-q1')).toBeTruthy();
    expect(screen.getByTestId('device-dev-q12')).toBeTruthy();

    fireEvent.change(screen.getByTestId('device-amps'), { target: { value: '25' } });

    fireEvent.click(screen.getByRole('button', { name: 'חד־קווי' }));
    expect(screen.getByTestId('sld-dev-main').textContent).toContain('25A');

    fireEvent.click(screen.getByRole('button', { name: 'כמויות' }));
    expect(screen.getByTestId('panel-boq').textContent).toContain('25');

    fireEvent.click(screen.getByRole('button', { name: 'מעגלים' }));
    expect(screen.getByTestId('panel-circuits').textContent).toContain('תאורה כללית');
    expect(screen.getByTestId('panel-circuits').textContent).toContain('מעגל כללי');
  });
});
