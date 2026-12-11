import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { applyReadyCircuit, composeCable, controlDepth, readyCircuits, shapeReady } from '@/modules/panel-designer/domain/circuit-library';
import { familyOf } from '@/modules/panel-designer/domain/catalog';
import { activeBoard, placeDevice, setPowerFeed, setSupplySource } from '@/modules/panel-designer/domain/document';
import { drawingContext, pageToSvg, singleLinePages } from '@/modules/panel-designer/domain/drawing';

describe('ready circuit options', () => {
  it('keeps a 4-pole RCD with mixed outgoing breakers and stores the phase', () => {
    const document = emptyPanelDocument({ name: 'לוח', kind: 'public', rows: 4, modules: 36, fields: 2 });
    const placed = applyReadyCircuit(document, {
      templateId: 'rcd-group',
      values: { rcdPoles: '4', aCount: '2', aAmps: '10', bCount: '1', bAmps: '16', cCount: '1', cAmps: '16', phaseStart: 'L1' },
      description: '',
      cable: '5×2.5',
      busId: null,
      sectionId: document.boards[0]!.sections[1]?.id ?? null,
      railId: null,
      host: 'din',
    });
    expect(placed.ok).toBe(true);
    const board = activeBoard(placed.document);
    const rcd = board.devices.find((device) => familyOf(device) === 'rcd');
    const outgoing = board.devices.filter((device) => familyOf(device) === 'mcb');
    expect(rcd?.poles).toBe(4);
    expect(outgoing.map((device) => device.poles).sort()).toEqual([1, 1, 1, 3]);
    expect(board.circuits.filter((circuit) => circuit.phase === 'L1').length).toBeGreaterThan(0);
    expect(board.circuits.some((circuit) => circuit.phase === 'L1L2L3')).toBe(true);
    expect(board.devices.every((device) => device.sectionId === board.sections[1]?.id)).toBe(true);
    expect(readyCircuits()).toHaveLength(69);
    const schematic = ['shabbat', 'shabbat-contactor', 'hoa', 'start-stop', 'photocell', 'presence', 'step', 'pilot'];
    for (const id of schematic) {
      const spec = readyCircuits().find((item) => item.id === id);
      expect(spec, id).toBeTruthy();
      expect(controlDepth(spec!, spec!.id === 'shabbat' ? { contactor: 'no' } : spec!.defaults), id).toBe('schematic');
    }
    expect(controlDepth(readyCircuits().find((item) => item.id === 'start-stop')!, { hold: 'yes' })).toBe('schematic');
    const plain = shapeReady(readyCircuits().find((item) => item.id === 'power-1')!, { termSwitched: 'yes', termPhase: 'yes', termFixed: 'yes' });
    expect(plain.parts.some((part) => part.roleLabel.includes('נשלט'))).toBe(false);
    const switched = shapeReady(readyCircuits().find((item) => item.id === 'power-3')!, { contactor: 'yes', termSwitched: 'yes' });
    expect(switched.switchedFrom).toBe('מגען');
    expect(switched.parts.some((part) => part.roleLabel.includes('נשלט'))).toBe(true);
  });

  it('uses one control breaker for two copies and does not place a partial set', () => {
    const wide = emptyPanelDocument({ name: 'לוח', kind: 'apartment', rows: 2, modules: 24, fields: 1 });
    const shared = applyReadyCircuit(wide, {
      templateId: 'shabbat',
      values: { contactor: 'yes' },
      description: '',
      cable: '',
      busId: null,
      sectionId: null,
      railId: null,
      host: 'din',
      copies: 2,
      controlMode: 'new',
      shareControl: true,
    });
    expect(shared.ok).toBe(true);
    const board = activeBoard(shared.document);
    expect(board.devices.filter((device) => device.rating.description === 'מא״ז פיקוד')).toHaveLength(1);
    expect(board.circuits).toHaveLength(2);
    const controlId = board.devices.find((device) => device.rating.description === 'מא״ז פיקוד')!.id;
    const links = board.links.filter((link) => link.role === 'control' && link.fromId === controlId);
    expect(links.length).toBeGreaterThan(1);
    expect(new Set(links.map((link) => link.toDeviceId)).size).toBe(links.length);

    const tight = emptyPanelDocument({ name: 'לוח', kind: 'apartment', rows: 1, modules: 2, fields: 1 });
    const blocked = applyReadyCircuit(tight, {
      templateId: 'power-1',
      values: {},
      description: '',
      cable: '',
      busId: null,
      sectionId: null,
      railId: null,
      host: 'din',
      copies: 5,
    });
    expect(blocked.ok).toBe(false);
    expect(activeBoard(blocked.document).devices).toHaveLength(0);
    expect(composeCable({ type: '', material: 'cu', cores: 3, section: '', manual: '' })).toBe('');
  });

  it('draws a draft continuation and a connected multimeter', () => {
    let document = setSupplySource(emptyPanelDocument({ name: 'לוח', kind: 'apartment', rows: 2, modules: 24, fields: 1 }), 'רשת').document;
    const sourceId = document.sources[0]!.id;
    document = placeDevice(document, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, tag: 'QF' }).document;
    const rcdId = activeBoard(document).devices[0]!.id;
    document = setPowerFeed(document, rcdId, sourceId, 'source').document;
    const placed = applyReadyCircuit(document, {
      templateId: 'power-1',
      values: {},
      description: '',
      cable: '',
      busId: rcdId,
      sectionId: null,
      railId: null,
      host: 'din',
      copies: 15,
    });
    expect(placed.ok).toBe(true);
    const second = pageToSvg(singleLinePages(placed.document, drawingContext('חברה', '10.12.2026'))[1]!);
    expect(second).toContain('stroke-dasharray="4 3"');

    let meterBoard = setSupplySource(emptyPanelDocument({ name: 'לוח', kind: 'apartment', rows: 2, modules: 24, fields: 1 }), 'רשת').document;
    const meterSource = meterBoard.sources[0]!.id;
    meterBoard = placeDevice(meterBoard, { libraryItemId: 'rcd-4-40-30', poles: 4, widthModules: 4, amps: 40, residualMa: 30, tag: 'QF' }).document;
    const meterBus = activeBoard(meterBoard).devices[0]!.id;
    meterBoard = setPowerFeed(meterBoard, meterBus, meterSource, 'source').document;
    const meterPlaced = applyReadyCircuit(meterBoard, {
      templateId: 'multimeter',
      values: { phase: '3' },
      description: '',
      cable: '',
      busId: meterBus,
      sectionId: null,
      railId: null,
      host: 'din',
    });
    const meter = activeBoard(meterPlaced.document).devices.find((device) => familyOf(device) === 'meter');
    expect(meter).toBeTruthy();
    expect(activeBoard(meterPlaced.document).links.some((link) => link.role === 'power' && link.toDeviceId === meter!.id)).toBe(true);
    expect(pageToSvg(singleLinePages(meterPlaced.document, drawingContext('חברה', '10.12.2026'))[0]!)).toContain('רב־מודד');
  });
});
