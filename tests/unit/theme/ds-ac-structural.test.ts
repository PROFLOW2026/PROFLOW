/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DS_DIR = join(process.cwd(), 'src', 'shared', 'theme', 'ds');

const STRUCTURAL_MARKERS: ReadonlyArray<{ id: 'a' | 'b' | 'c'; needles: string[] }> = [
  {
    id: 'a',
    needles: [
      "--pf-nav-mode: editorial-rail",
      "[data-pf-ds-nav='editorial']",
      "[data-pf-slot='tabs-list']",
      "[data-pf-primitive='skeleton']",
      "[data-pf-block='table']",
      "[data-pf-slot='hero']",
      "AG-DS-DEPTH: marketing, charts, field, auth chrome",
      "[data-pf-region='marketing']",
      "[data-pf-region='auth']",
      "[data-pf-slot='overlay-actions']",
    ],
  },
  {
    id: 'b',
    needles: [
      "[data-pf-ds-nav='workstation']",
      "[data-pf-slot='tabs-list']",
      "[data-pf-slot='table-shell']",
      "[data-pf-primitive='input']",
      "[data-pf-slot='sidebar']",
      "AG-DS-DEPTH: marketing, charts, field, auth chrome",
      "[data-pf-block='chart']",
      "[data-pf-region='auth']",
      "[data-pf-overlay='infra']",
    ],
  },
  {
    id: 'c',
    needles: [
      "--pf-nav-mode: construct-motion",
      "[data-pf-ds-nav='layers']",
      "[data-pf-ds-motion-accent]",
      "[data-pf-slot='tabs-list']",
      "[data-pf-primitive='skeleton']",
      "[data-pf-block='table']",
      "[data-pf-slot='hero']",
      "AG-DS-DEPTH: marketing, charts, field, auth chrome",
      "[data-pf-region='field']",
      "[data-pf-region='auth']",
      "[data-pf-slot='auth-card']",
    ],
  },
];

function assertGated(content: string, relPath: string): void {
  const bareHtml = content.match(/(?<![\w-])html\s*\{/g);
  expect(bareHtml, `${relPath} must not contain ungated html {} blocks`).toBeNull();
  expect(content, relPath).not.toMatch(/html\[data-pf-ds='off'\]/);
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
    if (trimmed.startsWith('@')) continue;
    if (trimmed === '}') continue;
    if (!trimmed.startsWith('html')) continue;
    expect(trimmed, `${relPath}: ${trimmed}`).toMatch(/html(?:\.dark)?(?:\[[^\]]+\])*\[data-pf-ds='/);
  }
}

describe('design A/B/C product structural CSS', () => {
  for (const { id, needles } of STRUCTURAL_MARKERS) {
    it(`ds-${id}.css: gated selectors and structural markers`, () => {
      const relPath = `src/shared/theme/ds/ds-${id}.css`;
      const content = readFileSync(join(DS_DIR, `ds-${id}.css`), 'utf8');
      assertGated(content, relPath);
      for (const needle of needles) {
        expect(content, needle).toContain(needle);
      }
      expect(content).toMatch(
        new RegExp(`html\\[data-pf-ds='${id}'\\]\\.dark|html\\.dark\\[data-pf-ds='${id}'\\]`),
      );
    });
  }
});