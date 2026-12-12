import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { activeBoard, moveDevice, placeDevice, structuralIssues, toggleBusbar } from '@/modules/panel-designer/domain/document';
import { platePage } from '@/modules/panel-designer/domain/industrial';
import {
  addDuct,
  addPlateDevice,
  axisBox,
  geometryReport,
  movePlateDevice,
  rotatePlateDevice,
  setBusbarBox,
  setDeviceHost,
  setSnap,
} from '@/modules/panel-designer/domain/layout';
import { HANDOFF_MESSAGES, planPanelHandoff, quoteLineDrafts, pricingHandoff } from '@/modules/panel-designer/domain/pricing';
import {
  addSchematicSymbol,
  associateSymbol,
  connectSymbols,
  createBlankSheet,
  deleteWire,
  duplicateSheet,
  setSymbolTerminal,
} from '@/modules/panel-designer/domain/schematic';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';

describe('industrial placement stays estimated and off the DIN slot', () => {
  it('mixes a plate device with a rail device and reports overlap without a standard claim', () => {
    const blank = emptyPanelDocument({ name: 'תעשייתי', kind: 'custom', rows: 3, modules: 12, fields: 1 });
    const plate = addPlateDevice(blank, {
      libraryItemId: 'plate-generic',
      poles: 1,
      widthModules: 4,
      label: 'מפסק יצוק',
      xMm: 40,
      yMm: 40,
      wMm: 140,
      hMm: 220,
      dMm: 90,
    });
    expect(plate.ok).toBe(true);
    if (!plate.ok) return;
    expect(structuralIssues(plate.document)).toHaveLength(0);
    const railId = activeBoard(plate.document).rails[0]?.id;
    expect(railId).toBeTruthy();
    if (!railId) return;
    const din = placeDevice(plate.document, { libraryItemId: 'mcb-1', poles: 1, widthModules: 1, moduleIndex: 0, railId });
    expect(din.ok).toBe(true);
    if (!din.ok) return;
    expect(activeBoard(din.document).devices).toHaveLength(2);
    const rotated = rotatePlateDevice(din.document, activeBoard(din.document).devices[0]!.id);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    const box = axisBox(activeBoard(rotated.document).devices[0]!.layout!);
    expect(box.w).toBe(220);
    expect(box.h).toBe(140);
    const covered = addPlateDevice(rotated.document, {
      libraryItemId: 'plate-generic',
      poles: 1,
      widthModules: 1,
      label: 'שני',
      xMm: 40,
      yMm: 40,
      wMm: 80,
      hMm: 80,
      dMm: 40,
    });
    expect(covered.ok).toBe(true);
    if (!covered.ok) return;
    const report = geometryReport(activeBoard(covered.document));
    expect(report.standardsCheck).toBe(false);
    expect(report.summary).toContain('אינה התאמה לתקן');
    expect(report.overlaps.length).toBeGreaterThan(0);
    const snapped = movePlateDevice(setSnap(covered.document, 10).document, activeBoard(covered.document).devices[0]!.id, 43, 47);
    expect(snapped.ok).toBe(true);
    if (!snapped.ok) return;
    expect(activeBoard(snapped.document).devices[0]!.layout?.xMm).toBe(40);
    const withBar = toggleBusbar(snapped.document, 'פס צבירה');
    expect(withBar.ok).toBe(true);
    if (!withBar.ok) return;
    const barId = activeBoard(withBar.document).busbars[0]!.id;
    const boxed = setBusbarBox(withBar.document, barId, { xMm: 20, yMm: 400, wMm: 500, hMm: 40, depthMm: 10 });
    expect(boxed.ok).toBe(true);
    if (!boxed.ok) return;
    const ducted = addDuct(boxed.document, { xMm: 10, yMm: 10, wMm: 40, hMm: 300 });
    const plateId = activeBoard(ducted.document).devices[0]!.id;
    const seated = moveDevice(ducted.document, plateId, railId, 0);
    expect(seated.ok).toBe(true);
    if (!seated.ok) return;
    const back = setDeviceHost(seated.document, plateId, 'din');
    expect(back.ok).toBe(false);
    if (back.ok) return;
    expect(back.message).toContain('חופפים');
    expect(platePage(ducted.document)?.marks.some((mark) => mark.t === 'text' && mark.text.includes('פלטת הרכבה'))).toBe(true);
    expect(renderPanelDxf(ducted.document, 'set', { companyName: 'חברה', date: '10.12.2026' })).toContain('פלטת הרכבה');
  });
});

describe('control sheets stay drafts', () => {
  it('draws, connects, labels, duplicates and associates without a power feed', () => {
    const blank = emptyPanelDocument({ name: 'פיקוד', kind: 'lighting', rows: 2, modules: 12, fields: 1 });
    const opened = createBlankSheet(blank, 'דף חדש');
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const sheetId = activeBoard(opened.document).sheets?.[0]?.id ?? '';
    const coil = addSchematicSymbol(opened.document, sheetId, 'coil', 40, 40);
    const contact = addSchematicSymbol(coil.document, sheetId, 'aux', 180, 40);
    expect(contact.ok).toBe(true);
    if (!coil.ok || !contact.ok) return;
    const symbols = activeBoard(contact.document).schematic?.symbols ?? [];
    const linked = connectSymbols(contact.document, symbols[0]!.id, symbols[1]!.id);
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    const noted = setSymbolTerminal(linked.document, symbols[0]!.id, 'סימון שהוקלד');
    const placed = placeDevice(noted.document, { libraryItemId: 'contactor-3', poles: 3, widthModules: 3 });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const before = activeBoard(placed.document).links.length;
    const joined = associateSymbol(placed.document, symbols[0]!.id, activeBoard(placed.document).devices[0]!.id);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(activeBoard(joined.document).links).toHaveLength(before);
    expect(activeBoard(joined.document).schematic?.symbols[0]?.draft).toBe(true);
    const copy = duplicateSheet(joined.document, sheetId);
    expect(copy.ok).toBe(true);
    if (!copy.ok) return;
    expect(activeBoard(copy.document).sheets).toHaveLength(2);
    const wireId = activeBoard(joined.document).schematic?.wires[0]?.id ?? '';
    const removed = deleteWire(joined.document, wireId);
    expect(activeBoard(removed.document).schematic?.wires).toHaveLength(0);
    expect(renderPanelDxf(joined.document, 'set', { companyName: 'חברה', date: '10.12.2026' })).toContain('אינה תוכנית מאושרת');
  });
});

describe('quote handoff planning never writes by itself', () => {
  const line = {
    description: 'מא״ז',
    quantity: '1',
    unit: 'יח',
    unitPriceAmount: '10',
    notes: 'אין חיוב',
  };

  it('rejects an empty transfer, a repeated click, and a bad quote id', () => {
    expect(planPanelHandoff({ mode: 'new', title: 'לוח', lines: [] }).ok).toBe(false);
    const first = planPanelHandoff({ mode: 'new', title: 'לוח', lines: [line], projectId: 'not-a-project' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.taxMode).toBe('none');
    expect(first.writes).toBe('draft-quote');
    expect(first.projectId).toBeUndefined();
    expect(first.notes).toContain('אין חיוב');
    const again = planPanelHandoff({ mode: 'new', title: 'לוח', lines: [line], previousFingerprint: first.fingerprint });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.message).toBe(HANDOFF_MESSAGES.duplicate);
    const append = planPanelHandoff({ mode: 'append', title: 'לוח', lines: [line], quoteId: 'nope' });
    expect(append.ok).toBe(false);
    const quoteId = '11111111-1111-4111-8111-111111111111';
    const existing = planPanelHandoff({ mode: 'append', title: 'לוח', lines: [line], quoteId });
    expect(existing.ok && existing.quoteId).toBe(quoteId);
    const rfq = planPanelHandoff({ mode: 'rfq', title: 'לוח', lines: [line], projectId: quoteId });
    expect(rfq.ok).toBe(true);
    if (!rfq.ok) return;
    expect(rfq.writes).toBe('draft-rfq');
    expect(rfq.projectId).toBe(quoteId);
    expect(JSON.stringify(rfq)).not.toContain('purchaseOrder');
    const priced = pricingHandoff([{ key: 'a', libraryItemId: 'x', label: 'מא״ז', quantity: 1, amps: null, poles: 1, curve: null, residualMa: null, kiloAmps: null, tags: [], widthSource: 'estimated', verified: false }], { a: 10 });
    expect(quoteLineDrafts(priced)).toHaveLength(1);
  });
});
