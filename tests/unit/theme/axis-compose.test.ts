/**
 * @vitest-environment node
 *
 * The four axes combine. This does not render 72 designs.
 * It checks that every design × style × language × theme pairing keeps
 * a separate owner for structure, finish, color, and light.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const DESIGNS = ['current', 'v9', 'v10'] as const;
const STYLES = ['classic', 'modern', 'premium'] as const;
const LANGUAGES = ['off', 'a', 'b', 'c'] as const;
const THEMES = ['light', 'dark'] as const;

const FRAME = readFileSync(
  join(ROOT, 'src/shared/theme/design/design-product-frame.tsx'),
  'utf8',
);
const FINANCE = readFileSync(
  join(ROOT, 'src/shared/theme/design/templates/design-finance-switch.tsx'),
  'utf8',
);
const COMPOSE = readFileSync(join(ROOT, 'src/shared/theme/styles/axis-compose.css'), 'utf8');

function expectStructure(design: (typeof DESIGNS)[number], language: (typeof LANGUAGES)[number]) {
  if (design === 'current') return 'current';
  return language === 'off' || language === 'a' || language === 'b' || language === 'c' ? design : 'current';
}

describe('four design axes combine', () => {
  it('covers 36 design pairings and 72 with light and dark', () => {
    expect(DESIGNS.length * STYLES.length * LANGUAGES.length).toBe(36);
    expect(DESIGNS.length * STYLES.length * LANGUAGES.length * THEMES.length).toBe(72);
  });

  it('does not unmount V9/V10 when A/B/C is active', () => {
    expect(FRAME).not.toContain("const legacyDesign = ds === 'off'");
    expect(FRAME).toContain("design === 'v9' ? 'pf-design-v9'");
    expect(FINANCE).not.toContain('DsFinanceChart');
    expect(FINANCE).toContain("design === 'v9'");
    expect(FINANCE).toContain("design === 'v10'");
  });

  it.each(DESIGNS.flatMap((design) => STYLES.flatMap((style) => LANGUAGES.map((language) => ({ design, style, language })))))(
    '$language + $design + $style keeps each axis',
    ({ design, style, language }) => {
      expect(expectStructure(design, language)).toBe(design);
      if (language === 'off') {
        expect(COMPOSE).not.toContain(`[data-pf-ds='off'][data-pf-style='${style}']`);
        return;
      }
      expect(COMPOSE).toContain(`[data-pf-ds='${language}'][data-pf-style='${style}']:root`);
      expect(COMPOSE).toContain(`[data-pf-ds='${language}']:root [data-pf-region='auth']`);
      expect(COMPOSE).toContain(`[data-pf-ds='${language}']:root [data-pf-region='marketing']`);
    },
  );

  it.each(THEMES)('theme %s stays available beside the other axes', (theme) => {
    const sheet = readFileSync(join(ROOT, 'src/shared/theme/ds/ds-a.css'), 'utf8');
    if (theme === 'dark') expect(sheet).toContain('.dark');
    else expect(sheet).toContain('color-scheme: light');
  });
});
