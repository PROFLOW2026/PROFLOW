export type TakeoffListDialog = 'new' | 'library';

export function parseTakeoffListDialog(raw: string | string[] | undefined): TakeoffListDialog | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === 'new' || value === 'library' ? value : null;
}
