/**
 * @vitest-environment node
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function listTsFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) listTsFiles(abs, out);
    else if (abs.endsWith('.ts') || abs.endsWith('.tsx')) out.push(abs);
  }
  return out;
}

describe('DsPicker mount policy (owner + flag)', () => {
  it('ships DsPicker in the product DS module', () => {
    const pickerPath = join(ROOT, 'src', 'shared', 'theme', 'ds', 'ds-picker.tsx');
    expect(existsSync(pickerPath)).toBe(true);
    const source = readFileSync(pickerPath, 'utf8');
    expect(source).toMatch(/export function DsPicker/);
  });

  it('main app shell enables the picker only for owners when the flag is on', () => {
    const source = readFileSync(join(ROOT, 'src', 'components', 'shell', 'app-shell.tsx'), 'utf8');
    expect(source).toContain("isDsFlagEnabled()");
    expect(source).toContain("shell.roleKeys.includes('owner')");
    expect(source).toMatch(
      /showDsPicker\s*=\s*isDsFlagEnabled\(\)\s*&&\s*shell\.roleKeys\.includes\('owner'\)/,
    );
    expect(source).toContain('showDsPicker={showDsPicker}');
  });

  it('employee and contractor route trees do not import ds-picker', () => {
    const scanRoots = [
      join(ROOT, 'src', 'app', '[locale]', 'employee'),
      join(ROOT, 'src', 'app', '[locale]', 'contractor'),
    ];
    const offenders: string[] = [];
    for (const root of scanRoots) {
      if (!existsSync(root)) continue;
      for (const file of listTsFiles(root)) {
        const source = readFileSync(file, 'utf8');
        if (source.includes('ds-picker') || source.includes('DsPicker')) {
          offenders.push(file.replaceAll('\\', '/').replace(`${ROOT}/`, ''));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});