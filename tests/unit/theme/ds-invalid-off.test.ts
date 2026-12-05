import { describe, expect, it } from 'vitest';
import { resolveProductDs } from '@/shared/theme/ds/resolve';

describe('invalid ds falls back to off', () => {
  it('rejects unknown cookies even when the flag is on', () => {
    expect(resolveProductDs('v9', true)).toBe('off');
    expect(resolveProductDs('premium', true)).toBe('off');
    expect(resolveProductDs('', true)).toBe('off');
    expect(resolveProductDs(null, true)).toBe('off');
  });

  it('accepts a, b, and c only while the flag is on', () => {
    expect(resolveProductDs('a', true)).toBe('a');
    expect(resolveProductDs('c', true)).toBe('c');
    expect(resolveProductDs('a', false)).toBe('off');
  });
});
