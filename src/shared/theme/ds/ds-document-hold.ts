/**
 * While the public marketing page is mounted, product DS must not paint the document.
 * The cookie and in-app preference stay as the user set them.
 */
let holds = 0;
const listeners = new Set<() => void>();

export function isMarketingDsHeld(): boolean {
  return holds > 0;
}

export function holdMarketingDs(): () => void {
  holds += 1;
  for (const listener of listeners) listener();
  return () => {
    holds = Math.max(0, holds - 1);
    for (const listener of listeners) listener();
  };
}

export function subscribeMarketingDsHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
