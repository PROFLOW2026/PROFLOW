/** Server gate for browse, collect and download. Independent of the hidden button. */
export function serverCloudAccessDenied(input: {
  readonly hasToolPermission: boolean;
  readonly hasDocumentsRead: boolean;
  readonly isEmployee: boolean;
  readonly documentsReadScope: string | null;
}): 'tools' | 'documents.read' | null {
  if (!input.hasToolPermission) return 'tools';
  if (!input.hasDocumentsRead) return 'documents.read';
  if (input.isEmployee && input.documentsReadScope !== 'all_organization') return 'documents.read';
  return null;
}

export function canBrowseExternalToolsCloud(input: {
  readonly storageConfigured: boolean;
  readonly hasDocumentsRead: boolean;
  readonly isEmployee: boolean;
  readonly documentsReadScope: string | null;
  readonly isContractor: boolean;
}): boolean {
  if (input.isContractor) return false;
  if (!input.storageConfigured || !input.hasDocumentsRead) return false;
  if (input.isEmployee) return input.documentsReadScope === 'all_organization';
  return true;
}

export function cloudTreeErrorMessage(reason: string): string {
  switch (reason) {
    case 'file_count':
      return 'יש יותר מ-32 קבצי שרטוט בתיקייה. לא נפתח חלקית.';
    case 'depth':
      return 'עומק התיקייה גדול מ-8. לא נפתח חלקית.';
    case 'size':
      return 'גודל התיקייה חורג מהמגבלה. לא נפתח חלקית.';
    case 'incomplete':
      return 'רשימת התיקייה אצל הספק לא הושלמה. לא נפתח חלקית.';
    case 'empty':
      return 'לא נמצאו קבצי שרטוט בתיקייה.';
    case 'not_drawing':
      return 'הקובץ שנבחר אינו קובץ שרטוט.';
    default:
      return 'פתיחה מהענן נכשלה.';
  }
}
