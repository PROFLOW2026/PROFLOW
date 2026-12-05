import { describe, expect, it } from 'vitest';
import { dsStylesheetPath } from '@/shared/theme/ds/resolve';

describe('dsStylesheetPath', () => {
  it('returns null for off so the document does not download a DS sheet', () => {
    expect(dsStylesheetPath('off')).toBeNull();
  });

  it('returns theme routes for active designs only', () => {
    expect(dsStylesheetPath('a')).toBe('/theme/ds/a');
    expect(dsStylesheetPath('b')).toBe('/theme/ds/b');
    expect(dsStylesheetPath('c')).toBe('/theme/ds/c');
  });
});