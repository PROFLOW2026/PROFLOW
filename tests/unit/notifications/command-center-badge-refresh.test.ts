import { describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { DomainRuleError } from '@/shared/errors';

const noteNotificationSourceFamilyFromContext = vi.hoisted(() => vi.fn());
const upsertCommandCenterItemState = vi.hoisted(() => vi.fn());

vi.mock('@/modules/notifications/application/badge-watermark', () => ({
  noteNotificationSourceFamilyFromContext,
}));

vi.mock('@/modules/command-center/data/item-states.repository', () => ({
  upsertCommandCenterItemState,
}));

import { updateCommandCenterItemState } from '@/modules/command-center/application/update-item-state';

function actor(userId = 'actor-1'): OrgContext {
  return {
    userId,
    organizationId: 'org-1',
    membershipId: 'mem-1',
    organization: {
      id: 'org-1',
      name: 'Org',
      baseCurrency: 'ILS',
      timezone: 'Asia/Jerusalem',
      countryCode: 'IL',
      defaultLocale: 'he',
    },
    permissions: new Set([PERMISSIONS.COMMAND_CENTER_READ, PERMISSIONS.NOTIFICATIONS_READ]),
    roleKeys: ['office'],
    db: {} as DbExecutor,
    locale: 'he',
  };
}

describe('command center item state watermark', () => {
  it('bumps item_state after the acting user changes an item', async () => {
    noteNotificationSourceFamilyFromContext.mockReset();
    upsertCommandCenterItemState.mockReset();
    noteNotificationSourceFamilyFromContext.mockResolvedValue(undefined);
    upsertCommandCenterItemState.mockImplementation(async (_db: unknown, input: { userId?: string }) => ({
      id: 'state-1',
      ...input,
      createdAt: new Date('2026-11-08T00:00:00Z'),
      updatedAt: new Date('2026-11-08T00:00:00Z'),
    }));
    const context = actor('actor-1');

    const record = await updateCommandCenterItemState(context, {
      itemKey: 'open_approval:a1',
      sourceType: 'open_approval',
      sourceId: 'a1',
      state: 'dismissed',
    });

    expect(record.updatedByUserId).toBe('actor-1');
    expect(noteNotificationSourceFamilyFromContext).toHaveBeenCalledTimes(1);
    expect(noteNotificationSourceFamilyFromContext).toHaveBeenCalledWith(context, 'item_state');
  });

  it('keeps the state change when the watermark bump throws', async () => {
    noteNotificationSourceFamilyFromContext.mockReset();
    upsertCommandCenterItemState.mockReset();
    noteNotificationSourceFamilyFromContext.mockRejectedValue(
      Object.assign(new Error('permission denied'), { code: '42501' }),
    );
    upsertCommandCenterItemState.mockImplementation(async (_db: unknown, input: object) => ({
      id: 'state-2',
      ...input,
    }));

    const record = await updateCommandCenterItemState(actor(), {
      itemKey: 'open_approval:a1',
      sourceType: 'open_approval',
      sourceId: 'a1',
      state: 'handled',
    });

    expect(record.id).toBe('state-2');
  });

  it('does not bump when a financial dismiss is rejected', async () => {
    noteNotificationSourceFamilyFromContext.mockReset();
    upsertCommandCenterItemState.mockReset();

    await expect(
      updateCommandCenterItemState(actor(), {
        itemKey: 'overdue_ar:b1',
        sourceType: 'overdue_ar',
        sourceId: 'b1',
        state: 'dismissed',
      }),
    ).rejects.toBeInstanceOf(DomainRuleError);

    expect(upsertCommandCenterItemState).not.toHaveBeenCalled();
    expect(noteNotificationSourceFamilyFromContext).not.toHaveBeenCalled();
  });
});
