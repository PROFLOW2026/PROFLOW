import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '@/shared/db/types';

const bumpNotificationWatermark = vi.hoisted(() => vi.fn());
const markNotificationWatermarkDirty = vi.hoisted(() => vi.fn());

vi.mock('@/modules/notifications/data/badge-sync.repository', () => ({
  bumpNotificationWatermark,
  markNotificationWatermarkDirty,
}));

const withUserContext = vi.hoisted(() =>
  vi.fn(async (_userId: string, fn: (db: DbExecutor) => Promise<void>) => fn({} as DbExecutor)),
);

vi.mock('@/shared/db/client', () => ({
  withUserContext,
}));

import {
  flushNotificationWatermarkRepairs,
  noteNotificationSourceFamily,
  runNotificationRepairScope,
  type WatermarkRepair,
} from '@/modules/notifications/application/badge-watermark';

describe('notification watermark repairs', () => {
  let db: DbExecutor;

  beforeEach(() => {
    db = {} as DbExecutor;
    bumpNotificationWatermark.mockReset();
    markNotificationWatermarkDirty.mockReset();
  });

  it('bumps one family once for one business action', async () => {
    bumpNotificationWatermark.mockResolvedValue(undefined);
    const pending: WatermarkRepair[] = [];
    await runNotificationRepairScope(pending, async () => {
      await noteNotificationSourceFamily(db, 'org-1', 'tasks');
      await noteNotificationSourceFamily(db, 'org-1', 'tasks');
      await noteNotificationSourceFamily(db, 'org-1', 'finance_ar');
    });
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(2);
    expect(pending).toEqual([]);
  });

  it('bumps the same family again in a later transaction of the same request', async () => {
    bumpNotificationWatermark.mockResolvedValue(undefined);
    const pending: WatermarkRepair[] = [];
    const later = {} as DbExecutor;
    await runNotificationRepairScope(pending, async () => {
      await noteNotificationSourceFamily(db, 'org-1', 'tasks');
      await noteNotificationSourceFamily(later, 'org-1', 'tasks');
    });
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(2);
  });

  it('keeps the business action when the bump fails and retries only after commit', async () => {
    bumpNotificationWatermark.mockRejectedValue(new Error('savepoint closed'));
    const pending: WatermarkRepair[] = [];
    await expect(
      runNotificationRepairScope(pending, () =>
        noteNotificationSourceFamily(db, 'org-1', 'tasks'),
      ),
    ).resolves.toBeUndefined();
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(1);
    expect(markNotificationWatermarkDirty).not.toHaveBeenCalled();
    expect(pending).toEqual([{ organizationId: 'org-1', family: 'tasks' }]);
  });

  it('retries twice and then marks dirty when no request scope is open', async () => {
    bumpNotificationWatermark.mockRejectedValue(new Error('down'));
    markNotificationWatermarkDirty.mockResolvedValue(undefined);
    await expect(noteNotificationSourceFamily(db, 'org-1', 'ocr')).resolves.toBeUndefined();
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(3);
    expect(markNotificationWatermarkDirty).toHaveBeenCalledTimes(1);
  });

  it('runs the two later attempts from the post-commit flush', async () => {
    bumpNotificationWatermark.mockRejectedValue(new Error('savepoint closed'));
    markNotificationWatermarkDirty.mockResolvedValue(undefined);
    const pending: WatermarkRepair[] = [];
    await runNotificationRepairScope(pending, () =>
      noteNotificationSourceFamily(db, 'org-1', 'tasks'),
    );
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(1);
    expect(markNotificationWatermarkDirty).not.toHaveBeenCalled();
    await flushNotificationWatermarkRepairs('user-1', pending);
    expect(withUserContext).toHaveBeenCalledTimes(1);
    expect(bumpNotificationWatermark).toHaveBeenCalledTimes(3);
    expect(markNotificationWatermarkDirty).toHaveBeenCalledTimes(1);
  });
});
