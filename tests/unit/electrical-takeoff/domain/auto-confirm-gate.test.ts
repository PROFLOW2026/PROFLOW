import { describe, expect, it } from 'vitest';

import { isAutoConfirmWriteEnabled } from '@/modules/electrical-takeoff/domain/auto-confirm-gate';

describe('isAutoConfirmWriteEnabled', () => {
  it('stays off in production even when the flag is set', () => {
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
      }),
    ).toBe(false);
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'test', VERCEL_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
      }),
    ).toBe(false);
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: 'true' },
        vercelEnv: 'production',
      }),
    ).toBe(false);
  });

  it('stays off when TAKEOFF_AUTO_CONFIRM is missing or not an exact enable token', () => {
    expect(isAutoConfirmWriteEnabled({ env: { NODE_ENV: 'test' } })).toBe(false);
    expect(isAutoConfirmWriteEnabled({ env: { NODE_ENV: 'development', TAKEOFF_AUTO_CONFIRM: '0' } })).toBe(false);
    expect(isAutoConfirmWriteEnabled({ env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: 'TRUE' } })).toBe(false);
    expect(isAutoConfirmWriteEnabled({ env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: 'yes' } })).toBe(false);
    expect(isAutoConfirmWriteEnabled({})).toBe(false);
  });

  it('stays off in full-check mode even when the flag is on', () => {
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: true,
        vercelEnv: 'preview',
      }),
    ).toBe(false);
  });

  it('turns on only for 1 or true outside production and full-check mode', () => {
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: false,
        vercelEnv: 'preview',
      }),
    ).toBe(true);
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'development', TAKEOFF_AUTO_CONFIRM: 'true' },
        vercelEnv: 'development',
      }),
    ).toBe(true);
  });
});
