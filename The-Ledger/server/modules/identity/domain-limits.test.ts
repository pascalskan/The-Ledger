import { describe, expect, it } from "vitest";
import { clearedAttempts, countAttempt, takeBackAttempt, type AttemptState } from "./domain/attempt-throttle";
import { codeLimitState, recordCodeFailure } from "./domain/code-limits";
import { mayRefundSend, nextSendAllowedAt, recordSend, type SendRecord } from "./domain/email-code-sends";
import { countLinkRequest, takeResetToken, type LinkCounter, type ResetBucket } from "./domain/link-limits";
import { DAY_MS, HOUR_MS, MINUTE_MS, after, secondsUntil } from "./domain/time";

// Phase 2 spec §4.5, §4.13, §4.15, §5.6: each number one below, at and one above.

const T0 = new Date("2027-03-01T12:00:00.000Z");
const t = (ms: number) => after(T0, ms);
/** `count` times, the newest `ago` ms before T0 and the others one ms apart before it. */
const ago = (count: number, ms: number) => Array.from({ length: count }, (_, i) => t(-ms - i));

describe("sign-in and reentry throttle", () => {
  const attempts = (n: number): AttemptState => {
    let state: AttemptState | null = null;
    for (let i = 0; i < n; i += 1) {
      const decision = countAttempt(state, t(i));
      expect(decision.allowed).toBe(true);
      state = decision.state;
    }
    return state!;
  };

  it("lets the fifth be compared, sets the block on it and refuses the sixth", () => {
    expect(attempts(4)).toEqual({ count: 4, windowStartedAt: t(0), blockedUntil: null });
    const fifth = countAttempt(attempts(4), t(100));
    expect(fifth).toMatchObject({ allowed: true, newlyBlocked: true });
    expect(fifth.state).toEqual({ count: 5, windowStartedAt: t(0), blockedUntil: t(100 + 15 * MINUTE_MS) });
    expect(countAttempt(fifth.state, t(101))).toEqual({ allowed: false, state: fifth.state });
  });

  it("starts again when the window is 15 minutes old", () => {
    const state = attempts(4);
    expect(countAttempt(state, t(15 * MINUTE_MS - 1)).state.count).toBe(5);
    for (const at of [15 * MINUTE_MS, 15 * MINUTE_MS + 1]) {
      expect(countAttempt(state, t(at)).state).toEqual({ count: 1, windowStartedAt: t(at), blockedUntil: null });
    }
  });

  it("keeps a block that outlasts its window, and starts again when it ends", () => {
    const state: AttemptState = { count: 5, windowStartedAt: T0, blockedUntil: t(29 * MINUTE_MS) };
    expect(countAttempt(state, t(16 * MINUTE_MS))).toEqual({ allowed: false, state });
    expect(countAttempt(state, t(29 * MINUTE_MS - 1)).allowed).toBe(false);
    for (const at of [29 * MINUTE_MS, 29 * MINUTE_MS + 1]) {
      expect(countAttempt(state, t(at)).state.count).toBe(1);
    }
    const ended: AttemptState = { count: 5, windowStartedAt: T0, blockedUntil: t(MINUTE_MS) };
    expect(countAttempt(ended, t(2 * MINUTE_MS)).state.count).toBe(1);
  });

  it("takes back one, only in the same window, and clears the block below five", () => {
    expect(takeBackAttempt(attempts(5), T0)).toEqual({ count: 4, windowStartedAt: T0, blockedUntil: null });
    expect(takeBackAttempt(attempts(2), T0).count).toBe(1);
    const state = attempts(5);
    expect(takeBackAttempt(state, t(1))).toBe(state);
    const over: AttemptState = { count: 6, windowStartedAt: T0, blockedUntil: t(1) };
    expect(takeBackAttempt(over, T0)).toEqual({ count: 5, windowStartedAt: T0, blockedUntil: t(1) });
  });

  it("clearing starts a new window, so a success in progress takes nothing", () => {
    const cleared = clearedAttempts(t(5000));
    expect(takeBackAttempt(cleared, T0)).toBe(cleared);
    expect(takeBackAttempt(cleared, t(5000)).count).toBe(0);
  });
});

describe("wrong codes: 5 in 15 minutes, 30 in 30 days", () => {
  it("blocks at the fifth in the short window", () => {
    expect(codeLimitState(ago(4, 1000), T0).blocked).toBe(false);
    expect(codeLimitState(ago(5, 1000), T0)).toMatchObject({ blocked: true, reached: ["short"] });
    expect(codeLimitState(ago(6, 1000), T0).blocked).toBe(true);
  });

  it("stops counting a failure when it is 15 minutes old", () => {
    const list = (oldest: number) => [...ago(4, 1000), t(-oldest)];
    expect(codeLimitState(list(15 * MINUTE_MS - 1), T0).blocked).toBe(true);
    expect(codeLimitState(list(15 * MINUTE_MS), T0).blocked).toBe(false);
    expect(codeLimitState(list(15 * MINUTE_MS + 1), T0).blocked).toBe(false);
  });

  it("blocks at the thirtieth in 30 days", () => {
    expect(codeLimitState(ago(29, DAY_MS), T0).blocked).toBe(false);
    expect(codeLimitState(ago(30, DAY_MS), T0)).toMatchObject({ blocked: true, reached: ["month"] });
    expect(codeLimitState(ago(31, DAY_MS), T0).blocked).toBe(true);
    const list = (oldest: number) => [...ago(29, DAY_MS), t(-oldest)];
    expect(codeLimitState(list(30 * DAY_MS - 1), T0).blocked).toBe(true);
    expect(codeLimitState(list(30 * DAY_MS), T0).blocked).toBe(false);
    expect(codeLimitState(list(30 * DAY_MS + 1), T0).blocked).toBe(false);
  });

  it("says when the oldest counted failure ages out, the later of the two limits", () => {
    const short = [...ago(4, 1000), t(-10 * MINUTE_MS)];
    expect(codeLimitState(short, T0).retryAt).toEqual(t(5 * MINUTE_MS));
    const both = [...ago(5, 1000), ...ago(25, 20 * DAY_MS)];
    expect(codeLimitState(both, T0)).toMatchObject({ reached: ["short", "month"] });
    expect(codeLimitState(both, T0).retryAt).toEqual(t(10 * DAY_MS - 24));
    expect(codeLimitState([], T0)).toEqual({ blocked: false, reached: [], retryAt: null });
  });

  it("reports a limit the first time it is reached", () => {
    expect(recordCodeFailure(ago(3, 1000), T0).newlyReached).toEqual([]);
    expect(recordCodeFailure(ago(4, 1000), T0).newlyReached).toEqual(["short"]);
    expect(recordCodeFailure(ago(5, 1000), T0).newlyReached).toEqual([]);
    expect(recordCodeFailure(ago(29, DAY_MS), T0).newlyReached).toEqual(["month"]);
  });

  it("keeps at most 30, none older than 30 days", () => {
    expect(recordCodeFailure(ago(29, DAY_MS), T0).failures).toHaveLength(30);
    expect(recordCodeFailure(ago(30, DAY_MS), T0).failures).toHaveLength(30);
    expect(recordCodeFailure([t(-30 * DAY_MS), t(-30 * DAY_MS + 1)], T0).failures).toEqual([
      t(-30 * DAY_MS + 1),
      T0,
    ]);
  });
});

describe("e-mailed code sends", () => {
  const record = (sends: Date[], lastSendAt: Date | null = null): SendRecord => ({ sends, lastSendAt });

  it("one a minute, from the last send asked for, a refunded one included", () => {
    const last = (ms: number) => nextSendAllowedAt(record([], t(-ms)), T0);
    expect(last(MINUTE_MS - 1)).toEqual(t(1));
    expect(last(MINUTE_MS)).toBeNull();
    expect(last(MINUTE_MS + 1)).toBeNull();
  });

  it("five in any hour", () => {
    expect(nextSendAllowedAt(record(ago(4, 5 * MINUTE_MS)), T0)).toBeNull();
    expect(nextSendAllowedAt(record(ago(5, 5 * MINUTE_MS)), T0)).toEqual(t(55 * MINUTE_MS - 4));
    expect(nextSendAllowedAt(record(ago(6, 5 * MINUTE_MS)), T0)).not.toBeNull();
    const list = (oldest: number) => record([...ago(4, 5 * MINUTE_MS), t(-oldest)]);
    expect(nextSendAllowedAt(list(HOUR_MS - 1), T0)).toEqual(t(1));
    expect(nextSendAllowedAt(list(HOUR_MS), T0)).toBeNull();
    expect(nextSendAllowedAt(list(HOUR_MS + 1), T0)).toBeNull();
  });

  it("ten in any 24 hours, and the latest of the limits wins", () => {
    expect(nextSendAllowedAt(record(ago(9, 2 * HOUR_MS)), T0)).toBeNull();
    expect(nextSendAllowedAt(record(ago(10, 2 * HOUR_MS)), T0)).toEqual(t(22 * HOUR_MS - 9));
    expect(nextSendAllowedAt(record(ago(11, 2 * HOUR_MS)), T0)).not.toBeNull();
    const list = (oldest: number) => record([...ago(9, 2 * HOUR_MS), t(-oldest)], t(-1000));
    expect(nextSendAllowedAt(list(DAY_MS - 1), T0)).toEqual(t(MINUTE_MS - 1000));
    expect(nextSendAllowedAt(list(DAY_MS), T0)).toEqual(t(MINUTE_MS - 1000));
    expect(nextSendAllowedAt(list(DAY_MS + 1), T0)).toEqual(t(MINUTE_MS - 1000));
    // Without the spacing, the tenth send counts until it is 24 hours old.
    const tenth = (oldest: number) => record([...ago(9, 2 * HOUR_MS), t(-oldest)]);
    expect(nextSendAllowedAt(tenth(DAY_MS - 1), T0)).toEqual(t(1));
    expect(nextSendAllowedAt(tenth(DAY_MS), T0)).toBeNull();
    expect(nextSendAllowedAt(tenth(DAY_MS + 1), T0)).toBeNull();
  });

  it("records a send and drops those a day old", () => {
    expect(recordSend(record([t(-DAY_MS), t(-DAY_MS + 1)]), T0)).toEqual(record([t(-DAY_MS + 1), T0], T0));
  });

  it("gives back at most ten refused sends in 24 hours", () => {
    expect(mayRefundSend(ago(9, HOUR_MS), T0)).toBe(true);
    expect(mayRefundSend(ago(10, HOUR_MS), T0)).toBe(false);
    expect(mayRefundSend(ago(11, HOUR_MS), T0)).toBe(false);
    expect(mayRefundSend([...ago(9, HOUR_MS), t(-DAY_MS)], T0)).toBe(true);
    expect(mayRefundSend([...ago(9, HOUR_MS), t(-DAY_MS + 1)], T0)).toBe(false);
    expect(mayRefundSend([...ago(9, HOUR_MS), t(-DAY_MS - 1)], T0)).toBe(true);
  });
});

describe("link requests per address", () => {
  const allowed = (counter: LinkCounter | null, ms: number): LinkCounter => {
    const decision = countLinkRequest(counter, t(ms));
    if (!decision.allowed) throw new Error("refused");
    return decision.counter;
  };

  it("one in five minutes", () => {
    const one = allowed(null, 0);
    expect(one).toEqual({ count: 1, windowStartedAt: T0, blockedUntil: t(5 * MINUTE_MS) });
    expect(countLinkRequest(one, t(5 * MINUTE_MS - 1))).toEqual({ allowed: false, retryAt: t(5 * MINUTE_MS) });
    expect(allowed(one, 5 * MINUTE_MS).count).toBe(2);
    expect(allowed(one, 5 * MINUTE_MS + 1).count).toBe(2);
  });

  it("five a day, then nothing until the day ends", () => {
    let counter: LinkCounter | null = null;
    for (let i = 0; i < 4; i += 1) counter = allowed(counter, i * HOUR_MS);
    const fifth = allowed(counter, 4 * HOUR_MS);
    expect(fifth.count).toBe(5);
    expect(countLinkRequest(fifth, t(5 * HOUR_MS))).toEqual({ allowed: false, retryAt: t(DAY_MS) });
    expect(countLinkRequest(fifth, t(DAY_MS - 1)).allowed).toBe(false);
    for (const at of [DAY_MS, DAY_MS + 1]) {
      expect(allowed(fifth, at)).toMatchObject({ count: 1, windowStartedAt: t(at) });
    }
  });

  it("waits for the five minutes when they end after the day", () => {
    const late: LinkCounter = { count: 5, windowStartedAt: T0, blockedUntil: t(DAY_MS + MINUTE_MS) };
    expect(countLinkRequest(late, t(DAY_MS))).toEqual({ allowed: false, retryAt: t(DAY_MS + MINUTE_MS) });
  });
});

describe("the process's reset bucket", () => {
  const drain = (count: number) => {
    let bucket: ResetBucket | null = null;
    let last = false;
    for (let i = 0; i < count; i += 1) ({ allowed: last, bucket } = takeResetToken(bucket, T0));
    return { bucket: bucket!, last };
  };

  it("holds 30", () => {
    expect(drain(29).last).toBe(true);
    expect(drain(30).last).toBe(true);
    expect(drain(31).last).toBe(false);
  });

  it("refills one every 2 seconds, keeping the part of a period", () => {
    const { bucket } = drain(30);
    expect(takeResetToken(bucket, t(1999)).allowed).toBe(false);
    expect(takeResetToken(bucket, t(2000)).allowed).toBe(true);
    const later = takeResetToken(bucket, t(3000));
    expect(later.allowed).toBe(true);
    expect(takeResetToken(later.bucket, t(3999)).allowed).toBe(false);
    expect(takeResetToken(later.bucket, t(4000)).allowed).toBe(true);
  });

  it("never holds more than 30", () => {
    let bucket = drain(30).bucket;
    let taken = 0;
    for (;;) {
      const next = takeResetToken(bucket, t(HOUR_MS));
      bucket = next.bucket;
      if (!next.allowed) break;
      taken += 1;
    }
    expect(taken).toBe(30);
  });
});

it("Retry-After is whole seconds, rounded up, at least 1", () => {
  expect(secondsUntil(t(900_000), T0)).toBe(900);
  expect(secondsUntil(t(1001), T0)).toBe(2);
  expect(secondsUntil(T0, T0)).toBe(1);
});

describe("a stored time ahead of now, after the clock went back", () => {
  it("refills the reset bucket from now", () => {
    const empty: ResetBucket = { tokens: 0, refilledAt: t(HOUR_MS) };
    const first = takeResetToken(empty, T0);
    expect(first).toEqual({ allowed: false, bucket: { tokens: 0, refilledAt: T0 } });
    expect(takeResetToken(first.bucket, t(2000)).allowed).toBe(true);
  });

  it("holds no throttle window or block that is further ahead than it is long", () => {
    const state = { count: 5, windowStartedAt: t(HOUR_MS), blockedUntil: t(HOUR_MS) };
    expect(countAttempt(state, T0)).toMatchObject({ allowed: true, state: { count: 1, windowStartedAt: T0 } });
    expect(countAttempt({ ...state, blockedUntil: t(15 * MINUTE_MS + 1) }, T0).allowed).toBe(false);
  });

  it("holds no link limit, failure, send or refund that far ahead", () => {
    const counter = { count: 5, windowStartedAt: t(2 * DAY_MS), blockedUntil: t(2 * DAY_MS) };
    expect(countLinkRequest(counter, T0)).toMatchObject({ allowed: true, counter: { count: 1, windowStartedAt: T0 } });
    const far = ago(10, -31 * DAY_MS);
    expect(codeLimitState(far, T0).blocked).toBe(false);
    expect(nextSendAllowedAt({ sends: far, lastSendAt: t(HOUR_MS) }, T0)).toBeNull();
    expect(mayRefundSend(far, T0)).toBe(true);
  });

  it("still counts one a moment ahead", () => {
    expect(codeLimitState(ago(5, -5), T0).blocked).toBe(true);
    expect(nextSendAllowedAt({ sends: [], lastSendAt: t(5) }, T0)).toEqual(t(5 + MINUTE_MS));
  });
});
