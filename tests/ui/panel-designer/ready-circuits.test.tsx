import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { familyOf } from '@/modules/panel-designer/domain/catalog';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { activeBoard, addCircuit, placeDevice, updateCircuit } from '@/modules/panel-designer/domain/document';
import type { PanelDocument } from '@/modules/panel-designer/domain/types';
import { ReadyCircuits } from '@/modules/panel-designer/ui/panel-ready-circuits';

function mount(document: PanelDocument) {
  const onApply = vi.fn();
  render(
    <ReadyCircuits
      document={document}
      personalTemplates={[]}
      selectedIds={[]}
      onApply={onApply}
      onPersonal={() => undefined}
    />,
  );
  return onApply;
}

function pick(title: string) {
  fireEvent.click(screen.getAllByRole('button', { name: new RegExp(title) })[0]!);
}

function add() {
  fireEvent.click(screen.getByRole('button', { name: 'הוספה ללוח' }));
}

function last(onApply: ReturnType<typeof vi.fn>) {
  const result = onApply.mock.calls.at(-1)?.[0] as { ok: boolean; document: PanelDocument; message?: string };
  return result;
}

describe('ready circuit add from the panel', () => {
  it('adds a single-phase circuit, devices, and a visible confirmation', () => {
    const onApply = mount(emptyPanelDocument({ name: 'ידני', kind: 'apartment', rows: 4, modules: 24, fields: 1 }));
    pick('מעגל חד־פאזי');
    add();
    const result = last(onApply);
    expect(result.ok).toBe(true);
    const board = activeBoard(result.document);
    expect(board.circuits.some((circuit) => circuit.name.includes('חד־פאזי'))).toBe(true);
    expect(board.devices.some((device) => familyOf(device) === 'mcb')).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('נוספו');
  });

  it('adds a three-phase circuit', () => {
    const onApply = mount(emptyPanelDocument({ name: 'ידני', kind: 'apartment', rows: 4, modules: 24, fields: 1 }));
    pick('מעגל תלת־פאזי');
    add();
    const board = activeBoard(last(onApply).document);
    expect(board.devices.some((device) => familyOf(device) === 'mcb' && device.poles === 3)).toBe(true);
  });

  it('adds a Shabbat timer with a contactor', () => {
    const onApply = mount(emptyPanelDocument({ name: 'ידני', kind: 'apartment', rows: 4, modules: 24, fields: 1 }));
    pick('שעון שבת עם מגען');
    add();
    const board = activeBoard(last(onApply).document);
    expect(board.devices.some((device) => familyOf(device) === 'timer')).toBe(true);
    expect(board.devices.some((device) => familyOf(device) === 'contactor')).toBe(true);
  });

  it('adds a group of circuits under one RCD', () => {
    const onApply = mount(emptyPanelDocument({ name: 'ידני', kind: 'public', rows: 4, modules: 36, fields: 1 }));
    pick('קבוצת מעגלים תחת מפסק מגן');
    add();
    const board = activeBoard(last(onApply).document);
    expect(board.devices.some((device) => familyOf(device) === 'rcd')).toBe(true);
    expect(board.circuits.length).toBeGreaterThan(1);
  });

  it('adds several copies', () => {
    const onApply = mount(emptyPanelDocument({ name: 'ידני', kind: 'apartment', rows: 4, modules: 24, fields: 1 }));
    pick('מעגל חד־פאזי');
    fireEvent.change(screen.getByLabelText('כמות עותקים'), { target: { value: '3' } });
    add();
    expect(activeBoard(last(onApply).document).circuits).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toContain('3');
  });

  it('reuses an existing control breaker and explains a missing choice', () => {
    let document = emptyPanelDocument({ name: 'ידני', kind: 'apartment', rows: 4, modules: 24, fields: 1 });
    document = placeDevice(document, { libraryItemId: 'mcb-1-c6', poles: 1, widthModules: 1, amps: 6, curve: 'C', description: 'מא״ז פיקוד', tag: 'QC' }).document;
    const onApply = mount(document);
    pick('שעון שבת עם מגען');
    fireEvent.click(screen.getByText('פיקוד'));
    fireEvent.change(screen.getByLabelText('הזנת פיקוד'), { target: { value: 'existing' } });
    add();
    expect(last(onApply).ok).toBe(false);
    expect(screen.getByRole('status').textContent).toContain('בחרו מא״ז פיקוד קיים');
    fireEvent.change(screen.getByLabelText('מא״ז פיקוד קיים'), { target: { value: activeBoard(document).devices[0]!.id } });
    add();
    const board = activeBoard(last(onApply).document);
    expect(board.circuits.length).toBeGreaterThan(0);
    expect(board.devices.filter((device) => device.tag === 'QC')).toHaveLength(1);
  });

  it('adds onto a board that already has a numbered schedule circuit', () => {
    let document = emptyPanelDocument({ name: 'מרשימה', kind: 'public', rows: 4, modules: 24, fields: 2 });
    document = addCircuit(document, 'תאורה קיימת', 'תאורה').document;
    const circuitId = activeBoard(document).circuits[0]!.id;
    document = updateCircuit(document, circuitId, { circuitNumber: '12', cable: '3G1.5' }).document;
    const onApply = mount(document);
    pick('מעגל חד־פאזי');
    add();
    const board = activeBoard(last(onApply).document);
    expect(board.circuits.some((circuit) => circuit.circuitNumber === '12')).toBe(true);
    expect(board.circuits.length).toBeGreaterThan(1);
    expect(board.devices.length).toBeGreaterThan(0);
  });

  it('says when the rail has no room and does not add a partial circuit', () => {
    const onApply = mount(emptyPanelDocument({ name: 'מלא', kind: 'apartment', rows: 1, modules: 1, fields: 1 }));
    pick('מעגל חד־פאזי');
    fireEvent.change(screen.getByLabelText('כמות עותקים'), { target: { value: '5' } });
    add();
    expect(last(onApply).ok).toBe(false);
    expect(activeBoard(last(onApply).document).circuits).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('אין מספיק מקום');
  });
});
