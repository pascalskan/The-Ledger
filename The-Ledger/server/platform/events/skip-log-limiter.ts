// PA-06, Phase 1 section 5.8: the rate limit of the "handled with no effect" line. One line per
// key per window; the line carries the number of deliveries it stands for (itself and those
// suppressed since the last one). Memory is bounded: the least recently used key is evicted, and
// an evicted key's next delivery is simply logged again.

export const SKIP_LOG_WINDOW_MS = 60_000;
export const MAX_SKIP_LOG_KEYS = 1_000;

export interface SkipLogLimiter {
  /** Counts one delivery. Returns the count to log now, or undefined while the line is suppressed. */
  take(key: string): number | undefined;
  readonly size: number;
}

export function createSkipLogLimiter(
  clock: () => number,
  maxKeys: number = MAX_SKIP_LOG_KEYS,
): SkipLogLimiter {
  const keys = new Map<string, { loggedAt: number; suppressed: number }>();
  return {
    get size() {
      return keys.size;
    },
    take(key) {
      const now = clock();
      const known = keys.get(key);
      keys.delete(key); // re-inserted below: a Map keeps insertion order, so the first key is the oldest used
      if (known !== undefined && now - known.loggedAt < SKIP_LOG_WINDOW_MS) {
        keys.set(key, { loggedAt: known.loggedAt, suppressed: known.suppressed + 1 });
        return undefined;
      }
      keys.set(key, { loggedAt: now, suppressed: 0 });
      if (keys.size > maxKeys) keys.delete(keys.keys().next().value!);
      return (known?.suppressed ?? 0) + 1;
    },
  };
}
