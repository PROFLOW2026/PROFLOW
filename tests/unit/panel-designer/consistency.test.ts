import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import {
  activeBoard,
  boqLines,
  deleteDevice,
  moveDevice,
  parsePanelDocument,
  placeDevice,
  setPowerFeed,
} from '@/modules/panel-designer/domain/document';
import { addDoorDevice, customEnvelope } from '@/modules/panel-designer/domain/industrial';
import { addPlateDevice, setDeviceHost } from '@/modules/panel-designer/domain/layout';
import { duplicateBoard, updateActiveBoard } from '@/modules/panel-designer/domain/multi-board';
import { addSchematicSymbol, associateSymbol, createBlankSheet } from '@/modules/panel-designer/domain/schematic';

describe('one device stays one quantity across the views', () => {
  it('counts a rail device once when it also has a plate box and a control mark', () => {
    const placed = placeDevice(emptyPanelDocument({ name: 'אחד', kind: 'custom', rows: 2, modules: 12, fields: 1 }), {
      libraryItemId: 'mcb-1-c16',
      poles: 1,
      widthModules: 1,
      amps: 16,
      curve: 'C',
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const deviceId = activeBoard(placed.document).devices[0]!.id;
    const onPlate = setDeviceHost(placed.document, deviceId, 'din');
    expect(onPlate.ok).toBe(true);
    if (!onPlate.ok) return;
    const sheet = createBlankSheet(onPlate.document, 'פיקוד');
    expect(sheet.ok).toBe(true);
    if (!sheet.ok) return;
    const sheetId = activeBoard(sheet.document).sheets?.[0]?.id ?? '';
    const symbol = addSchematicSymbol(sheet.document, sheetId, 'coil', 40, 40);
    expect(symbol.ok).toBe(true);
    if (!symbol.ok) return;
    const symbolId = activeBoard(symbol.document).schematic?.symbols[0]?.id ?? '';
    const linked = associateSymbol(symbol.document, symbolId, deviceId);
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    const lines = boqLines(linked.document);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe(1);
    expect(lines[0]?.tags).toEqual([activeBoard(linked.document).devices[0]!.tag]);
  });

  it('keeps the feed when the device moves, and drops the link and the association when it is deleted', () => {
    const placed = placeDevice(emptyPanelDocument({ name: 'הזנה', kind: 'apartment', rows: 2, modules: 12, fields: 1, sourceName: 'רשת' }), {
      libraryItemId: 'mcb-1-c10',
      poles: 1,
      widthModules: 1,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const device = activeBoard(placed.document).devices[0]!;
    const sourceId = placed.document.sources[0]!.id;
    const fed = setPowerFeed(placed.document, device.id, sourceId, 'source');
    expect(fed.ok).toBe(true);
    if (!fed.ok) return;
    const moved = moveDevice(fed.document, device.id, device.railId, 3);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(activeBoard(moved.document).links).toEqual(activeBoard(fed.document).links);
    expect(activeBoard(moved.document).devices[0]?.moduleIndex).toBe(3);
    const sheet = createBlankSheet(moved.document, 'פיקוד');
    if (!sheet.ok) return;
    const withSymbol = addSchematicSymbol(sheet.document, activeBoard(sheet.document).sheets?.[0]?.id ?? '', 'contact', 20, 20);
    if (!withSymbol.ok) return;
    const symbolId = activeBoard(withSymbol.document).schematic?.symbols[0]?.id ?? '';
    const joined = associateSymbol(withSymbol.document, symbolId, device.id);
    if (!joined.ok) return;
    const removed = deleteDevice(joined.document, device.id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(activeBoard(removed.document).devices).toHaveLength(0);
    expect(activeBoard(removed.document).links).toHaveLength(0);
    expect(activeBoard(removed.document).schematic?.symbols[0]?.deviceId).toBeNull();
  });

  it('copies a board with new ids and keeps an older document intact', () => {
    const seeded = addPlateDevice(apartmentBoardDocument(), {
      libraryItemId: 'plate-generic',
      poles: 1,
      widthModules: 1,
      label: 'אביזר גנרי',
      xMm: 30,
      yMm: 50,
      wMm: 80,
      hMm: 120,
      dMm: 70,
    });
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    const envelope = customEnvelope({ widthMm: 600, heightMm: 800, depthMm: 250 });
    const withDoor = updateActiveBoard(seeded.document, { envelope: addDoorDevice(envelope!, 'לחצן') });
    const copy = duplicateBoard(withDoor);
    expect(copy.ok).toBe(true);
    if (!copy.ok) return;
    const source = copy.document.boards[0]!;
    const cloned = copy.document.boards[1]!;
    expect(cloned.id).not.toBe(source.id);
    expect(cloned.fedFromBoardId).toBeNull();
    expect(new Set([...source.devices, ...cloned.devices].map((device) => device.id)).size).toBe(source.devices.length + cloned.devices.length);
    expect(cloned.devices.map((device) => device.railId).some((id) => source.rails.some((rail) => rail.id === id))).toBe(false);
    const opened = parsePanelDocument(JSON.parse(JSON.stringify(copy.document)));
    expect(activeBoard(opened).devices.some((device) => device.layout?.xMm === 30)).toBe(true);
    expect(activeBoard(opened).envelope?.doorDevices).toHaveLength(1);
    const legacy = parsePanelDocument(JSON.parse(JSON.stringify(apartmentBoardDocument())));
    expect(legacy.boards[0]?.industrial).toBeUndefined();
    expect(legacy.boards[0]?.devices[0]?.layout).toBeUndefined();
    expect(boqLines(legacy).reduce((sum, line) => sum + line.quantity, 0)).toBe(legacy.boards[0]!.devices.length);
  });
});
