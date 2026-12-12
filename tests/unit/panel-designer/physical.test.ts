import { describe, expect, it } from 'vitest';
import { emptyPanelDocument, resizeCabinet } from '@/modules/panel-designer/domain/cabinet';
import { readyCircuits } from '@/modules/panel-designer/domain/circuit-library';
import { activeBoard, addOperatingScenario, addPowerLink, addSource, parsePanelDocument, placeDevice, setActiveScenario, toggleBusbar } from '@/modules/panel-designer/domain/document';
import { genericPlateBody } from '@/modules/panel-designer/domain/catalog';
import { applyFieldSizeLines, computeLineup, moveDeviceToField, setDeviceLocked, setFieldSize } from '@/modules/panel-designer/domain/physical';
import { isIndependentSource, sourceTieIssues } from '@/modules/panel-designer/domain/scenarios';

describe('physical fields', () => {
  it('sums a six-field lineup from the sizes the user typed', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'industrial', rows: 2, modules: 12, fields: 1 });
    const sized = applyFieldSizeLines(document, [
      'הזנת רשת, 800, 2000, 600',
      'גנרטור, 800, 2000, 600',
      'לא חיוני, 600, 2000, 600',
      'חיוני, 600, 2000, 600',
      'אל-פסק, 600, 2000, 600',
      'פיקוד, 800, 2000, 600',
    ].join('\n'));
    expect(sized.ok).toBe(true);
    document = sized.document;
    const lineup = computeLineup(activeBoard(document), 0, 0, 'row');
    expect(lineup?.widthMm).toBe(800 + 800 + 600 + 600 + 600 + 800);
    expect(lineup?.heightMm).toBe(2000);
    expect(activeBoard(document).sections.map((section) => section.widthMm)).toEqual([800, 800, 600, 600, 600, 800]);
  });

  it('does not move a device when the field grows, and rejects a shrink that would clip the rail', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'public', rows: 1, modules: 12, fields: 1 });
    const placed = placeDevice(document, { libraryItemId: 'mcb-1-c16', poles: 1, widthModules: 1, amps: 16, curve: 'C', description: 'מאור' });
    expect(placed.ok).toBe(true);
    document = placed.document;
    const before = activeBoard(document).devices[0]!;
    const grown = setFieldSize(document, { sectionId: before.sectionId, widthMm: 800, heightMm: 2000, depthMm: 400 });
    expect(grown.ok).toBe(true);
    expect(activeBoard(grown.document).devices[0]).toMatchObject({ railId: before.railId, moduleIndex: before.moduleIndex });
    const clipped = setFieldSize(grown.document, { sectionId: before.sectionId, widthMm: 100, heightMm: 2000, depthMm: 400 });
    expect(clipped.ok).toBe(false);
    expect(activeBoard(clipped.document).devices[0]?.moduleIndex).toBe(before.moduleIndex);
    expect(activeBoard(clipped.document).sections[0]?.widthMm).toBe(800);
  });

  it('moves a device only by an explicit transfer, and a locked device stays', () => {
    let document = applyFieldSizeLines(
      emptyPanelDocument({ name: 'לוח', kind: 'industrial', rows: 1, modules: 12, fields: 2 }),
      'א, 800, 2000, 600\nב, 800, 2000, 600',
    ).document;
    const placed = placeDevice(document, { libraryItemId: 'mcb-1-c16', poles: 1, widthModules: 1, amps: 16, curve: 'C', description: 'מאור' });
    document = placed.document;
    const device = activeBoard(document).devices[0]!;
    const target = activeBoard(document).sections.find((section) => section.id !== device.sectionId)!;
    const locked = setDeviceLocked(document, device.id, true);
    expect(moveDeviceToField(locked.document, device.id, target.id).ok).toBe(false);
    const moved = moveDeviceToField(document, device.id, target.id);
    expect(moved.ok).toBe(true);
    expect(activeBoard(moved.document).devices[0]?.sectionId).toBe(target.id);
  });

  it('leaves a cabinet resize to the field editor once millimetres exist', () => {
    const sized = applyFieldSizeLines(emptyPanelDocument({ name: 'לוח', kind: 'industrial', rows: 1, modules: 12, fields: 1 }), 'שדה, 800, 2000, 600');
    const resized = resizeCabinet(sized.document, 2, 12, 1);
    expect(resized.ok).toBe(false);
    expect(activeBoard(resized.document).sections[0]?.widthMm).toBe(800);
  });

  it('keeps solar and opens a document that has no field millimetres', () => {
    const saved = emptyPanelDocument({ name: 'ישן', kind: 'apartment', rows: 1, modules: 12, fields: 1, sourceName: 'שמש' });
    const withSolar = { ...saved, sources: [{ ...saved.sources[0]!, kind: 'solar' as const }] };
    const opened = parsePanelDocument(JSON.parse(JSON.stringify(withSolar)));
    expect(opened.sources[0]?.kind).toBe('solar');
    expect(opened.schemaVersion).toBe(1);
    expect(activeBoard(opened).sections[0]?.widthMm).toBeUndefined();
    expect(readyCircuits()).toHaveLength(69);
    expect(genericPlateBody('acb')?.estimated).toBe(true);
  });
});

describe('feed scenarios', () => {
  function boardWithBus() {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'industrial', rows: 1, modules: 12, fields: 1, sourceName: 'רשת' });
    document = addSource(document, { name: 'גנרטור', kind: 'generator' }).document;
    document = toggleBusbar(document, 'פס ראשי').document;
    return document;
  }

  it('rejects two independent sources that meet, and accepts an ATS split by scenario', () => {
    let document = boardWithBus();
    const busId = activeBoard(document).busbars.find((bar) => bar.name === 'פס ראשי')!.id;
    const [grid, generator] = document.sources;
    const tied = addPowerLink(document, { fromId: grid!.id, fromKind: 'source', toId: busId, targetKind: 'busbar' });
    expect(tied.ok).toBe(true);
    const parallel = addPowerLink(tied.document, { fromId: generator!.id, fromKind: 'source', toId: busId, targetKind: 'busbar' });
    expect(parallel.ok).toBe(false);
    if (!parallel.ok) expect(parallel.message).toContain('נפגשים');

    const gridScenario = addOperatingScenario(document, 'רשת');
    const both = addOperatingScenario(gridScenario.document, 'גנרטור');
    document = both.document;
    const [mains, backup] = activeBoard(document).scenarios ?? [];
    document = addPowerLink(document, {
      fromId: grid!.id,
      fromKind: 'source',
      toId: busId,
      targetKind: 'busbar',
      port: 'in',
      scenarioIds: [mains!.id],
    }).document;
    const exclusive = addPowerLink(document, {
      fromId: generator!.id,
      fromKind: 'source',
      toId: busId,
      targetKind: 'busbar',
      port: 'in',
      scenarioIds: [backup!.id],
    });
    expect(exclusive.ok).toBe(true);
    expect(sourceTieIssues(activeBoard(exclusive.document), exclusive.document.sources)).toEqual([]);
    const selected = setActiveScenario(exclusive.document, backup!.id);
    expect(selected.ok).toBe(true);
  });

  it('does not treat a UPS as an independent source', () => {
    const document = addSource(emptyPanelDocument({ name: 'לוח', kind: 'industrial', rows: 1, modules: 12, fields: 1, sourceName: 'רשת' }), { name: 'אל-פסק', kind: 'ups' }).document;
    expect(isIndependentSource(document.sources[1]!)).toBe(false);
    expect(sourceTieIssues(activeBoard(document), document.sources)).toEqual([]);
  });
});
