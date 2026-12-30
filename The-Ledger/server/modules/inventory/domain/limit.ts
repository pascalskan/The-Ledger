// Rolling-window limits on new requests (§4.17), shaped as Phase 3's and this module's own.

/** At most this many ids, or records, are asked about at once by another module (§5.5). */
export const ASKED_MAX = 200;

export type LimitWindow = "24h" | "7d";

export interface WindowLimit {
  readonly window: LimitWindow;
  readonly ms: number;
  readonly max: number;
}

const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;
const MIN_RETRY_SECONDS = 60;

/** One account, both request tables together. */
export const REQUEST_LIMITS: readonly WindowLimit[] = [
  { window: "24h", ms: DAY_MS, max: 50 },
  { window: "7d", ms: WEEK_MS, max: 100 },
];

export interface OverLimit {
  /** Until enough counted rows have left every exceeded window; at least 60. */
  readonly retryAfterSeconds: number;
  readonly exceeded: readonly LimitWindow[];
}

/**
 * Whether one more request would be over a limit, given the times of those already counted, in any
 * order. A request exactly one window old has left it. Null when the new one fits.
 */
export function overLimit(times: readonly Date[], now: Date, limits: readonly WindowLimit[]): OverLimit | null {
  const at = now.getTime();
  const exceeded: LimitWindow[] = [];
  let wait = 0;
  for (const limit of limits) {
    const counted = times.map((time) => time.getTime()).filter((time) => at - time < limit.ms);
    if (counted.length + 1 <= limit.max) continue;
    counted.sort((a, b) => a - b);
    exceeded.push(limit.window);
    // With `max - 1` left there is room for one: the newest to leave is at this index.
    wait = Math.max(wait, counted[counted.length - limit.max]! + limit.ms - at);
  }
  if (exceeded.length === 0) return null;
  return { retryAfterSeconds: Math.max(MIN_RETRY_SECONDS, Math.ceil(wait / 1000)), exceeded };
}
