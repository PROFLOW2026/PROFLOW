/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dsStylesheetPath, resolveProductDs } from '@/shared/theme/ds/resolve';

const ROOT = process.cwd();
const STYLES_DIR = join(ROOT, 'src', 'shared', 'theme', 'styles');

const DS_GATE = ":not([data-pf-ds='a']):not([data-pf-ds='b']):not([data-pf-ds='c'])";

const GATED_COLOR_FILES: ReadonlyArray<{
  file: string;
  selectorRe: RegExp;
  label: string;
}> = [
  { file: 'modern.css', selectorRe: /\[data-pf-style='modern'\]/g, label: "data-pf-style='modern'" },
  { file: 'premium.css', selectorRe: /\[data-pf-style='premium'\]/g, label: "data-pf-style='premium'" },
];

function lineAt(content: string, index: number): number {
  return content.slice(0, index).split('\n').length;
}

function findMissingDsGates(content: string, selectorRe: RegExp, relPath: string): string[] {
  const failures: string[] = [];
  const re = new RegExp(selectorRe.source, selectorRe.flags);
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const afterIdx = match.index + match[0].length;
    const after = content.slice(afterIdx, afterIdx + DS_GATE.length);
    if (after !== DS_GATE) {
      const snippet = content.slice(afterIdx, afterIdx + 60).replace(/\s+/g, ' ');
      failures.push(
        `${relPath}:${lineAt(content, match.index)} ${match[0]} not gated (followed by ${JSON.stringify(snippet)})`,
      );
    }
  }
  return failures;
}

function findClassicIncorrectlyGated(content: string, relPath: string): string[] {
  const failures: string[] = [];
  const re = /\[data-pf-style='classic'\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const afterIdx = match.index + match[0].length;
    const after = content.slice(afterIdx, afterIdx + DS_GATE.length);
    if (after === DS_GATE) {
      failures.push(
        `${relPath}:${lineAt(content, match.index)} classic selector must not use DS isolation gate`,
      );
    }
  }
  return failures;
}

describe('design-system CSS axis split', () => {
  for (const { file, selectorRe, label } of GATED_COLOR_FILES) {
    it(`${file}: color rules for [${label}] stay DS-gated so A/B/C colors win`, () => {
      const relPath = `src/shared/theme/styles/${file}`;
      const abs = join(STYLES_DIR, file);
      const content = readFileSync(abs, 'utf8');
      const failures = findMissingDsGates(content, selectorRe, relPath);
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

  for (const file of ['design-v9.css', 'design-v10.css'] as const) {
    it(`${file}: layout rules apply under A/B/C and palette rules stay gated`, () => {
      const content = readFileSync(join(STYLES_DIR, file), 'utf8');
      expect(content).toContain(DS_GATE);
      expect(content).not.toContain(`.pf-design-chart${DS_GATE}`);
      expect(content).not.toContain(`.pf-design-finance-chrome${DS_GATE}`);
      expect(content).toMatch(
        new RegExp(`\\[data-pf-design='${file.includes('v9') ? 'v9' : 'v10'}'\\]${DS_GATE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`),
      );
    });
  }

  for (const file of ['modern-hooks.css', 'premium-hooks.css'] as const) {
    it(`${file}: component finish is not disabled while A/B/C is active`, () => {
      const content = readFileSync(join(STYLES_DIR, file), 'utf8');
      expect(content).not.toContain(DS_GATE);
    });
  }

  it('axis-compose restores style metrics inside the product and keeps auth/marketing metrics', () => {
    const content = readFileSync(join(STYLES_DIR, 'axis-compose.css'), 'utf8');
    for (const style of ['classic', 'modern', 'premium'] as const) {
      expect(content).toContain(`[data-pf-style='${style}']:root`);
      expect(content).toContain('--pf-radius-lg:');
    }
    expect(content).toContain(`[data-pf-region='auth']`);
    expect(content).toContain(`[data-pf-region='marketing']`);
    expect(content).not.toContain("--pf-action-primary:");
  });

  it("tokens-structure.css: [data-pf-style='classic'] is not DS-gated", () => {
    const relPath = 'src/shared/theme/styles/tokens-structure.css';
    const content = readFileSync(join(STYLES_DIR, 'tokens-structure.css'), 'utf8');
    const failures = findClassicIncorrectlyGated(content, relPath);
    expect(failures).toEqual([]);
  });

  it('globals.css does not import ds-a, ds-b, or ds-c stylesheets', () => {
    const globals = readFileSync(join(ROOT, 'src', 'app', 'globals.css'), 'utf8');
    expect(globals).not.toMatch(/ds-a\.css/);
    expect(globals).not.toMatch(/ds-b\.css/);
    expect(globals).not.toMatch(/ds-c\.css/);
  });

  it('resolve.ts declares DS_COOKIE_NAME and dsStylesheetPath theme prefix', () => {
    const source = readFileSync(join(ROOT, 'src', 'shared', 'theme', 'ds', 'resolve.ts'), 'utf8');
    expect(source).toMatch(/DS_COOKIE_NAME\s*=\s*['"]pf-ui-ds['"]/);
    expect(source).toMatch(/function\s+dsStylesheetPath/);
    expect(source).toContain('/theme/ds/');
  });

  it('resolveProductDs returns off when the flag is off or cookie is invalid', () => {
    expect(resolveProductDs('c', false)).toBe('off');
    expect(resolveProductDs('a', false)).toBe('off');
    expect(resolveProductDs('nonsense', true)).toBe('off');
    expect(resolveProductDs(null, true)).toBe('off');
    expect(dsStylesheetPath('off')).toBeNull();
    expect(dsStylesheetPath('a')).toBe('/theme/ds/a.css');
  });
});