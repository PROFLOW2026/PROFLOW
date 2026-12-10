import { describe, expect, it } from 'vitest';
import { fittedFrontMetrics, FRONT_MODULE_PX, FRONT_PAD, FRONT_RAIL_PX } from '@/modules/panel-designer/ui/front-fit';

describe('fitted front', () => {
  it.each([12, 18, 24, 36])('fits %i modules across narrow and wide panes', (modules) => {
    for (const width of [390, 768, 1100, 1440]) {
      for (const rails of [2, 3, 4]) {
        const box = { width, height: 640 };
        const metrics = fittedFrontMetrics(box, modules, rails, 1);
        expect(modules * metrics.modulePx).toBeLessThanOrEqual(width - FRONT_PAD + 0.01);
        expect(metrics.modulePx).toBeGreaterThan(0);
        expect(metrics.railPx).toBeGreaterThan(0);
        const tight = fittedFrontMetrics({ width, height: 24 }, modules, rails, 1);
        expect(modules * tight.modulePx).toBeLessThanOrEqual(width - FRONT_PAD + 0.01);
        expect(metrics.railPx / metrics.modulePx).toBeCloseTo(FRONT_RAIL_PX / FRONT_MODULE_PX, 5);
        expect(tight.railPx / tight.modulePx).toBeCloseTo(FRONT_RAIL_PX / FRONT_MODULE_PX, 5);
      }
    }
  });

  it('shrinks width and height by the same factor', () => {
    const fitted = fittedFrontMetrics({ width: 900, height: 640 }, 18, 3, 1);
    const smaller = fittedFrontMetrics({ width: 900, height: 640 }, 18, 3, 0.6);
    expect(smaller.modulePx / fitted.modulePx).toBeCloseTo(0.6, 5);
    expect(smaller.railPx / smaller.modulePx).toBeCloseTo(fitted.railPx / fitted.modulePx, 5);
  });
});
