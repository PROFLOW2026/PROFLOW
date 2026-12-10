import { describe, expect, it } from 'vitest';
import { catalogById, CATALOG, CATALOG_AMPS, composeCatalogItem, familyOf } from '@/modules/panel-designer/domain/catalog';

describe('parametric catalog', () => {
  it('composes a three-pole breaker past the old 32A card without calling it a verified model', () => {
    const item = composeCatalogItem({ family: 'mcb', poles: 3, amps: 63, curve: 'C', kiloAmps: 10 });
    expect(item.id).toBe('mcb-3-c63');
    expect(item.poles).toBe(3);
    expect(item.amps).toBe(63);
    expect(item.verifiedModel).toBe(false);
    expect(item.name).toContain('גנרי');
    expect(item.name).not.toMatch(/שניידר|ABB|הגר/i);
    expect(catalogById('mcb-3-c63')?.amps).toBe(63);
    expect(catalogById('mcb-1-c10')?.id).toBe('mcb-1-c10');
    expect(catalogById('rcd-4-40-30')?.residualMa).toBe(30);
    expect(CATALOG_AMPS.mcb).toContain(63);
    expect(CATALOG.some((entry) => entry.family === 'mccb' && entry.amps === 250)).toBe(true);
    expect(familyOf({ libraryItemId: 'isolator-3-63', poles: 3, rating: { amps: 63, curve: null, residualMa: null, kiloAmps: null, description: '' } })).toBe('isolator');
  });
});
