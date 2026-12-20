import { describe, expect, it } from 'vitest';
import {
  attentionCountFromParts,
  badgeChannelName,
  badgeFreshness,
  badgeScopesMatch,
  earliestValidUntil,
  nextBadgePollDelay,
  nextRetryDelayMs,
  profileWriteNeeded,
  readableSourceFamilies,
  shellAttentionCount,
  NOTIFICATION_SOURCE_FAMILIES,
} from '@/modules/notifications/domain/badge-sync';
import { notificationFamiliesForAudit } from '@/modules/notifications/domain/badge-audit-families';
import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('notification badge sync rules', () => {
  it('does not show a stale merged count when nothing is persisted', () => {
    expect(attentionCountFromParts({ persistedVisible: 0, ccCount: 0 })).toBe(0);
  });

  it('adds a new persisted row on top of a fresh command center count', () => {
    expect(attentionCountFromParts({ persistedVisible: 1, ccCount: 2 })).toBe(3);
  });

  it('does not subtract a replaced key twice after the row leaves the live count', () => {
    expect(attentionCountFromParts({ persistedVisible: 0, ccCount: 1 })).toBe(1);
  });

  it('drops an expired persisted row without waiting for midnight', () => {
    const now = new Date('2026-12-07T13:00:00.000Z');
    const until = earliestValidUntil({
      now,
      timeZone: 'Asia/Jerusalem',
      expiresAt: [new Date('2026-12-07T13:00:00.000Z')],
      snoozedUntil: [],
      recurringCreatedAt: [],
      collectorBoundaries: [],
    });
    expect(until.getTime()).toBeGreaterThan(now.getTime());
    expect(until.toISOString().startsWith('2026-12-07T22:00:00') || until.getUTCHours() !== 13).toBe(true);
  });

  it('returns a snoozed command center item at 12:00 UTC, before local midnight', () => {
    const now = new Date('2026-12-07T09:00:00.000Z');
    const snooze = new Date('2026-12-07T12:00:00.000Z');
    const until = earliestValidUntil({
      now,
      timeZone: 'Asia/Jerusalem',
      expiresAt: [],
      snoozedUntil: [snooze],
      recurringCreatedAt: [],
      collectorBoundaries: [],
    });
    expect(until.toISOString()).toBe(snooze.toISOString());
  });

  it('keeps a today item fresh until the organization midnight', () => {
    const now = new Date('2026-12-07T10:00:00.000Z');
    const until = earliestValidUntil({
      now,
      timeZone: 'Asia/Jerusalem',
      expiresAt: [],
      snoozedUntil: [],
      recurringCreatedAt: [],
      collectorBoundaries: [],
    });
    const midnight = earliestValidUntil({
      now,
      timeZone: 'Asia/Jerusalem',
      expiresAt: [],
      snoozedUntil: [],
      recurringCreatedAt: [],
      collectorBoundaries: [],
    });
    expect(until.toISOString()).toBe(midnight.toISOString());
    expect(until.getTime()).toBeGreaterThan(now.getTime());
  });

  it('treats an empty stored list with valid_until as fresh and a missing valid_until as missing', () => {
    const now = new Date('2026-12-07T10:00:00.000Z');
    const base = {
      fingerprint: 'a',
      storedFingerprint: 'a',
      readableFamilies: ['finance_ar'],
      storedEpochs: { finance_ar: 1 },
      watermarks: { finance_ar: 1 },
      dirtyFamilies: [],
      nextRetryAt: null,
      now,
    };
    expect(badgeFreshness({ ...base, validUntil: new Date('2026-12-07T22:00:00.000Z') })).toBe('fresh');
    expect(badgeFreshness({ ...base, validUntil: null })).toBe('missing');
  });

  it('stales the row when a readable family epoch or the permission fingerprint changes', () => {
    const now = new Date('2026-12-07T10:00:00.000Z');
    const base = {
      validUntil: new Date('2026-12-07T22:00:00.000Z'),
      fingerprint: 'billing.read',
      storedFingerprint: 'billing.read',
      readableFamilies: ['finance_ar'],
      storedEpochs: { finance_ar: 1 },
      watermarks: { finance_ar: 2 },
      dirtyFamilies: [],
      nextRetryAt: null,
      now,
    };
    expect(badgeFreshness(base)).toBe('stale');
    expect(
      badgeFreshness({
        ...base,
        watermarks: { finance_ar: 1 },
        fingerprint: 'billing.read\nprojects.read',
      }),
    ).toBe('stale');
    expect(
      readableSourceFamilies(new Set(['attendance.self'])),
    ).toContain('attendance');
    expect(readableSourceFamilies(new Set(['tasks.comment']))).not.toContain('tasks');
  });

  it('backs off a failed collect and does not report a failed dirty mark to the client', () => {
    expect(nextRetryDelayMs(1)).toBe(30_000);
    expect(nextRetryDelayMs(2)).toBe(60_000);
    expect(nextRetryDelayMs(10)).toBe(15 * 60_000);
    const now = new Date('2026-12-07T10:00:00.000Z');
    expect(
      badgeFreshness({
        validUntil: new Date('2026-12-07T09:00:00.000Z'),
        fingerprint: 'a',
        storedFingerprint: 'a',
        readableFamilies: [],
        storedEpochs: {},
        watermarks: {},
        dirtyFamilies: [],
        nextRetryAt: new Date('2026-12-07T10:00:30.000Z'),
        now,
      }),
    ).toBe('backoff');
    expect(
      badgeFreshness({
        validUntil: null,
        fingerprint: 'a',
        storedFingerprint: 'a',
        readableFamilies: ['finance_ar'],
        storedEpochs: { finance_ar: 1 },
        watermarks: { finance_ar: 4 },
        dirtyFamilies: ['finance_ar'],
        nextRetryAt: new Date('2026-12-07T10:00:30.000Z'),
        now,
      }),
    ).toBe('backoff');
    expect(
      badgeFreshness({
        validUntil: null,
        fingerprint: 'billing.read',
        storedFingerprint: 'billing.read\nprojects.read',
        readableFamilies: ['finance_ar'],
        storedEpochs: { finance_ar: 1 },
        watermarks: { finance_ar: 4 },
        dirtyFamilies: [],
        nextRetryAt: new Date('2026-12-07T10:00:30.000Z'),
        now,
      }),
    ).toBe('stale');
  });

  it('does not write an existing profile when the email already matches', () => {
    expect(profileWriteNeeded({ email: 'owner@example.test' }, 'owner@example.test')).toBe(false);
    expect(profileWriteNeeded({ email: 'old@example.test' }, 'new@example.test')).toBe(true);
    expect(profileWriteNeeded(null, 'new@example.test')).toBe(true);
  });

  it('shares a poll only for the same user and organization', () => {
    expect(badgeChannelName('org-a', 'user-1')).toBe('pf-badge:org-a:user-1');
    expect(badgeScopesMatch(
      { organizationId: 'org-a', userId: 'user-1' },
      { organizationId: 'org-a', userId: 'user-1' },
    )).toBe(true);
    expect(badgeScopesMatch(
      { organizationId: 'org-a', userId: 'user-1' },
      { organizationId: 'org-b', userId: 'user-1' },
    )).toBe(false);
    expect(nextBadgePollDelay(1_000, 1_000)).toBe(90_000);
    expect(nextBadgePollDelay(1_000, 91_000)).toBe(0);
    expect(nextBadgePollDelay(1_000, 50_000)).toBe(41_000);
  });

  it('does not bump a family from a task comment', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src/modules/tasks/application/notify-task-comment.ts'),
      'utf8',
    );
    expect(source).toContain('emitNotification');
    expect(source).not.toContain('noteNotificationSourceFamily');
    expect(notificationFamiliesForAudit('payment.recorded')).toEqual(['finance_ar']);
    expect(notificationFamiliesForAudit('ap.payment_recorded')).toEqual(['finance_ap']);
    expect(notificationFamiliesForAudit('vendor.created')).toEqual(['finance_ap']);
    expect(notificationFamiliesForAudit('vendor.archived')).toEqual(['finance_ap']);
    expect(notificationFamiliesForAudit('vendor_contact.deleted')).toEqual([]);
    expect(notificationFamiliesForAudit('attendance.clocked')).toEqual(['attendance']);
    expect(notificationFamiliesForAudit('expense.finalized')).toEqual(['expenses', 'projects_budget']);
    expect(notificationFamiliesForAudit('private_work.recorded')).toEqual(['finance_ar']);
    expect(notificationFamiliesForAudit('change_order.created')).toEqual(['projects_budget']);
    expect(notificationFamiliesForAudit('business_profitability.allocation_mode_saved')).toEqual([
      'projects_budget',
    ]);
    expect(notificationFamiliesForAudit('collab_comment.posted')).toEqual([]);
    const activity = readFileSync(
      path.join(process.cwd(), 'src/modules/tasks/data/tasks.repository.ts'),
      'utf8',
    );
    expect(activity).toContain("input.eventType !== 'comment_added'");
    const audit = readFileSync(path.join(process.cwd(), 'src/shared/audit/index.ts'), 'utf8');
    expect(audit).toContain('notificationFamiliesForAudit');
  });

  it('covers every source family from a business write', () => {
    const covered = new Set(
      [
        'payment.recorded',
        'ap.bill_created',
        'attendance.event_replaced',
        'timesheet.approved',
        'employee_month_cost.actual_corrected',
        'expense.created',
        'payroll.payment_confirmed',
        'budget.revised',
        'approval_request.submitted',
        'compliance.artifact_updated',
        'maintenance_record.updated',
        'boq_progress.approved',
        'quick_capture.processing_failed',
        'punch_list_item.updated',
        'closeout.closed',
        'automation_rule.ran',
        'communication.failed',
        'storage.file_uploaded',
        'statutory_document.manually_linked',
        'milestone.updated',
        'defect.created',
        'subcontract_claim.ap_bill_drafted',
      ].flatMap((action) => notificationFamiliesForAudit(action)),
    );
    covered.add('item_state');
    covered.add('planning');
    covered.add('ocr');
    covered.add('tasks');
    for (const family of NOTIFICATION_SOURCE_FAMILIES) {
      expect(covered.has(family), family).toBe(true);
    }
    expect(notificationFamiliesForAudit('subcontract_claim.ap_bill_drafted')).toEqual([
      'finance_ap',
      'dg',
    ]);
  });

  it('does not hide persisted rows behind a stale replacement list', () => {
    expect(
      shellAttentionCount({
        freshness: 'stale',
        persistedVisible: 0,
        persistedRaw: 2,
        ccCount: 5,
      }),
    ).toBe(2);
    expect(
      shellAttentionCount({
        freshness: 'missing',
        persistedVisible: 0,
        persistedRaw: 1,
        ccCount: 0,
      }),
    ).toBe(1);
    expect(
      shellAttentionCount({
        freshness: 'fresh',
        persistedVisible: 1,
        persistedRaw: 2,
        ccCount: 3,
      }),
    ).toBe(4);
  });

  it('treats a project-access change as stale', () => {
    const now = new Date('2026-12-07T10:00:00.000Z');
    const base = {
      validUntil: new Date('2026-12-08T00:00:00.000Z'),
      fingerprint: 'billing.read',
      storedFingerprint: 'billing.read',
      readableFamilies: ['finance_ar'],
      storedEpochs: { finance_ar: 1 },
      watermarks: { finance_ar: 1 },
      dirtyFamilies: [],
      nextRetryAt: null,
      now,
    };
    expect(badgeFreshness({ ...base, accessScope: 'selected|p1:read|', storedAccessScope: 'selected||' })).toBe(
      'stale',
    );
    expect(badgeFreshness({ ...base, accessScope: 'selected||', storedAccessScope: 'selected||' })).toBe(
      'fresh',
    );
  });

  it('keeps the badge poll at 90 seconds', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src/modules/notifications/ui/notification-bell.tsx'),
      'utf8',
    );
    expect(source).toContain('const BADGE_REFRESH_MS = 90_000');
    expect(source).not.toContain('supabase.channel');
    expect(source).not.toContain('setInterval(tick, 30');
  });
});
