export type Presence = 'not_applicable' | 'absent' | 'unreadable' | 'present';

export function resolveAttrPresence(input: {
  readonly attribsExpected: boolean;
  readonly attribsExtracted: boolean;
  readonly attribsUnreadable: boolean;
}): Presence {
  if (input.attribsUnreadable) return 'unreadable';
  if (input.attribsExtracted) return 'present';
  if (input.attribsExpected) return 'absent';
  return 'not_applicable';
}

export function resolveDynamicPresence(input: {
  readonly isDynamic: boolean;
  readonly visibilityResolved: boolean;
  readonly xdataMissing: boolean;
}): Presence {
  if (!input.isDynamic) return 'not_applicable';
  if (input.xdataMissing || !input.visibilityResolved) return 'unreadable';
  return 'present';
}

/** Empty fingerprint is allowed when presence is not_applicable (plain block). */
export function mayVerifyWithEmptyFingerprint(attr: Presence, dynamic: Presence): boolean {
  if (attr === 'unreadable' || dynamic === 'unreadable') return false;
  return true;
}
