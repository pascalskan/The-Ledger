import { RateLimitedError } from "../errors/platform-errors";

// PA6a-09: the portal's request limit, held in the process. It counts by key: a portal session and a
// portal account each have their own (the portal token middleware makes them). A window of a minute
// starts with a key's first request in it. A key that stops calling is dropped by the next sweep,
// which any call starts once a window has passed, so the map holds only the recently active.

export const PORTAL_REQUESTS_PER_WINDOW = 60;
export const PORTAL_REQUEST_WINDOW_MS = 60_000;

export interface PortalRequestLimit {
  /**
   * Throws RateLimitedError if `key` has used up its window; counts nothing. Asked before the work
   * a request would cost, so that a looping client costs none.
   */
  refuseIfSpent(key: string): void;
  /** Counts one request of `key`, or throws RateLimitedError: a refused request is not counted. */
  take(key: string): void;
  /** How many keys are held. For tests. */
  size(): number;
}

/** `now` is in milliseconds and never goes back. Default: the process's monotonic clock. */
export function createPortalRequestLimit(now: () => number = () => performance.now()): PortalRequestLimit {
  const windows = new Map<string, { readonly startedAt: number; count: number }>();
  let sweptAt = now();
  const over = (startedAt: number, at: number) => at - startedAt >= PORTAL_REQUEST_WINDOW_MS;

  function refuseIfSpent(key: string): void {
    const at = now();
    const window = windows.get(key);
    if (window === undefined || over(window.startedAt, at) || window.count < PORTAL_REQUESTS_PER_WINDOW) return;
    throw new RateLimitedError(Math.ceil((window.startedAt + PORTAL_REQUEST_WINDOW_MS - at) / 1000));
  }

  return Object.freeze({
    refuseIfSpent,
    take(key: string): void {
      const at = now();
      if (over(sweptAt, at)) {
        for (const [held, window] of windows) if (over(window.startedAt, at)) windows.delete(held);
        sweptAt = at;
      }
      const window = windows.get(key);
      if (window === undefined || over(window.startedAt, at)) {
        windows.set(key, { startedAt: at, count: 1 });
        return;
      }
      // A caller may have asked refuseIfSpent and then waited: the count itself holds the limit.
      refuseIfSpent(key);
      window.count += 1;
    },
    size: () => windows.size,
  });
}
