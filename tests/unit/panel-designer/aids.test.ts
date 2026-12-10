import { describe, expect, it } from 'vitest';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { cableComparison, conduitFill, loadTotal, phaseBalance, spdAid, voltageDrop } from '@/modules/panel-designer/domain/calculators';
import { activeBoard, boqLines, placeDevice } from '@/modules/panel-designer/domain/document';
import { drawingGaps, symbolGeometry } from '@/modules/panel-designer/domain/drawing';
import { addDoorDevice, assemblyPage, customEnvelope, doorPage, envelopeById, moveDoorDevice, railFits, rectanglesOverlap } from '@/modules/panel-designer/domain/industrial';
import { updateActiveBoard } from '@/modules/panel-designer/domain/multi-board';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';
import { composeCatalogItem } from '@/modules/panel-designer/domain/catalog';
import { pricingHandoff, quoteLineDrafts } from '@/modules/panel-designer/domain/pricing';
import { applyControlTemplate, updateDraftNote } from '@/modules/panel-designer/domain/control-templates';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';

describe('panel aids stay unverified and off the board', () => {
  it('reports a voltage drop for a typed section and does not propose one', () => {
    const result = voltageDrop({
      system: 'single',
      currentA: 16,
      lengthM: 20,
      sectionMm2: 2.5,
      voltageV: 230,
      powerFactor: 1,
      reactanceOhmPerKm: 0,
      temperatureC: 70,
    });
    expect(result.verified).toBe(false);
    expect(result.value).toMatch(/וולט/);
    expect(result.assumptions.join('\n')).toContain('החתך הוקלד');
    expect(result.assumptions.join('\n')).toContain('לא בוצעה רכישה');
    expect(voltageDrop({ ...{ system: 'three' as const, currentA: 10, lengthM: 10, sectionMm2: 0, voltageV: 400, powerFactor: 1, reactanceOhmPerKm: 0, temperatureC: 20 } }).value).toBeNull();
  });

  it('keeps conduit fill, phase balance and surge protection as aids', () => {
    expect(conduitFill({ conduitAreaMm2: 100, conductorAreasMm2: [10, 10] }).value).toBe('20.0 אחוז מהשטח שהוקלד');
    expect(phaseBalance([10, 10, 10]).value).toBe('סטייה של 0.0 אחוז מהממוצע');
    expect(spdAid().value).toBe('לא נבחר מגן ברק');
    const compared = cableComparison({ system: 'single', currentA: 16, lengthM: 20, voltageV: 230, powerFactor: 1, reactanceOhmPerKm: 0, temperatureC: 70 });
    expect(compared.verified).toBe(false);
    expect(compared.rows).toHaveLength(8);
    expect(compared.assumptions.join('\n')).toContain('אין שורה נבחרת');
    expect(loadTotal([{ name: 'שקע', amps: 10, phase: 'a' }]).value).toContain('10.0');
  });

  it('draws an unverified RCBO candidate and checks an estimated cabinet', () => {
    const geom = symbolGeometry('candidate-rcbo');
    expect(geom?.claim).toBe('candidate');
    expect(geom?.paths.length).toBeGreaterThan(0);
    expect(geom?.terminals).toBeNull();
    const item = composeCatalogItem({ family: 'rcbo', poles: 1, amps: 16, curve: 'C', residualMa: 30, kiloAmps: 6 });
    const placed = placeDevice(emptyPanelDocument({ name: 'לוח', kind: 'apartment', rows: 2, modules: 12, fields: 1 }), {
      libraryItemId: item.id,
      poles: item.poles,
      widthModules: item.widthModules,
      amps: item.amps,
      curve: item.curve,
      residualMa: item.residualMa,
      kiloAmps: item.kiloAmps,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(drawingGaps(placed.document).join('\n')).toContain('סמל מועמד');
    const envelope = envelopeById('wall-600');
    expect(envelope?.estimated).toBe(true);
    expect(railFits(envelope!, 12, 40).fits).toBe(true);
    expect(railFits(envelope!, 36, 40).fits).toBe(false);
    expect(rectanglesOverlap({ x: 0, y: 0, w: 18, h: 80 }, { x: 10, y: 0, w: 18, h: 80 })).toBe(true);
    expect(rectanglesOverlap({ x: 0, y: 0, w: 18, h: 80 }, { x: 18, y: 0, w: 18, h: 80 })).toBe(false);
    expect(assemblyPage(placed.document)).toBeNull();
    const withEnvelope = updateActiveBoard(placed.document, { envelope });
    const sheet = assemblyPage(withEnvelope);
    expect(sheet?.marks.some((mark) => mark.t === 'text' && mark.text.includes('שרטוט הרכבה'))).toBe(true);
    expect(sheet?.marks.some((mark) => mark.t === 'text' && mark.text.includes('מידות משוערות'))).toBe(false);
    const custom = customEnvelope({ widthMm: 1000, heightMm: 2200, depthMm: 600, ductMm: 60, plateInsetMm: 25 });
    expect(custom?.estimated).toBe(true);
    const withDoor = updateActiveBoard(placed.document, { envelope: moveDoorDevice(addDoorDevice(custom!, 'לחצן'), 'door-1', 80, 90) });
    expect(doorPage(withDoor)?.marks.some((mark) => mark.t === 'text' && mark.text.includes('לחצן'))).toBe(true);
    expect(doorPage(withDoor)?.marks.some((mark) => mark.t === 'text' && mark.text.includes('משוער'))).toBe(false);
    expect(emptyPanelDocument({ name: 'גבוה', kind: 'custom', rows: 20, modules: 12, fields: 2 }).boards[0]?.rails).toHaveLength(40);
    expect(renderPanelDxf(withEnvelope, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' })).toContain('שרטוט הרכבה');
  });

  it('copies priced rows without a total until every price is typed', () => {
    const lines = boqLines(apartmentBoardDocument());
    const empty = pricingHandoff(lines, {});
    expect(empty.writes).toBe('none');
    expect(empty.total).toBeNull();
    expect(empty.text).toContain('לא נוצר חיוב');
    const prices = Object.fromEntries(lines.map((line) => [line.key, 10]));
    const priced = pricingHandoff(lines, prices);
    expect(priced.total).toBe(lines.reduce((sum, line) => sum + line.quantity * 10, 0));
    expect(priced.verified).toBe(false);
    expect(priced.text).not.toContain('אומת מקצועית');
    const drafts = quoteLineDrafts(priced);
    expect(drafts.length).toBe(lines.length);
    expect(drafts[0]?.notes).toContain('אין חיוב');
    expect(quoteLineDrafts(empty)).toHaveLength(0);
    const placed = applyControlTemplate(emptyPanelDocument({ name: 'פיקוד', kind: 'lighting', rows: 2, modules: 12, fields: 1 }), 'shabbat-lighting');
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const link = activeBoard(placed.document).links.find((item) => item.draft);
    const noted = updateDraftNote(placed.document, link!.id, 'סימון שהוקלד, לא אומת');
    const saved = activeBoard(noted).links.find((item) => item.id === link!.id);
    expect(saved?.draft).toBe(true);
    expect(saved?.note).toContain('לא אומת');
  });
});
