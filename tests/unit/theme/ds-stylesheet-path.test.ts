import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dsStylesheetPath } from '@/shared/theme/ds/resolve';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

describe('dsStylesheetPath', () => {
  it('returns null for off so the document does not download a DS sheet', () => {
    expect(dsStylesheetPath('off')).toBeNull();
  });

  it('returns static public sheet paths for active designs only', () => {
    expect(dsStylesheetPath('a')).toBe('/theme/ds/a.css');
    expect(dsStylesheetPath('b')).toBe('/theme/ds/b.css');
    expect(dsStylesheetPath('c')).toBe('/theme/ds/c.css');
  });

  it('keeps public/theme/ds sheets byte-identical to src/shared/theme/ds sources', () => {
    for (const id of ['a', 'b', 'c'] as const) {
      const source = fs.readFileSync(path.join(REPO_ROOT, `src/shared/theme/ds/ds-${id}.css`), 'utf8');
      const published = fs.readFileSync(path.join(REPO_ROOT, `public/theme/ds/${id}.css`), 'utf8');
      expect(published).toBe(source);
    }
  });
});