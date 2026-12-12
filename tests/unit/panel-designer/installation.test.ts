import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { composeCatalogItem, genericPlateBody } from '@/modules/panel-designer/domain/catalog';
import { applyComposition } from '@/modules/panel-designer/domain/control-templates';
import { activeBoard, placeDevice, structuralIssues, toggleBusbar, type CommandResult } from '@/modules/panel-designer/domain/document';
import { linkUps, shareScenarioLinks } from '@/modules/panel-designer/domain/feed-plan';
import { plateOverlapsRail, settleInstallation } from '@/modules/panel-designer/domain/installation';
import { addPlateDevice, addDoorDevice } from '@/modules/panel-designer/domain/layout';
import { addFieldDoor, applyFieldSizeLines } from '@/modules/panel-designer/domain/physical';
import { sourceReach } from '@/modules/panel-designer/domain/scenarios';
import { architecturePages } from '@/modules/panel-designer/domain/physical-draw';

function must<T extends CommandResult>(result: T): T['document'] {
  if (!result.ok) throw new Error(result.message);
  return result.document;
}

describe('industrial installation', () => {
  it('keeps a plate device off the DIN rail and clear of the rail band', () => {
    let document = emptyPanelDocument({ name: 'שדה', kind: 'industrial', rows: 4, modules: 24, fields: 1 });
    document = must(applyFieldSizeLines(document, 'כניסה, 1000, 2000, 600'));
    const sectionId = activeBoard(document).sections[0]?.id ?? '';
    const acb = composeCatalogItem({ family: 'acb', poles: 3, amps: 800 });
    const body = genericPlateBody('acb');
    expect(body).toBeTruthy();
    if (!body) return;
    document = must(addPlateDevice(document, {
      libraryItemId: acb.id,
      poles: 3,
      widthModules: acb.widthModules,
      label: 'מפסק אוויר',
      sectionId,
      xMm: 40,
      yMm: 120,
      wMm: body.wMm,
      hMm: body.hMm,
      dMm: body.dMm,
    }));
    const plate = activeBoard(document).devices[0];
    expect(plate?.railId).toBe('');
    expect(plate?.layout?.host).toBe('plate');
    document = must(placeDevice(document, { libraryItemId: 'mcb-1', poles: 1, widthModules: 1, description: 'מאז' }));
    const settled = settleInstallation(activeBoard(document));
    expect(settled.rails.some((rail) => rail.yMm != null)).toBe(true);
    expect(settled.devices.some((device) => plateOverlapsRail(settled, device))).toBe(false);
    expect(structuralIssues({ ...document, boards: [settled] })).toHaveLength(0);
    expect(settled.sections[0]?.zones?.some((zone) => zone.kind === 'plate')).toBe(true);
    expect(settled.sections[0]?.zones?.some((zone) => zone.kind === 'din')).toBe(true);
  });

  it('puts a door device on the door and a drive on the plate when the field is physical', () => {
    let document = emptyPanelDocument({ name: 'מנועים', kind: 'industrial', rows: 3, modules: 24, fields: 1 });
    document = must(applyFieldSizeLines(document, 'מנועים, 1000, 2000, 600'));
    const sectionId = activeBoard(document).sections[0]?.id ?? '';
    document = must(addFieldDoor(document, sectionId, 'partial'));
    const doorId = activeBoard(document).sections[0]?.doors?.[0]?.id ?? '';
    const button = composeCatalogItem({ family: 'doorgear', poles: 1, amps: null });
    const buttonBody = genericPlateBody('doorgear');
    expect(buttonBody).toBeTruthy();
    if (!buttonBody) return;
    document = must(addDoorDevice(document, {
      libraryItemId: button.id,
      poles: 1,
      widthModules: 1,
      label: 'ציוד דלת',
      sectionId,
      doorId,
      xMm: 40,
      yMm: 1100,
      wMm: buttonBody.wMm,
      hMm: buttonBody.hMm,
      dMm: buttonBody.dMm,
    }));
    const placed = applyComposition(document, {
      id: 'vfd',
      title: 'וסת',
      kind: 'power',
      sourceNote: 'טיוטה',
      disclaimer: 'טיוטה',
      sectionId,
      parts: [
        { family: 'mcb', poles: 3, amps: 16, roleLabel: 'מגן' },
        { family: 'vfd', poles: 3, amps: 12, roleLabel: 'וסת' },
      ],
      wires: [],
      controlSheet: false,
      connectionsDefined: true,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const devices = activeBoard(placed.document).devices;
    const door = devices.find((device) => device.rating.description === 'ציוד דלת');
    const drive = devices.find((device) => device.rating.description === 'וסת');
    const protector = devices.find((device) => device.rating.description === 'מגן');
    expect(door?.layout?.host).toBe('door');
    expect(door?.doorId).toBe(doorId);
    expect(door?.railId).toBe('');
    expect(drive?.layout?.host).toBe('plate');
    expect(drive?.railId).toBe('');
    expect(protector?.layout?.host ?? 'din').not.toBe('plate');
    expect(protector?.railId).not.toBe('');
  });

  it('keeps the UPS bus fed in an explicit combined grid scenario', () => {
    let document = emptyPanelDocument({ name: 'משולב', kind: 'industrial', rows: 2, modules: 12, fields: 1, sourceName: 'רשת' });
    document = must(applyFieldSizeLines(document, 'כניסה, 800, 1800, 400'));
    const sourceId = document.sources[0]?.id ?? '';
    const breaker = composeCatalogItem({ family: 'mccb', poles: 3, amps: 100 });
    document = must(placeDevice(document, { libraryItemId: breaker.id, poles: 3, widthModules: breaker.widthModules, amps: 100, description: 'כניסה' }));
    const incomerId = activeBoard(document).devices.at(-1)?.id ?? '';
    const upsItem = composeCatalogItem({ family: 'ups', poles: 3, amps: 40 });
    const upsBody = genericPlateBody('ups');
    expect(upsBody).toBeTruthy();
    if (!upsBody) return;
    document = must(addPlateDevice(document, {
      libraryItemId: upsItem.id,
      poles: 3,
      widthModules: upsItem.widthModules,
      label: 'אל־פסק',
      xMm: 40,
      yMm: 200,
      wMm: upsBody.wMm,
      hMm: upsBody.hMm,
      dMm: upsBody.dMm,
    }));
    const upsId = activeBoard(document).devices.find((device) => device.rating.description === 'אל־פסק')?.id ?? '';
    document = must(toggleBusbar(document, 'פס אל־פסק'));
    const bus = activeBoard(document).busbars.find((bar) => bar.name === 'פס אל־פסק')?.id ?? '';
    expect(incomerId).not.toBe('');
    expect(upsId).not.toBe('');
    expect(bus).not.toBe('');
    expect(sourceId).not.toBe('');
    document = must(linkUps(document, {
      sourceId,
      incomerId,
      upsId,
      busId: bus,
      outputScenarioNames: ['רשת', 'אל־פסק'],
    }));
    document = must(shareScenarioLinks(document, 'אל־פסק', 'רשת'));
    const grid = activeBoard(document).scenarios?.find((item) => item.name === 'רשת');
    expect(grid).toBeTruthy();
    expect(sourceReach(activeBoard(document), sourceId, grid?.id ?? null).has(bus)).toBe(true);
    const page = architecturePages(document, { companyName: 'בדיקה', date: '2026-12-12' })[0];
    const horizontal = page?.marks.some((mark) => mark.t === 'line' && mark.y1 === mark.y2 && Math.abs(mark.x2 - mark.x1) > 80);
    expect(horizontal).toBe(true);
    expect(page?.marks.some((mark) => mark.t === 'rect' && mark.w === 150)).toBe(false);
  });
});
