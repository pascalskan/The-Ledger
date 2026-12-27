import { MINUTE_MS, after, isWithin } from "./time";

// §4.5: the sign-in count of an address and the `reentry` count of a user. Five attempts in 15
// minutes; the fifth sets a 15-minute block and is still compared.

export const ATTEMPT_LIMIT = 5;
export const ATTEMPT_WINDOW_MS = 15 * MINUTE_MS;
export const ATTEMPT_BLOCK_MS = 15 * MINUTE_MS;

export interface AttemptState {
  readonly count: number;
  readonly windowStartedAt: Date;
  readonly blockedUntil: Date | null;
}

export type AttemptDecision =
  /** `newlyBlocked`: this attempt set the block (the `WARN` line). */
  | { readonly allowed: true; readonly state: AttemptState; readonly newlyBlocked: boolean }
  | { readonly allowed: false; readonly state: AttemptState };

/** Also what setting a password or `clear-block` writes. */
export function clearedAttempts(now: Date): AttemptState {
  return { count: 0, windowStartedAt: now, blockedUntil: null };
}

export function countAttempt(current: AttemptState | null, now: Date): AttemptDecision {
  const time = now.getTime();
  const until = current?.blockedUntil?.getTime();
  // More than twice a block ahead: written before the clock went back. Twice, because a concurrent
  // statement's reading can be a little earlier than the one the block was set from.
  if (current && until !== undefined && until > time && until - time <= 2 * ATTEMPT_BLOCK_MS) {
    return { allowed: false, state: current };
  }
  const restart =
    current === null ||
    current.blockedUntil !== null ||
    !isWithin(current.windowStartedAt, now, ATTEMPT_WINDOW_MS);
  const base = restart ? clearedAttempts(now) : current;
  const count = base.count + 1;
  const newlyBlocked = count >= ATTEMPT_LIMIT;
  return {
    allowed: true,
    newlyBlocked,
    state: {
      count,
      windowStartedAt: base.windowStartedAt,
      blockedUntil: newlyBlocked ? after(now, ATTEMPT_BLOCK_MS) : null,
    },
  };
}

/** A success takes back only its own count, and only in the window it was counted in. */
export function takeBackAttempt(current: AttemptState, countedWindowStartedAt: Date): AttemptState {
  if (current.windowStartedAt.getTime() !== countedWindowStartedAt.getTime()) return current;
  const count = Math.max(0, current.count - 1);
  return { ...current, count, blockedUntil: count < ATTEMPT_LIMIT ? null : current.blockedUntil };
}
