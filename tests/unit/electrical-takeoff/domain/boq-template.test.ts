import { describe, expect, it } from 'vitest';

import {
  applyBoqTemplateFormula,
  applyWastePercent,
  assertKnownFormulaToken,
  BoqTemplateValidationError,
  bundleCeilQuantity,
  parseBoqTemplateChapters,
  roundQuantity,
} from '@/modules/electrical-takeoff/domain/boq-template';
describe('boq-template formulas', () => {
  it('applies waste percent exactly', () => {
    expect(applyWastePercent(100, 5)).toBe(105);
    expect(applyWastePercent(40, 12.5)).toBe(45);
  });

  it('rounds quantities exactly', () => {
    expect(roundQuantity(1.2345, 2)).toBe(1.23);
    expect(roundQuantity(1.235, 2)).toBe(1.24);
  });

  it('computes bundle ceil from component max', () => {
    expect(bundleCeilQuantity(23, 10)).toBe(3);
    expect(bundleCeilQuantity(20, 10)).toBe(2);
  });

  it('rejects unknown formula tokens', () => {
    expect(() => assertKnownFormulaToken('SUM(x)')).toThrow(BoqTemplateValidationError);
  });

  it('applies round and waste through applyBoqTemplateFormula', () => {
    const wasted = applyBoqTemplateFormula({ kind: 'waste_percent', wastePercent: 10 }, { measuredQty: 50 });
    expect(wasted).toBeCloseTo(55, 8);
    const rounded = applyBoqTemplateFormula({ kind: 'round', decimals: 1 }, { measuredQty: wasted });
    expect(rounded).toBe(55);
  });

  it('parses chapters with closed formulas only', () => {
    const doc = parseBoqTemplateChapters({
      chapters: [
        {
          id: 'c1',
          title: 'חשמל',
          sortOrder: 1,
          items: [
            {
              id: 'i1',
              itemNumber: '1.1',
              description: 'גוף תאורה',
              unit: "יח'",
              sortOrder: 1,
              quantitySource: 'measured',
              mapping: { mode: '1:1', typeKey: 'light.recessed' },
              formula: { kind: 'waste_percent', wastePercent: 5 },
            },
          ],
        },
      ],
    });
    expect(doc.chapters).toHaveLength(1);
    expect(() =>
      parseBoqTemplateChapters({
        chapters: [
          {
            id: 'c1',
            title: 'x',
            sortOrder: 1,
            items: [
              {
                id: 'i1',
                itemNumber: '1',
                description: 'bad',
                unit: "יח'",
                sortOrder: 1,
                quantitySource: 'measured',
                mapping: { mode: '1:1', typeKey: 'light.recessed' },
                formula: { kind: 'round', decimals: 99 },
              },
            ],
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      parseBoqTemplateChapters({
        chapters: [
          {
            id: 'c1',
            title: 'x',
            sortOrder: 1,
            items: [
              {
                id: 'i1',
                itemNumber: '1',
                description: 'bad',
                unit: "יח'",
                sortOrder: 1,
                quantitySource: 'manual',
                mapping: { mode: '1:1', typeKey: 'light.recessed' },
              },
            ],
          },
        ],
      }),
    ).toThrow(BoqTemplateValidationError);
  });
});