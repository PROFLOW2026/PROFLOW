import { describe, expect, it } from 'vitest';
import { fittedFrontMetrics, FRONT_PAD } from '@/modules/panel-designer/ui/front-fit';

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
      }
    }
  });
});
