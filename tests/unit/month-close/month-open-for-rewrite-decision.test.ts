import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors';
import { decideMonthOpenForRewrite } from '@/modules/month-close/application/manage-periods';
import { closedPeriodSourceRewriteError } from '@/modules/month-close/domain/period-state';
import { assertBusinessChangeAcknowledged } from '@/shared/business-change/assert-change-acknowledged';

describe('decideMonthOpenForRewrite', () => {
  it('proceeds for open months without acknowledgement', () => {
    expect(
      decideMonthOpenForRewrite({
        monthClosed: false,
        isOwner: false,
        changeAcknowledged: undefined,
      }),
    ).toBe('proceed');
  });

  it('rejects non-owners when the month is closed', () => {
    expect(
      decideMonthOpenForRewrite({
        monthClosed: true,
        isOwner: false,
        changeAcknowledged: true,
      }),
    ).toBe('reject-non-owner');
  });

  it('requires owner acknowledgement when the month is closed', () => {
    expect(
      decideMonthOpenForRewrite({
        monthClosed: true,
        isOwner: true,
        changeAcknowledged: undefined,
      }),
    ).toBe('reject-acknowledgement');
  });

  it('lets the owner proceed after acknowledgement', () => {
    expect(
      decideMonthOpenForRewrite({
        monthClosed: true,
        isOwner: true,
        changeAcknowledged: true,
      }),
    ).toBe('proceed');
  });
});

describe('closed-month rewrite errors', () => {
  it('maps non-owner rejection to the Hebrew closed-period key', () => {
    expect(closedPeriodSourceRewriteError().messageKey).toBe(
      'monthClose.errors.useCorrectionNotRewrite',
    );
  });

  it('maps missing acknowledgement to confirm-required validation', () => {
    expect(() => assertBusinessChangeAcknowledged(undefined, 'errors.confirmRequired')).toThrow(
      ValidationError,
    );
  });
});