import { DAY_MS, MINUTE_MS, SECOND_MS, after, isWithin } from "./time";

// §5.6. Per address and purpose (`reset`, `invitation`, `two_factor`): one request in 5 minutes
// and five a day. Separately, a token bucket for all reset requests of one process.

const SPACING_MS = 5 * MINUTE_MS;
const PER_DAY = 5;
const BUCKET_SIZE = 30;
const REFILL_MS = 2 * SECOND_MS;

export interface LinkCounter {
  /** Requests counted since `windowStartedAt`. */
  readonly count: number;
  readonly windowStartedAt: Date;
  readonly blockedUntil: Date | null;
}

export type LinkDecision =
  | { readonly allowed: true; readonly counter: LinkCounter }
  /** Over the limit nothing is written. */
  | { readonly allowed: false; readonly retryAt: Date };

export function countLinkRequest(current: LinkCounter | null, now: Date): LinkDecision {
  const time = now.getTime();
  const live = current !== null && isWithin(current.windowStartedAt, now, DAY_MS) ? current : null;
  // A block more than twice the spacing ahead was written before the clock went back.
  const until = current?.blockedUntil ?? null;
  const held = until !== null && isWithin(until, now, 2 * SPACING_MS) ? until.getTime() : time;
  const dayFull = live !== null && live.count >= PER_DAY ? live.windowStartedAt.getTime() + DAY_MS : time;
  const free = Math.max(held, dayFull);
  if (free > time) return { allowed: false, retryAt: new Date(free) };
  return {
    allowed: true,
    counter: {
      count: (live?.count ?? 0) + 1,
      windowStartedAt: live?.windowStartedAt ?? now,
      blockedUntil: after(now, SPACING_MS),
    },
  };
}

export interface ResetBucket {
  readonly tokens: number;
  readonly refilledAt: Date;
}

export function takeResetToken(
  current: ResetBucket | null,
  now: Date,
): { readonly allowed: boolean; readonly bucket: ResetBucket } {
  let tokens = current?.tokens ?? BUCKET_SIZE;
  let refilledAt = current?.refilledAt ?? now;
  // The clock went back: without this nothing is refilled until the old time returns.
  if (refilledAt > now) refilledAt = now;
  const periods = Math.max(0, Math.floor((now.getTime() - refilledAt.getTime()) / REFILL_MS));
  tokens = Math.min(BUCKET_SIZE, tokens + periods);
  // A full bucket earns nothing, so the refill time starts again from now.
  refilledAt = tokens === BUCKET_SIZE ? now : after(refilledAt, periods * REFILL_MS);
  const allowed = tokens > 0;
  return { allowed, bucket: { tokens: allowed ? tokens - 1 : 0, refilledAt } };
}
