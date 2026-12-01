import { describe, expect, it } from 'vitest';
import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { mergeCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { floorsFromEdits, sheetMultipliersFromEdits } from '@/modules/electrical-takeoff/domain/sheet-multipliers';
import { sheetDto, workerDet } from './fixtures';

describe('verified sheet multipliers', () => {
  it('ignores layout names and only stores explicit multipliers', () => {
    const map = sheetMultipliersFromEdits([
      { op: 'set_sheet_multiplier', sheetKey: 'layout:F2-5', multiplier: 4 },
      { op: 'set_sheet_multiplier', sheetKey: 'layout:F0', multiplier: null },
    ]);
    expect(map.get('layout:F2-5')).toBe(4);
    expect(map.has('layout:F0')).toBe(false);
  });

  it('does not treat a layout name as a verified floor', () => {
    const floors = floorsFromEdits([{ op: 'set_floor', sheetKey: 'layout:F1', floorLabel: 'קומה 1' }]);
    expect(floors.get('layout:F1')).toBe('קומה 1');
    expect(floors.get('layout:F2-5')).toBeUndefined();
  });

  it('shows measured quantity, multiplier and billed quantity', () => {
    const catalog = mergeCatalog();
    const base = [
      workerDet({ id: 'a', sheetKey: 'layout:F2-5', typeKey: 'light.recessed' }),
      workerDet({ id: 'b', sheetKey: 'layout:F2-5', typeKey: 'light.recessed' }),
    ];
    const boq = computeBoq({
      detections: applyEdits(base, []),
      sheets: [sheetDto({ sheetKey: 'layout:F2-5', name: 'F2-5', floorLabel: null })],
      areas: [],
      catalog,
      ruleSet: DEFAULT_RULE_SET,
      linear: [],
      state: 'draft',
      sheetMultipliers: new Map([['layout:F2-5', 4]]),
    });
    const line = boq.lines.find((row) => row.typeKey === 'light.recessed');
    expect(line?.measuredQuantity).toBe(2);
    expect(line?.multiplier).toBe(4);
    expect(line?.quantity).toBe(8);
    expect(line?.floor).toBeNull();
  });
});
