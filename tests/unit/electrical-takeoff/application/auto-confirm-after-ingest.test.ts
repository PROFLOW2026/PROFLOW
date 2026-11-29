import { describe, expect, it } from 'vitest';

import { persistAutoConfirmsAfterIngest } from '@/modules/electrical-takeoff/application/auto-confirm-after-ingest';
import { TAKEOFF_CONTRACT_VERSION, type WorkerResult } from '@/modules/electrical-takeoff/domain/contracts';

const result = {
  contractVersion: TAKEOFF_CONTRACT_VERSION,
  jobId: 'job-1',
  status: 'succeeded',
  startedAtIso: '2026-11-28T00:00:00.000Z',
  finishedAtIso: '2026-11-28T00:01:00.000Z',
  engineVersions: {},
  sheets: [],
  detections: [],
  legend: [],
  linear: [],
  warnings: [],
  errors: [],
  stats: {},
} satisfies WorkerResult;

describe('persistAutoConfirmsAfterIngest', () => {
  it('does not touch the database when TAKEOFF_AUTO_CONFIRM is unset', async () => {
    const db = {
      select() {
        throw new Error('database must not run when the write gate is off');
      },
    };
    await expect(
      persistAutoConfirmsAfterIngest(db as never, {
        organizationId: 'org-1',
        projectId: 'project-1',
        analysisId: 'analysis-1',
        jobId: 'job-1',
        result,
      }),
    ).resolves.toEqual({ written: 0 });
  });
});
