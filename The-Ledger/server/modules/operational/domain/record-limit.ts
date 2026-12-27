// Rolling-window limits on new records: requests (§4.13) and, from part 3.3, shift records (§4.6).

export type LimitWindow = "24h" | "7d";

export interface WindowLimit {
  readonly window: LimitWindow;
  readonly ms: number;
  readonly max: number;
}

const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;
const MIN_RETRY_SECONDS = 60;

export const windowLimits = (perDay: number, perWeek: number): readonly WindowLimit[] => [
  { window: "24h", ms: DAY_MS, max: perDay },
  { window: "7d", ms: WEEK_MS, max: perWeek },
];

/** Rate and cancellation requests of one account, counted together by `requested_at`. */
export const REQUEST_LIMITS = windowLimits(50, 100);

export interface OverLimit {
  /** Until enough counted rows have left every exceeded window; at least 60. */
  readonly retryAfterSeconds: number;
  readonly exceeded: readonly LimitWindow[];
}

/**
 * Whether one more record would be over a limit, given the times of those already counted, in any
 * order, at least those of the longest window. A record exactly one window old has left it. Null
 * when the new one fits.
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
    const last = counted[counted.length - limit.max]!;
    wait = Math.max(wait, last + limit.ms - at);
  }
  if (exceeded.length === 0) return null;
  return { retryAfterSeconds: Math.max(MIN_RETRY_SECONDS, Math.ceil(wait / 1000)), exceeded };
}
