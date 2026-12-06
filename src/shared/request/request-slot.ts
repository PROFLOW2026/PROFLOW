import { cache } from 'react';

/**
 * One in-flight promise per key for the current server request.
 * Not a cross-request cache: React `cache()` dies with the request.
 * Outside a request the slot is skipped and `load` runs directly.
 */
export function createRequestSlot<T>(): (
  key: string,
  load: () => Promise<T>,
) => Promise<T> {
  const slots = cache(() => new Map<string, Promise<T>>());

  return function shareRequestSlot(key: string, load: () => Promise<T>): Promise<T> {
    let map: Map<string, Promise<T>>;
    try {
      map = slots();
    } catch {
      return load();
    }

    const existing = map.get(key);
    if (existing) return existing;

    let start!: () => void;
    const pending = new Promise<T>((resolve, reject) => {
      start = () => {
        load().then(resolve, (error: unknown) => {
          if (map.get(key) === pending) map.delete(key);
          reject(error);
        });
      };
    });
    map.set(key, pending);
    start();
    return pending;
  };
}
