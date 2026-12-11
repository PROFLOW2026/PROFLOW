import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderControlSchematicPdf, renderPanelPdf } from '@/modules/panel-designer/application/pdf';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { applyReadyCircuit, railFreeModules } from '@/modules/panel-designer/domain/circuit-library';
import { familyOf } from '@/modules/panel-designer/domain/catalog';
import { controlPages, controlRouteFaults, linesCrossSymbols } from '@/modules/panel-designer/domain/control-templates';
import { activeBoard, addCircuit, placeCopies, placeDevice, setPowerFeed, setSupplySource, toggleBusbar, updateCircuit, updateDevice } from '@/modules/panel-designer/domain/document';
import { drawingContext, frontPages, singleLinePages, type DrawMark, type DrawnPage } from '@/modules/panel-designer/domain/drawing';
import { updateActiveBoard } from '@/modules/panel-designer/domain/multi-board';
import type { PanelDocument } from '@/modules/panel-designer/domain/types';

const OUT = resolve(process.cwd(), '.scratch/panel-sld-review');

function basicBoard(circuits: number, direction?: 'ltr'): PanelDocument {
  let document = setSupplySource(emptyPanelDocument({ name: 'לוח בסיסי · דוגמה', kind: 'apartment', rows: 4, modules: 24, fields: 1 }), 'רשת').document;
  if (direction === 'ltr') document = updateActiveBoard(document, { mountDirection: 'ltr' });
  document = toggleBusbar(document, 'פס אפס').document;
  document = toggleBusbar(document, 'פס הארקה').document;
  const sourceId = document.sources[0]!.id;
  document = placeDevice(document, { libraryItemId: 'main-3-40', poles: 3, widthModules: 3, amps: 40, curve: 'C', description: 'ראשי', tag: 'Q0' }).document;
  const mainId = activeBoard(document).devices[0]!.id;
  document = setPowerFeed(document, mainId, sourceId, 'source').document;
  document = placeDevice(document, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, description: 'פחת', tag: 'QF' }).document;
  const rcdId = activeBoard(document).devices.find((device) => device.tag === 'QF')!.id;
  document = setPowerFeed(document, rcdId, mainId, 'device').document;
  for (let index = 0; index < circuits; index += 1) {
    const name = `מעגל ${index + 1}`;
    document = addCircuit(document, name, 'שקע').document;
    const circuitId = activeBoard(document).circuits.at(-1)!.id;
    const cable = '3G2.5';
    document = updateCircuit(document, circuitId, { cable }).document;
    const before = new Set(activeBoard(document).devices.map((device) => device.id));
    document = placeCopies(document, {
      libraryItemId: 'mcb-1-c16',
      poles: 1,
      widthModules: 1,
      amps: 16,
      curve: 'C',
      description: name,
      circuitId,
    }, 1).document;
    const deviceId = activeBoard(document).devices.find((device) => !before.has(device.id))!.id;
    document = updateDevice(document, deviceId, { circuitId }).document;
    document = setPowerFeed(document, deviceId, rcdId, 'device').document;
  }
  return document;
}

function ready(document: PanelDocument, templateId: string, copies: number, busId: string, sectionId: string | null, cable: string, values: Record<string, string> = {}, share = false, control: { voltage?: string; coil?: string; kind?: 'ac' | 'dc' } = {}): PanelDocument {
  let last = 'אין מסילה פנויה';
  for (const rail of activeBoard(document).rails) {
    if (railFreeModules(document, rail.id) < 1) continue;
    const result = applyReadyCircuit(document, {
      templateId,
      values,
      description: '',
      cable,
      busId,
      sectionId,
      railId: rail.id,
      host: 'din',
      copies,
      controlMode: 'new',
      shareControl: share,
      controlVoltage: control.voltage ?? '',
      coilVoltage: control.coil ?? '',
      controlSupplyKind: control.kind ?? '',
    });
    if (result.ok) return result.document;
    last = result.message ?? last;
  }
  throw new Error(last);
}

function publicBoard(direction?: 'ltr'): PanelDocument {
  let document = setSupplySource(emptyPanelDocument({ name: 'לוח ציבורי · דוגמה', kind: 'public', rows: 8, modules: 24, fields: 3 }), 'רשת').document;
  if (direction === 'ltr') document = updateActiveBoard(document, { mountDirection: 'ltr' });
  document = {
    ...document,
    sources: [...document.sources, { id: 'src-gen', kind: 'generator', name: 'גנרטור' }],
  };
  document = toggleBusbar(document, 'פס אפס').document;
  document = toggleBusbar(document, 'פס הארקה').document;
  const sourceId = document.sources[0]!.id;
  document = placeDevice(document, { libraryItemId: 'main-3-63', poles: 3, widthModules: 3, amps: 63, curve: 'C', description: 'ראשי', tag: 'Q0' }).document;
  const mainId = activeBoard(document).devices[0]!.id;
  document = setPowerFeed(document, mainId, sourceId, 'source').document;
  document = placeDevice(document, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, description: 'פחת א', tag: 'QF1' }).document;
  const firstRcd = activeBoard(document).devices.find((device) => device.tag === 'QF1')!.id;
  document = setPowerFeed(document, firstRcd, mainId, 'device').document;
  document = placeDevice(document, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, description: 'פחת ב', tag: 'QF2' }).document;
  const secondRcd = activeBoard(document).devices.find((device) => device.tag === 'QF2')!.id;
  document = setPowerFeed(document, secondRcd, mainId, 'device').document;
  const sections = activeBoard(document).sections;
  document = ready(document, 'power-1', 16, firstRcd, sections[0]?.id ?? null, '3G2.5');
  document = ready(document, 'power-3', 6, secondRcd, sections[1]?.id ?? null, '5G6');
  document = ready(document, 'power-3', 2, secondRcd, sections[1]?.id ?? null, '5G4', { contactor: 'yes' });
  document = ready(document, 'shabbat-contactor', 2, firstRcd, sections[2]?.id ?? null, '3G1.5', {}, true, { voltage: '230V', coil: '230V', kind: 'ac' });
  document = ready(document, 'power-1', 4, firstRcd, sections[0]?.id ?? null, '3G2.5', { termPhase: 'yes', termFixed: 'yes', termNeutral: 'yes', termEarth: 'yes' });
  return document;
}

function busY(page: DrawnPage): number[] {
  return page.marks.flatMap((mark) => (mark.t === 'line' && mark.sw === 2.4 && mark.y1 === mark.y2 ? [mark.y1] : []));
}

function outside(page: DrawnPage): string[] {
  const left = 28;
  const right = page.width - 28;
  const top = 28;
  const bottom = page.height - 116;
  const problems: string[] = [];
  const see = (mark: DrawMark, x: number, y: number) => {
    if (x < left || x > right || y < top || y > bottom) problems.push(`${mark.t} ${x.toFixed(1)},${y.toFixed(1)}`);
  };
  for (const mark of page.marks) {
    if (mark.chrome || (mark.t === 'line' && mark.sw === 0)) continue;
    if (mark.t === 'line') {
      see(mark, mark.x1, mark.y1);
      see(mark, mark.x2, mark.y2);
    } else if (mark.t === 'circle') see(mark, mark.cx, mark.cy);
    else if (mark.t === 'text') see(mark, mark.x, mark.y);
    else if (mark.t === 'rect' || mark.t === 'symbol' || mark.t === 'gap') {
      see(mark, mark.x, mark.y);
      see(mark, mark.x + mark.w, mark.y + mark.h);
    }
  }
  return problems;
}

async function writePdf(name: string, document: PanelDocument) {
  const bytes = await renderPanelPdf(document, 'sld', { companyName: 'דוגמה', date: '11.12.2026' });
  mkdirSync(OUT, { recursive: true });
  const file = resolve(OUT, name);
  writeFileSync(file, bytes);
  expect(bytes.byteLength).toBeGreaterThan(1000);
  return file;
}

describe('single-line proof sheets', () => {
  it('keeps one bus height and stays inside the frame', async () => {
    const basic = basicBoard(21);
    const partial = basicBoard(15);
    const pub = publicBoard();
    for (const document of [basic, partial, pub]) {
      const pages = singleLinePages(document, drawingContext('דוגמה', '11.12.2026'));
      expect(pages.length).toBeGreaterThan(1);
      const heights = pages.map((page) => busY(page)[0]);
      expect(new Set(heights).size).toBe(1);
      for (const page of pages) expect(outside(page)).toEqual([]);
    }
    const partialPages = singleLinePages(partial, drawingContext('דוגמה', '11.12.2026'));
    const last = partialPages.at(-1)!;
    const leaves = last.hits.length;
    expect(leaves).toBeLessThan(6);
    const board = pub.boards[0]!;
    expect(board.devices.some((device) => familyOf(device) === 'contactor')).toBe(true);
    expect(board.devices.some((device) => familyOf(device) === 'timer')).toBe(true);
    expect(board.devices.some((device) => familyOf(device) === 'terminal')).toBe(true);
    const neutral = board.devices.find((device) => familyOf(device) === 'terminal' && (device.rating.description ?? '').includes('אפס'));
    expect(neutral).toBeTruthy();
    expect(board.links.some((link) => link.role === 'power' && link.toDeviceId === neutral!.id)).toBe(false);
    const phase = board.devices.find((device) => familyOf(device) === 'terminal' && (device.rating.description ?? '').includes('פאזה'));
    const phaseLink = board.links.find((link) => link.role === 'power' && link.toDeviceId === phase!.id);
    expect(board.devices.find((device) => device.id === phaseLink?.fromId)?.circuitId).toBe(phase?.circuitId);
    const pages = singleLinePages(pub, drawingContext('דוגמה', '11.12.2026'));
    const contactors = board.devices.filter((device) => familyOf(device) === 'contactor');
    expect(contactors.length).toBeGreaterThan(0);
    for (const contactor of contactors) {
      const feed = board.links.find((link) => link.role === 'power' && link.toDeviceId === contactor.id);
      const mcbHit = pages.flatMap((page) => page.hits).find((hit) => hit.id === feed?.fromId);
      const contactorHit = pages.flatMap((page) => page.hits).find((hit) => hit.id === contactor.id);
      expect(mcbHit && contactorHit && mcbHit.y).toBeGreaterThan(180);
      expect(contactorHit!.y).toBeGreaterThan(mcbHit!.y);
      expect(Math.abs(contactorHit!.x - mcbHit!.x)).toBeLessThan(2);
    }
    const contactor = contactors.find((device) => (board.sheets ?? []).some((sheet) => sheet.circuitId === device.circuitId))!;
    const terminalIds = new Set(board.devices.filter((device) => familyOf(device) === 'terminal').map((device) => device.id));
    expect(pages.some((page) => page.hits.some((hit) => terminalIds.has(hit.id)))).toBe(false);
    const texts = pages.flatMap((page) => page.marks.flatMap((mark) => (mark.t === 'text' ? [mark.text] : [])));
    expect(texts.some((text) => text.includes('פס חלוקה · פס אפס'))).toBe(false);
    expect(texts.some((text) => text.startsWith('פס QF'))).toBe(true);
    expect(texts.some((text) => text.includes('המשך QF'))).toBe(true);
    expect(texts.some((text) => text.includes('הזנה Q0 מגיליון 1'))).toBe(true);
    expect(texts.some((text) => text === 'פס אפס' || text === 'פס הארקה')).toBe(false);
    expect(texts.filter((text) => text === 'מהדק פאזה').length).toBeGreaterThan(0);
    expect(texts.filter((text) => text === 'פאזה נשלטת').length).toBe(0);
    expect(texts.filter((text) => text === 'פאזה קבועה').length).toBeGreaterThan(0);
    expect(texts.some((text) => text.includes('הזנה QF2 בגיליון'))).toBe(true);
    expect(texts.filter((text) => text === 'מהדק אפס').length).toBeGreaterThan(0);
    expect(texts.filter((text) => text.trim() === 'טיוטה')).toHaveLength(pages.length);
    expect(pages.some((page) => page.marks.some((mark) => mark.t === 'symbol' && mark.name === 'contctor'))).toBe(false);
    expect(texts.filter((text) => text === '3G2.5')).toHaveLength(20);
    expect(texts.filter((text) => text === '5G6')).toHaveLength(6);
    expect(texts.filter((text) => text === '5G4')).toHaveLength(2);
    expect(texts.filter((text) => text === '3G1.5')).toHaveLength(2);
    const controlBreaker = board.devices.find((device) => (device.rating.description ?? '').includes('פיקוד'));
    const drawnControls = controlPages(pub, drawingContext('דוגמה', '11.12.2026'));
    const controlText = drawnControls.flatMap((page) => page.marks.flatMap((mark) => (mark.t === 'text' ? [mark.text] : []))).join('\n');
    expect(controlText).toContain('סליל');
    expect(controlText).toContain(contactor.tag);
    expect(texts.join('\n')).toContain(contactor.tag);
    expect(controlText).toContain(controlBreaker!.tag);
    expect(texts.join('\n')).toContain(controlBreaker!.tag);
    expect(texts.filter((text) => text === controlBreaker!.tag).length).toBeGreaterThan(1);
    expect(controlText).toContain('תרשים פונקציונלי');
    expect(controlText).toContain('החזרה N');
    expect(controlText).toContain('230V AC');
    expect(controlText).toContain('הפניה לחד־קווי');
    expect(controlText).toContain('הזנת פיקוד משותפת');
    expect(drawnControls.some((page) => page.marks.some((mark) => mark.t === 'circle'))).toBe(true);
    expect(drawnControls.some((page) => page.marks.some((mark) => mark.t === 'rect' && !mark.chrome))).toBe(false);
    expect(drawnControls.every((page) => !linesCrossSymbols(page.marks))).toBe(true);
    expect(controlRouteFaults()).toEqual([]);
    await writePdf('example-1-basic.pdf', basic);
    await writePdf('example-2-public.pdf', pub);
    await writePdf('example-3-partial.pdf', partial);
    const controlBytes = await renderControlSchematicPdf(pub, { companyName: 'דוגמה', date: '11.12.2026' });
    writeFileSync(resolve(OUT, 'example-2-public-control.pdf'), controlBytes);
    expect(controlBytes.byteLength).toBeGreaterThan(1000);
    const samples: Array<[string, string, string, number, boolean, string, Record<string, string>]> = [
      ['example-control-shabbat.pdf', 'shabbat-contactor', 'שעון שבת עם מגען · דוגמה', 1, false, '3G1.5', {}],
      ['example-control-shabbat-direct.pdf', 'shabbat', 'שעון שבת בלי מגען · דוגמה', 1, false, '3G1.5', { contactor: 'no' }],
      ['example-control-selector.pdf', 'hoa', 'בורר ידני אפס אוטומטי · דוגמה', 1, false, '4G2.5', { autoSource: 'timer' }],
      ['example-control-buttons.pdf', 'start-stop', 'לחצני הפעלה והפסקה · דוגמה', 1, false, '4G2.5', { hold: 'no' }],
      ['example-control-hold.pdf', 'start-stop', 'הפעלה עם החזקה עצמית · דוגמה', 1, false, '4G2.5', { hold: 'yes' }],
      ['example-control-shared.pdf', 'shabbat-contactor', 'שני מגענים בפיקוד משותף · דוגמה', 2, true, '3G1.5', {}],
      ['example-control-photocell.pdf', 'photocell', 'חיישן אור עם מגען · דוגמה', 1, false, '3G1.5', {}],
      ['example-control-presence.pdf', 'presence', 'גלאי נוכחות עם מגען · דוגמה', 1, false, '3G1.5', {}],
      ['example-control-step.pdf', 'step', 'ממסר צעד · דוגמה', 1, false, '3G1.5', { buttonCount: '2' }],
      ['example-control-lamp.pdf', 'pilot', 'נורת סימון · דוגמה', 1, false, '3G1.5', {}],
    ];
    for (const [file, templateId, title, copies, share, cable, values] of samples) {
      let sample = setSupplySource(emptyPanelDocument({ name: title, kind: 'public', rows: 2, modules: 24, fields: 1 }), 'רשת').document;
      sample = ready(sample, templateId, copies, sample.sources[0]!.id, null, cable, values, share, { voltage: '230V', coil: templateId === 'pilot' || values.contactor === 'no' ? '' : '230V', kind: 'ac' });
      const bytes = await renderControlSchematicPdf(sample, { companyName: 'דוגמה', date: '11.12.2026' });
      writeFileSync(resolve(OUT, file), bytes);
      expect(bytes.byteLength).toBeGreaterThan(1000);
      const sheetText = controlPages(sample, drawingContext('דוגמה', '11.12.2026')).flatMap((page) => page.marks.flatMap((mark) => (mark.t === 'text' ? [mark.text] : []))).join('\n');
      expect(sheetText).toContain('טיוטה');
      expect(sheetText).toContain('תרשים פונקציונלי');
      expect(sheetText).toContain('החזרה N');
      expect(sheetText).toContain('230V AC');
      expect(linesCrossSymbols(controlPages(sample, drawingContext('דוגמה', '11.12.2026')).flatMap((page) => page.marks))).toBe(false);
      expect(controlRouteFaults()).toEqual([]);
      if (templateId === 'start-stop' && values.hold === 'yes') expect(sheetText).toContain('מגע עזר NO');
      if (templateId === 'start-stop') expect(sheetText).toContain('NC');
      if (templateId === 'hoa') {
        const controlLinks = activeBoard(sample).links.filter((link) => link.role === 'control');
        expect(controlLinks.some((link) => link.state === 'ידני' && link.contact === 'no')).toBe(true);
        expect(controlLinks.some((link) => link.state === 'אוטומטי' && link.contact === 'no')).toBe(true);
        expect(controlLinks.some((link) => link.state === 'אפס')).toBe(false);
        expect(sheetText).toContain('קשר מכני');
        expect(sheetText).toContain('באפס שני המגעים פתוחים');
      }
      if (templateId === 'pilot') expect(sheetText).not.toContain('סליל');
      if (values.contactor === 'no') expect(sheetText).toContain('יציאת המעגל');
      if (share) expect(sheetText).toContain('הזנת פיקוד משותפת');
    }
    const face = async (name: string, document: PanelDocument) => {
      const bytes = await renderPanelPdf(document, 'front', { companyName: 'דוגמה', date: '11.12.2026' });
      writeFileSync(resolve(OUT, name), bytes);
      expect(bytes.byteLength).toBeGreaterThan(1000);
    };
    const basicLeft = basicBoard(21, 'ltr');
    const publicLeft = publicBoard('ltr');
    const context = drawingContext('דוגמה', '11.12.2026');
    const hitX = (document: PanelDocument, tag: string) => {
      const id = activeBoard(document).devices.find((device) => device.tag === tag)?.id;
      return frontPages(document, context)[0]?.hits.find((hit) => hit.id === id)?.x ?? 0;
    };
    expect(hitX(basicLeft, 'Q0')).toBeLessThan(hitX(basic, 'Q0'));
    expect(hitX(publicLeft, 'Q1')).toBeLessThan(hitX(pub, 'Q1'));
    await face('example-front-basic-rtl.pdf', basic);
    await face('example-front-basic-ltr.pdf', basicLeft);
    await face('example-front-public-rtl.pdf', pub);
    await face('example-front-public-ltr.pdf', publicLeft);
  });

  it('shortens crowded front captions and lifts the presence output label clear of its box', async () => {
    const context = drawingContext('דוגמה', '11.12.2026');
    const boards = [publicBoard(), publicBoard('ltr')];
    for (const document of boards) {
      expect(activeBoard(document).circuits.some((circuit) => circuit.name.includes('חד־פאזי'))).toBe(true);
      for (const page of frontPages(document, context)) {
        const captions = page.marks.flatMap((mark) => (mark.t === 'text' && mark.size === 8 ? [mark] : []));
        const bands = new Map<number, typeof captions>();
        for (const caption of captions) bands.set(Math.round(caption.y), [...(bands.get(Math.round(caption.y)) ?? []), caption]);
        for (const band of bands.values()) {
          const boxes = band.map((caption) => {
            const width = caption.text.length * caption.size * 0.62;
            const left = caption.anchor === 'end' ? caption.x - width : caption.anchor === 'middle' ? caption.x - width / 2 : caption.x;
            return { left, right: left + width };
          }).sort((a, b) => a.left - b.left);
          for (let index = 1; index < boxes.length; index += 1) expect(boxes[index]!.left).toBeGreaterThan(boxes[index - 1]!.right - 0.5);
        }
        const railTitles = page.marks.flatMap((mark) => (mark.t === 'text' && mark.text.startsWith('מסילה') ? [mark] : []));
        for (const title of railTitles) {
          for (const caption of captions) expect(Math.abs(caption.y - title.y)).toBeGreaterThan(10);
        }
      }
    }
    let presence = setSupplySource(emptyPanelDocument({ name: 'גלאי נוכחות עם מגען · דוגמה', kind: 'public', rows: 2, modules: 24, fields: 1 }), 'רשת').document;
    presence = ready(presence, 'presence', 1, presence.sources[0]!.id, null, '3G1.5', {}, false, { voltage: '230V', coil: '230V', kind: 'ac' });
    const sheet = controlPages(presence, context)[0]!;
    const title = sheet.marks.find((mark) => mark.t === 'text' && mark.text === 'יציאה ממותגת');
    const tag = sheet.marks.find((mark) => mark.t === 'text' && mark.size === 9 && mark.text.includes('יציאה'));
    const note = sheet.marks.find((mark) => mark.t === 'text' && mark.text.includes('לוגי'));
    expect(title?.t).toBe('text');
    expect(tag?.t).toBe('text');
    expect(note?.t).toBe('text');
    if (title?.t === 'text' && tag?.t === 'text' && note?.t === 'text') {
      expect(tag.y - title.y).toBeGreaterThan(12);
      expect(note.y - title.y).toBeGreaterThan(78);
    }
    const rtlBytes = await renderPanelPdf(boards[0]!, 'front', { companyName: 'דוגמה', date: '11.12.2026' });
    const ltrBytes = await renderPanelPdf(boards[1]!, 'front', { companyName: 'דוגמה', date: '11.12.2026' });
    const presenceBytes = await renderControlSchematicPdf(presence, { companyName: 'דוגמה', date: '11.12.2026' });
    writeFileSync(resolve(OUT, 'example-front-public-rtl.pdf'), rtlBytes);
    writeFileSync(resolve(OUT, 'example-front-public-ltr.pdf'), ltrBytes);
    writeFileSync(resolve(OUT, 'example-control-presence.pdf'), presenceBytes);
  });
});
