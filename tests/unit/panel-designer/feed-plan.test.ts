import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { composeCatalogItem, genericPlateBody } from '@/modules/panel-designer/domain/catalog';
import { activeBoard, addPowerLink, addSource, placeDevice, setActiveScenario, structuralIssues, toggleBusbar } from '@/modules/panel-designer/domain/document';
import { linkCoupler, linkTransfer, linkUps } from '@/modules/panel-designer/domain/feed-plan';
import { addPlateDevice } from '@/modules/panel-designer/domain/layout';
import { applyFieldSizeLines } from '@/modules/panel-designer/domain/physical';
import { architecturePages, chooseFrontPages, sectionPages } from '@/modules/panel-designer/domain/physical-draw';
import { circuitPages, omitEmptySheets, type DrawMark } from '@/modules/panel-designer/domain/drawing';
import { sourceReach } from '@/modules/panel-designer/domain/scenarios';

function must<T extends { ok: boolean; document: ReturnType<typeof emptyPanelDocument>; message?: string }>(result: T): T['document'] {
  if (!result.ok) throw new Error(result.message ?? 'failed');
  return result.document;
}

function scenarioId(board: { scenarios?: readonly { id: string; name: string }[] | null }, name: string): string {
  const found = board.scenarios?.find((item) => item.name === name);
  if (!found) throw new Error(name);
  return found.id;
}

function bottom(mark: DrawMark): number {
  if (mark.t === 'rect' || mark.t === 'gap' || mark.t === 'symbol') return mark.y + mark.h;
  if (mark.t === 'line') return Math.max(mark.y1, mark.y2);
  if (mark.t === 'circle') return mark.cy + mark.r;
  if (mark.t === 'text') return mark.y + mark.size;
  return 0;
}

describe('feed architectures', () => {
  it('feeds the essential bus through the transfer and the other bus from the grid only', () => {
    let document = emptyPanelDocument({ name: 'החלפה', kind: 'public', rows: 2, modules: 18, fields: 1, sourceName: 'רשת' });
    document = must(addSource(document, { name: 'גנרטור', kind: 'generator' }));
    document = must(applyFieldSizeLines(document, 'כניסה, 800, 2000, 600\nחיוני, 800, 2000, 600\nלא חיוני, 800, 2000, 600'));
    document = must(toggleBusbar(document, 'פס חיוני'));
    document = must(toggleBusbar(document, 'פס לא חיוני'));
    const grid = document.sources.find((source) => source.kind === 'grid')!;
    const generator = document.sources.find((source) => source.kind === 'generator')!;
    const breaker = composeCatalogItem({ family: 'mccb', poles: 3, amps: 160 });
    const ats = composeCatalogItem({ family: 'ats', poles: 4, amps: 160 });
    const body = genericPlateBody('ats')!;
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 160, description: 'כניסת רשת' }));
    const gridBreaker = activeBoard(document).devices.at(-1)!;
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 160, description: 'כניסת גנרטור' }));
    const generatorBreaker = activeBoard(document).devices.at(-1)!;
    document = must(addPlateDevice(document, { libraryItemId: ats.id, poles: 4, widthModules: ats.widthModules, label: 'החלפת מקורות', xMm: 80, yMm: 200, wMm: body.wMm, hMm: body.hMm, dMm: body.dMm, amps: 160 }));
    const transfer = activeBoard(document).devices.at(-1)!;
    const essential = activeBoard(document).busbars.find((bar) => bar.name === 'פס חיוני')!;
    const plain = activeBoard(document).busbars.find((bar) => bar.name === 'פס לא חיוני')!;
    document = must(linkTransfer(document, {
      gridSourceId: grid.id,
      generatorSourceId: generator.id,
      gridBreakerId: gridBreaker.id,
      generatorBreakerId: generatorBreaker.id,
      transferId: transfer.id,
      outputBusId: essential.id,
      gridOnlyBusId: plain.id,
    }));
    expect(structuralIssues(document).some((issue) => issue.code === 'source-tie')).toBe(false);
    expect(essential.fedFromId == null || activeBoard(document).busbars.find((bar) => bar.id === essential.id)?.fedFromId === transfer.id).toBe(true);
    const board = activeBoard(document);
    const onGrid = sourceReach(board, grid.id, scenarioId(board, 'רשת'));
    const onGenerator = sourceReach(board, generator.id, scenarioId(board, 'גנרטור'));
    expect(onGrid.has(essential.id)).toBe(true);
    expect(onGrid.has(plain.id)).toBe(true);
    expect(onGenerator.has(essential.id)).toBe(true);
    expect(onGenerator.has(plain.id)).toBe(false);
    expect(onGrid.has(generator.id)).toBe(false);
    const mirrored = board.busbars.find((bar) => bar.id === essential.id)!;
    const always = board.links.find((link) => link.toBusbarId === essential.id && !link.scenarioIds);
    expect(mirrored.fedFromId).toBe(always?.fromId ?? null);
    const pages = architecturePages(document);
    const text = pages.flatMap((item) => item.marks.filter((mark) => mark.t === 'text').map((mark) => mark.text)).join('\n');
    expect(pages.length).toBe(2);
    expect(pages[0]?.marks.some((mark) => mark.t === 'line')).toBe(true);
    expect(text).toContain('החלפת מקורות');
    expect(text).toContain('פס חיוני');
    expect(text).toContain('תרחיש רשת');
    expect(text).toContain('תרחיש גנרטור');
    for (const page of pages) {
      for (const name of ['פס חיוני', 'פס לא חיוני']) {
        const label = page.marks.find((mark) => mark.t === 'text' && mark.text === name);
        expect(label && label.t === 'text').toBeTruthy();
        if (!label || label.t !== 'text') continue;
        const bus = page.marks.find((mark) => mark.t === 'line' && mark.y1 === mark.y2 && Math.abs(mark.y1 - label.y) < 16 && Math.abs(mark.x2 - mark.x1) > 200);
        expect(bus && bus.t === 'line').toBeTruthy();
        if (!bus || bus.t !== 'line') continue;
        const dots = page.marks.filter((mark) => mark.t === 'circle' && Math.abs(mark.cy - bus.y1) < 2.5 && mark.cx >= Math.min(bus.x1, bus.x2) - 1 && mark.cx <= Math.max(bus.x1, bus.x2) + 1);
        expect(dots.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps the UPS output and the bypass on different scenarios', () => {
    let document = emptyPanelDocument({ name: 'אל־פסק', kind: 'public', rows: 2, modules: 18, fields: 1, sourceName: 'רשת' });
    document = must(applyFieldSizeLines(document, 'כניסה, 800, 2000, 600'));
    document = must(toggleBusbar(document, 'פס אל־פסק'));
    const source = document.sources[0]!;
    const breaker = composeCatalogItem({ family: 'mccb', poles: 3, amps: 63 });
    const ups = composeCatalogItem({ family: 'ups', poles: 3, amps: 40 });
    const bypass = composeCatalogItem({ family: 'bypass', poles: 3, amps: 63 });
    const body = genericPlateBody('ups')!;
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 63, description: 'כניסה' }));
    const incomer = activeBoard(document).devices.at(-1)!;
    document = must(addPlateDevice(document, { libraryItemId: ups.id, poles: 3, widthModules: ups.widthModules, label: 'אל־פסק', xMm: 40, yMm: 200, wMm: body.wMm, hMm: body.hMm, dMm: body.dMm }));
    const upsDevice = activeBoard(document).devices.at(-1)!;
    const bypassBody = genericPlateBody('bypass')!;
    document = must(addPlateDevice(document, { libraryItemId: bypass.id, poles: 3, widthModules: bypass.widthModules, label: 'מעקף', xMm: 40, yMm: 900, wMm: bypassBody.wMm, hMm: bypassBody.hMm, dMm: bypassBody.dMm }));
    const bypassDevice = activeBoard(document).devices.at(-1)!;
    const bus = activeBoard(document).busbars.find((bar) => bar.name === 'פס אל־פסק')!;
    document = must(linkUps(document, { sourceId: source.id, incomerId: incomer.id, upsId: upsDevice.id, busId: bus.id, bypassId: bypassDevice.id }));
    const board = activeBoard(document);
    expect(board.busbars.find((bar) => bar.id === bus.id)?.fedFromId ?? null).toBeNull();
    const upsScenario = scenarioId(board, 'אל־פסק');
    const bypassScenario = scenarioId(board, 'מעקף');
    expect(sourceReach(board, source.id, upsScenario).has(bus.id)).toBe(true);
    expect(sourceReach(board, source.id, bypassScenario).has(bus.id)).toBe(true);
    expect(sourceReach(board, source.id, upsScenario).has(bypassDevice.id)).toBe(true);
    const bypassEdge = board.links.find((link) => link.fromId === bypassDevice.id && link.toBusbarId === bus.id);
    expect(bypassEdge?.scenarioIds).toEqual([bypassScenario]);
    expect(structuralIssues(document).some((issue) => issue.code === 'source-tie')).toBe(false);
  });

  it('lets one source feed both buses through the coupler and rejects an undeclared tie', () => {
    let document = emptyPanelDocument({ name: 'מקשר', kind: 'industrial', rows: 2, modules: 18, fields: 1, sourceName: 'שנאי א' });
    document = must(addSource(document, { name: 'שנאי ב', kind: 'transformer' }));
    document = must(toggleBusbar(document, 'פס א'));
    document = must(toggleBusbar(document, 'פס ב'));
    const sourceA = document.sources[0]!;
    const sourceB = document.sources[1]!;
    const breaker = composeCatalogItem({ family: 'acb', poles: 3, amps: 800 });
    const couplerItem = composeCatalogItem({ family: 'coupler', poles: 3, amps: 400 });
    const body = genericPlateBody('coupler')!;
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 800, description: 'כניסה א' }));
    const breakerA = activeBoard(document).devices.at(-1)!;
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 800, description: 'כניסה ב' }));
    const breakerB = activeBoard(document).devices.at(-1)!;
    document = must(addPlateDevice(document, { libraryItemId: couplerItem.id, poles: 3, widthModules: couplerItem.widthModules, label: 'מקשר', xMm: 20, yMm: 20, wMm: body.wMm, hMm: body.hMm, dMm: body.dMm }));
    const coupler = activeBoard(document).devices.at(-1)!;
    const busA = activeBoard(document).busbars.find((bar) => bar.name === 'פס א')!;
    const busB = activeBoard(document).busbars.find((bar) => bar.name === 'פס ב')!;
    document = must(linkCoupler(document, {
      sourceAId: sourceA.id,
      breakerAId: breakerA.id,
      busAId: busA.id,
      sourceBId: sourceB.id,
      breakerBId: breakerB.id,
      busBId: busB.id,
      couplerId: coupler.id,
    }));
    const board = activeBoard(document);
    const fromA = scenarioId(board, 'מקור א');
    const fromB = scenarioId(board, 'מקור ב');
    const both = scenarioId(board, 'שני מקורות');
    const aFeeds = sourceReach(board, sourceA.id, fromA);
    expect(aFeeds.has(busA.id)).toBe(true);
    expect(aFeeds.has(busB.id)).toBe(true);
    expect(sourceReach(board, sourceB.id, fromA).has(busB.id)).toBe(false);
    const bFeeds = sourceReach(board, sourceB.id, fromB);
    expect(bFeeds.has(busA.id)).toBe(true);
    expect(bFeeds.has(busB.id)).toBe(true);
    expect(sourceReach(board, sourceA.id, fromB).has(busA.id)).toBe(false);
    expect(sourceReach(board, sourceA.id, both).has(busA.id)).toBe(true);
    expect(sourceReach(board, sourceA.id, both).has(busB.id)).toBe(false);
    expect(sourceReach(board, sourceB.id, both).has(busA.id)).toBe(false);
    const tied = addPowerLink(document, { fromId: sourceA.id, fromKind: 'source', toId: busA.id, targetKind: 'busbar' });
    const tiedAgain = tied.ok ? addPowerLink(tied.document, { fromId: sourceB.id, fromKind: 'source', toId: busA.id, targetKind: 'busbar' }) : tied;
    expect(tiedAgain.ok).toBe(false);
    if (!tiedAgain.ok) expect(tiedAgain.message).toContain('נפגשים');
  });

  it('draws defined equipment inside the sheet and drops an empty circuit sheet', () => {
    let document = emptyPanelDocument({ name: 'חזית', kind: 'industrial', rows: 2, modules: 12, fields: 1 });
    document = must(applyFieldSizeLines(document, 'כוח, 800, 2000, 600'));
    const acb = composeCatalogItem({ family: 'acb', poles: 3, amps: 800 });
    const body = genericPlateBody('acb')!;
    document = must(addPlateDevice(document, { libraryItemId: acb.id, poles: 3, widthModules: acb.widthModules, label: 'מפסק אוויר', xMm: 40, yMm: 80, wMm: body.wMm, hMm: body.hMm, dMm: body.dMm, amps: 800 }));
    document = must(placeDevice(document, { libraryItemId: 'mcb-1-c16', poles: 1, widthModules: 1, amps: 16, curve: 'C', description: 'מאור' }));
    const front = chooseFrontPages(document, { companyName: '', date: '' });
    const texts = front.flatMap((item) => item.marks.filter((mark) => mark.t === 'text').map((mark) => mark.text));
    expect(texts.join('\n')).toContain(activeBoard(document).devices.find((device) => device.rating.description === 'מפסק אוויר')?.tag ?? 'Q');
    expect(front.some((page) => page.marks.some((mark) => mark.t === 'circle'))).toBe(true);
    for (const sheet of [...front, ...sectionPages(document)]) {
      for (const mark of sheet.marks) {
        if (mark.chrome) continue;
        expect(bottom(mark)).toBeLessThanOrEqual(sheet.height - 108);
      }
    }
    expect(omitEmptySheets(circuitPages(document, { companyName: '', date: '' }))).toHaveLength(0);
    const spare = must(applyFieldSizeLines(emptyPanelDocument({ name: 'רזרבי', kind: 'industrial', rows: 1, modules: 12, fields: 1 }), 'רזרבי, 600, 1800, 400'));
    const sparePages = omitEmptySheets(chooseFrontPages(spare, { companyName: '', date: '' }));
    expect(sparePages.length).toBeGreaterThan(0);
    expect(sparePages.some((item) => item.marks.some((mark) => mark.t === 'text' && mark.text.includes('רזרבי')))).toBe(true);
    expect(sparePages.some((item) => item.height > item.width)).toBe(true);
    document = must(setActiveScenario(document, null));
  });
});
