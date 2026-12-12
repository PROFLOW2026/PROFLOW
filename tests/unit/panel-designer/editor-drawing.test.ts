import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { activeBoard, addCircuit, placeCopies, placeDevice, setPowerFeed, setSupplySource, updateCircuit, updateDevice } from '@/modules/panel-designer/domain/document';
import { COLUMN_PITCH, columnsPerSheet, drawingContext, focusDrawing, pageToSvg, singleLinePages } from '@/modules/panel-designer/domain/drawing';
import { extractedSymbols } from '@/modules/panel-designer/domain/library';
import type { PanelDocument } from '@/modules/panel-designer/domain/types';

function fedBoard(circuits: number): PanelDocument {
  let document = setSupplySource(emptyPanelDocument({ name: 'לוח מלא', kind: 'apartment', rows: 4, modules: 24, fields: 1 }), 'רשת').document;
  const sourceId = document.sources[0]!.id;
  const main = placeDevice(document, { libraryItemId: 'main-3-40', poles: 3, widthModules: 3, amps: 40, curve: 'C', description: 'ראשי', tag: 'Q0' });
  document = main.document;
  const mainId = activeBoard(document).devices[0]!.id;
  document = setPowerFeed(document, mainId, sourceId, 'source').document;
  const rcd = placeDevice(document, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, description: 'פחת', tag: 'QF' });
  document = rcd.document;
  const rcdId = activeBoard(document).devices.find((device) => device.tag === 'QF')!.id;
  document = setPowerFeed(document, rcdId, mainId, 'device').document;
  for (let index = 0; index < circuits; index += 1) {
    const name = `מעגל ${index + 1}`;
    document = addCircuit(document, name, 'שקע').document;
    const circuitId = activeBoard(document).circuits.at(-1)!.id;
    document = updateCircuit(document, circuitId, { cable: '3G1.5' }).document;
    const before = new Set(activeBoard(document).devices.map((device) => device.id));
    const placed = placeCopies(document, {
      libraryItemId: 'mcb-1-c16',
      poles: 1,
      widthModules: 1,
      amps: 16,
      curve: 'C',
      description: name,
      circuitId,
    }, 1);
    document = placed.document;
    const deviceId = activeBoard(document).devices.find((device) => !before.has(device.id))!.id;
    document = updateDevice(document, deviceId, { circuitId }).document;
    document = setPowerFeed(document, deviceId, rcdId, 'device').document;
  }
  return document;
}

describe('editor drawing', () => {
  it('keeps the sheet frame on the printed page and drops it from the working drawing', () => {
    for (const count of [8, 12, 18, 24]) {
      const document = fedBoard(count);
      const printed = singleLinePages(document, drawingContext('חברה לדוגמה', '10.12.2026'));
      const printSvg = printed.map(pageToSvg).join('\n');
      expect(printSvg).toContain('חברה לדוגמה');
      expect(printSvg).toContain('תאריך');
      expect(printSvg).toContain('גיליון');
      const working = printed.map(focusDrawing);
      const workSvg = working.map(pageToSvg).join('\n');
      expect(workSvg).not.toContain('מספר תוכנית');
      expect(workSvg).not.toContain('תאריך');
      const perPage = columnsPerSheet(printed[0]!.width);
      if (count <= perPage) expect(workSvg).not.toContain('גיליון');
      else {
        expect(workSvg).toContain('המשך');
        const second = pageToSvg(printed[1]!);
        expect(second).toContain('המשך');
        expect(second).not.toContain('>Q0<');
        expect(second).not.toContain('>QF<');
      }
      expect(workSvg).toContain('מעגל 1');
      expect(workSvg).toContain(`מעגל ${count}`);
      expect(workSvg).toContain('3G1.5');
      expect(workSvg).toContain('<line');
      expect(working.every((page) => page.width < printed[0]!.width)).toBe(true);
    }
  });

  it('packs leftover circuits from the left on a continuation sheet', () => {
    for (const count of [15, 17, 19]) {
      const pages = singleLinePages(fedBoard(count), drawingContext('חברה לדוגמה', '10.12.2026'));
      expect(pages.length).toBe(2);
      const svg = pageToSvg(pages[1]!);
      const buses = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="[^"]+" stroke-width="2.4"/g)]
        .map((match) => ({ x1: Number(match[1]), y1: Number(match[2]), x2: Number(match[3]), y2: Number(match[4]) }))
        .filter((line) => line.y1 === line.y2);
      expect(buses.length).toBeGreaterThan(0);
      const bus = buses[0]!;
      const width = Math.abs(bus.x2 - bus.x1);
      const left = Math.min(bus.x1, bus.x2);
      const right = Math.max(bus.x1, bus.x2);
      const perPage = columnsPerSheet(pages[0]!.width);
      const leftover = count % perPage;
      expect(leftover).toBeGreaterThan(0);
      expect(width).toBeGreaterThan(40);
      expect(width).toBeLessThan(COLUMN_PITCH * Math.max(leftover - 1, 0) + 80);
      expect(left).toBeGreaterThan(28);
      expect(left).toBeLessThan(160);
      expect(right).toBeLessThan(left + COLUMN_PITCH * leftover + 40);
      const firstBuses = [...pageToSvg(pages[0]!).matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="[^"]+" stroke-width="2.4"/g)]
        .map((match) => ({ y1: Number(match[2]), y2: Number(match[4]) }))
        .filter((line) => line.y1 === line.y2);
      expect(firstBuses.length).toBeGreaterThan(0);
      expect(bus.y1).toBe(firstBuses[0]!.y1);
      expect(svg).toContain('המשך');
      expect(svg).not.toContain('>Q0<');
      expect(svg).not.toContain('>QF<');
    }
  });

  it('does not invent an RCBO symbol when the extracted library has none', () => {
    expect(extractedSymbols().some((symbol) => /rcbo/i.test(symbol.name))).toBe(false);
    expect(extractedSymbols().find((symbol) => symbol.name === 'mafsekMemuna')?.pathCount).toBe(1);
  });
});
