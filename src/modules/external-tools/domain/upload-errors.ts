/** Hebrew copy for the browser upload path. Keys match dispatch / persist error codes. */

const COMPLETE_ERRORS: Record<string, string> = {
  content_conflict: 'הקובץ כבר נשמר עם תוכן אחר. לא דורסים אובייקט קיים.',
  bytes_missing: 'תוכן הקובץ חסר באחסון. נסו להעלות שוב.',
  hash_mismatch: 'בדיקת השלמות נכשלה. ה-SHA256 אינו תואם.',
  checksum: 'בדיקת השלמות נכשלה. ה-SHA256 אינו תואם.',
  part_missing: 'חסר חלק מההעלאה. נסו שוב.',
  part_gap: 'חלקי ההעלאה אינם רציפים. נסו שוב.',
  part_overlap: 'חלקי ההעלאה חופפים. נסו שוב.',
  storage_unavailable: 'האחסון אינו זמין כרגע. נסו שוב בעוד רגע.',
  result_persist_failed: 'שמירת התוצאה נכשלה. נסו שוב.',
  no_drawings: 'לא נמצאו תוכניות לניתוח. קבצי CTB וקבצים נלווים אינם נספרים כתוכניות.',
  files_unlocked: 'יש לסיים את העלאת כל הקבצים לפני הניתוח.',
};

export function completeUploadErrorMessage(errorCode: string | undefined, httpStatus: number): string {
  const mapped = errorCode ? COMPLETE_ERRORS[errorCode] : undefined;
  if (mapped) return mapped;
  if (httpStatus === 503) return COMPLETE_ERRORS.storage_unavailable ?? 'האחסון אינו זמין כרגע. נסו שוב בעוד רגע.';
  if (httpStatus === 409) return COMPLETE_ERRORS.content_conflict ?? 'הקובץ כבר נשמר עם תוכן אחר. לא דורסים אובייקט קיים.';
  return 'אימות הקובץ נכשל. נסו להעלות שוב.';
}
