import { describe, expect, it } from 'vitest';
import { sundayFirstMonthGrid } from '@/modules/workforce/domain/attendance-month-grid';

describe('sundayFirstMonthGrid', () => {
  it('places 1 December 2026 on Tuesday', () => {
    const grid = sundayFirstMonthGrid('2026-12');
    expect(grid.leadingEmpty).toBe(2);
    expect(grid.dayCount).toBe(31);
    expect(grid.trailingEmpty).toBe(2);
  });

  it('places 1 November 2026 on Sunday with no leading pad', () => {
    const grid = sundayFirstMonthGrid('2026-11');
    expect(grid.leadingEmpty).toBe(0);
    expect(grid.dayCount).toBe(30);
    expect(grid.trailingEmpty).toBe(5);
  });
});
