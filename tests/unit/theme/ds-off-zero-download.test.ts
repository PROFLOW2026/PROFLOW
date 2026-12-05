import { describe, expect, it } from 'vitest';
import { dsStylesheetPath, isDsFlagEnabled, resolveProductDs } from '@/shared/theme/ds/resolve';

describe('ds off does not request a stylesheet', () => {
  it('returns no path when the flag is empty', () => {
    expect(isDsFlagEnabled('')).toBe(false);
    expect(isDsFlagEnabled(undefined)).toBe(false);
    expect(dsStylesheetPath(resolveProductDs('a', false))).toBeNull();
  });

  it('returns a path only for an active design', () => {
    expect(dsStylesheetPath(resolveProductDs('b', true))).toBe('/theme/ds/b.css');
    expect(dsStylesheetPath('off')).toBeNull();
  });
});
