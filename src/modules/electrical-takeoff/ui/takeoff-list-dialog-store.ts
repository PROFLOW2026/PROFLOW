import { useSyncExternalStore } from 'react';
import type { TakeoffListDialog } from './takeoff-list-dialog';

const STORAGE_KEY = 'pf.takeoff.dialog';
const EVENT = 'pf-takeoff-dialog';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

function readStored(): TakeoffListDialog | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    return stored === 'new' || stored === 'library' ? stored : null;
  } catch {
    return null;
  }
}

export function writeTakeoffListDialog(value: TakeoffListDialog | null): void {
  if (typeof sessionStorage === 'undefined') return;
  if (value) sessionStorage.setItem(STORAGE_KEY, value);
  else sessionStorage.removeItem(STORAGE_KEY);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

export function useTakeoffListDialog(initial: TakeoffListDialog | null): TakeoffListDialog | null {
  return useSyncExternalStore(
    subscribe,
    () => readStored() ?? initial,
    () => initial,
  );
}
