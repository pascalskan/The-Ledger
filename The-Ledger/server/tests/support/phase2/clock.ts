/**
 * The clock a gate app gives `createIdentityModule` (9.1, "Test seams"). It stands still until a test moves it, so a
 * code's step cannot change under a test. It starts at the real time, in the middle of a step, because the database's
 * clock, which it cannot move, decides every expiry (§5.2): this one decides only code steps and the reset bucket.
 */
import { TOTP_STEP_SECONDS } from './totp.ts';

export interface GateClock {
  readonly now: () => Date;
  advance(milliseconds: number): void;
  /** A code is accepted once: a test with two code actions advances a step between them (9.1). */
  advanceSteps(steps?: number): void;
}

export function gateClock(start: Date = new Date()): GateClock {
  const step = TOTP_STEP_SECONDS * 1000;
  let time = Math.floor(start.getTime() / step) * step + step / 2;
  return {
    now: () => new Date(time),
    advance: (milliseconds) => {
      time += milliseconds;
    },
    advanceSteps: (steps = 1) => {
      time += steps * step;
    },
  };
}
