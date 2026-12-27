// The domain never reads the time: every rule takes `now` as an argument.

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export function after(time: Date, ms: number): Date {
  return new Date(time.getTime() + ms);
}

/**
 * Whether `time` is less than `windowMs` from `now`. A stored time can be ahead of `now`: by a
 * little between concurrent statements, and it still counts; by the whole window only if the clock
 * went back, and then it must not hold anything until the old time returns.
 */
export function isWithin(time: Date, now: Date, windowMs: number): boolean {
  return Math.abs(now.getTime() - time.getTime()) < windowMs;
}

/** The times that happened within `windowMs` of `now` (see `isWithin`). */
export function within(times: readonly Date[], now: Date, windowMs: number): Date[] {
  return times.filter((time) => isWithin(time, now, windowMs));
}

/** For `Retry-After`: whole seconds, rounded up, at least 1. */
export function secondsUntil(time: Date, now: Date): number {
  return Math.max(1, Math.ceil((time.getTime() - now.getTime()) / SECOND_MS));
}
