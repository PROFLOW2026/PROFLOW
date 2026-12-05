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

const GATED_STYLE_FILES: ReadonlyArray<{
  file: string;
  selectorRe: RegExp;
  label: string;
}> = [
  { file: 'modern.css', selectorRe: /\[data-pf-style='modern'\]/g, label: "data-pf-style='modern'" },
  { file: 'modern-hooks.css', selectorRe: /\[data-pf-style='modern'\]/g, label: "data-pf-style='modern'" },
  { file: 'premium.css', selectorRe: /\[data-pf-style='premium'\]/g, label: "data-pf-style='premium'" },
  { file: 'premium-hooks.css', selectorRe: /\[data-pf-style='premium'\]/g, label: "data-pf-style='premium'" },
  { file: 'tokens-structure.css', selectorRe: /\[data-pf-style='modern'\]|\[data-pf-style='premium'\]/g, label: 'modern or premium' },
  { file: 'design-v9.css', selectorRe: /\[data-pf-design='v9'\]/g, label: "data-pf-design='v9'" },
  { file: 'design-v10.css', selectorRe: /\[data-pf-design='v10'\]/g, label: "data-pf-design='v10'" },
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

describe('design-system CSS isolation gates', () => {
  for (const { file, selectorRe, label } of GATED_STYLE_FILES) {
    it(`${file}: every [${label}] occurrence is DS-gated`, () => {
      const relPath = `src/shared/theme/styles/${file}`;
      const abs = join(STYLES_DIR, file);
      const content = readFileSync(abs, 'utf8');
      const failures = findMissingDsGates(content, selectorRe, relPath);
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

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