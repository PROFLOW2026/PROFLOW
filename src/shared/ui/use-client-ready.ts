import { useSyncExternalStore } from 'react';

/** True only after client hydration. SSR and the first server snapshot stay false. */
export function useClientReady(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
}
