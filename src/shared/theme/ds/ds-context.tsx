'use client';

import { createContext, useContext } from 'react';
import type { DsPreference } from './resolve';

export type DsContextValue = {
  ds: DsPreference;
  setDs: (next: DsPreference) => void;
};

export const DsPreferenceContext = createContext<DsContextValue | null>(null);

export function useDs(): DsContextValue {
  const value = useContext(DsPreferenceContext);
  if (!value) return { ds: 'off', setDs: () => {} };
  return value;
}
