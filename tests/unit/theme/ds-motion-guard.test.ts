/**
 * @vitest-environment node
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MOTION_GUARD_PATH = join(
  process.cwd(),
  'src',
  'shared',
  'theme',
  'ds',
  'motion-c',
  'motion-c-guard.ts',
);

describe('shouldRunMotionC', () => {
  it('motion guard module present', () => {
    expect(existsSync(MOTION_GUARD_PATH)).toBe(true);
  });

  it('truth table: only ds c without reduced motion runs decorative motion', async () => {
    const { shouldRunMotionC } = await import('@/shared/theme/ds/motion-c/motion-c-guard');

    expect(shouldRunMotionC('c', false)).toBe(true);

    expect(shouldRunMotionC('off', false)).toBe(false);
    expect(shouldRunMotionC('a', false)).toBe(false);
    expect(shouldRunMotionC('b', false)).toBe(false);
    expect(shouldRunMotionC(undefined, false)).toBe(false);

    expect(shouldRunMotionC('c', true)).toBe(false);
    expect(shouldRunMotionC('a', true)).toBe(false);
    expect(shouldRunMotionC('off', true)).toBe(false);
  });
});