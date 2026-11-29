import { afterEach, describe, expect, it } from 'vitest';

import { resolveTakeoffWorkerFileOrigin } from '@/modules/electrical-takeoff/application/export-download';

describe('resolveTakeoffWorkerFileOrigin', () => {
  const keys = ['TAKEOFF_WORKER_FILE_ORIGIN', 'TAKEOFF_EXPORT_ORIGIN', 'APP_URL', 'NEXT_PUBLIC_APP_URL'] as const;

  afterEach(() => {
    for (const k of keys) delete process.env[k];
  });

  it('prefers TAKEOFF_WORKER_FILE_ORIGIN over baked public URL', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'http://127.0.0.1:3000';
    process.env.TAKEOFF_WORKER_FILE_ORIGIN = 'http://127.0.0.1:3100';
    expect(resolveTakeoffWorkerFileOrigin()).toBe('http://127.0.0.1:3100');
  });

  it('strips trailing slash', () => {
    process.env.TAKEOFF_EXPORT_ORIGIN = 'http://127.0.0.1:3100/';
    expect(resolveTakeoffWorkerFileOrigin()).toBe('http://127.0.0.1:3100');
  });
});