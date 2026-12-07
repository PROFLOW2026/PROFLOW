/** A real failure ends the spinner. A successful collect finishes well inside this. */
export const NOTIFICATION_INBOX_DEADLINE_MS = 90_000;

export async function withNotificationInboxDeadline<T>(
  work: Promise<T>,
  ms: number = NOTIFICATION_INBOX_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('notification-inbox-deadline')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
