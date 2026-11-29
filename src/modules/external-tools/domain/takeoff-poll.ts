import type { SessionStatus } from './session-rules';

export const EXTERNAL_TAKEOFF_POLL_LIMIT = 150;
export const EXTERNAL_TAKEOFF_POLL_MS = 2000;
export const EXTERNAL_TAKEOFF_REVIEW_RETRIES = 3;

const COMPLETE_MESSAGE = /^\s*הושלם/;

export type ExternalTakeoffPollDecision =
  | { action: 'wait' }
  | { action: 'try_review' }
  | { action: 'stop'; error: string; retry: boolean };

export function isWorkerCompleteMessage(message: string | null | undefined): boolean {
  return typeof message === 'string' && COMPLETE_MESSAGE.test(message);
}

export function sessionDisplayMessage(input: {
  status: SessionStatus | string;
  message: string | null;
}): string | null {
  if (input.status === 'failed') {
    if (input.message && !isWorkerCompleteMessage(input.message)) return input.message;
    return 'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.';
  }
  if (input.status === 'expired') return 'תוקף הסשן פג. אפשר להתחיל ניתוח חדש.';
  if (isWorkerCompleteMessage(input.message) && input.status !== 'ready' && input.status !== 'reviewed') {
    return 'הניתוח רץ. הסקירה נפתחת כשהתוצאה נשמרת.';
  }
  return input.message;
}

export function failedAnalysisMessage(payload: unknown): string {
  if (payload && typeof payload === 'object') {
    const errors = (payload as { errors?: unknown }).errors;
    if (Array.isArray(errors)) {
      const first = errors.find((row) => row && typeof row === 'object') as { code?: unknown; message?: unknown } | undefined;
      if (first?.code === 'download_failed') {
        return 'הקובץ לא הגיע לניתוח. אפשר לנסות שוב.';
      }
      if (typeof first?.message === 'string' && first.message.trim()) {
        return 'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.';
      }
    }
  }
  return 'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.';
}

export function decideExternalTakeoffPoll(input: {
  httpStatus: number;
  status?: string | null;
  message?: string | null;
  reviewError?: string | null;
}): ExternalTakeoffPollDecision {
  if (input.httpStatus === 410 || input.status === 'expired' || input.status === 'cancelled' || input.status === 'purged') {
    return { action: 'stop', error: 'תוקף הסשן פג. אפשר להתחיל ניתוח חדש.', retry: true };
  }
  if (input.reviewError === 'analysis_failed' || input.status === 'failed') {
    return {
      action: 'stop',
      error: sessionDisplayMessage({ status: 'failed', message: input.message ?? null }) ?? 'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.',
      retry: true,
    };
  }
  if (input.reviewError === 'result_unreadable') {
    return { action: 'stop', error: 'התוצאה לא נשמרה. אפשר לנסות שוב.', retry: true };
  }
  if (input.status === 'ready' || input.status === 'reviewed') {
    return { action: 'try_review' };
  }
  if (input.httpStatus >= 500) {
    return { action: 'stop', error: 'שמירת הקבצים נכשלה. אפשר לנסות שוב.', retry: true };
  }
  return { action: 'wait' };
}
