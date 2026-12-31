import { describe, expect, it } from "vitest";
import { RateLimitedError } from "../errors/platform-errors";
import { createPortalRequestLimit, PORTAL_REQUESTS_PER_WINDOW } from "./portal-request-limit";

// PA6a-09, on a clock the test sets.

function limit() {
  const clock = { at: 1_000 };
  return { clock, ...createPortalRequestLimit(() => clock.at) };
}

const fill = (take: (key: string) => void, key: string, times = PORTAL_REQUESTS_PER_WINDOW) => {
  for (let n = 0; n < times; n += 1) take(key);
};

describe("the portal request limit", () => {
  it("allows 60 a minute, refuses the next, and leaves another account alone", () => {
    const { take, clock } = limit();
    expect(PORTAL_REQUESTS_PER_WINDOW).toBe(60);
    fill(take, "a");
    let refused: unknown;
    try {
      take("a");
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(RateLimitedError);
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfterSeconds: 60 });
    expect(() => take("b")).not.toThrow();
    clock.at += 59_999;
    expect(() => take("a")).toThrow(RateLimitedError);
    clock.at += 1;
    fill(take, "a");
    expect(() => take("a")).toThrow(RateLimitedError);
  });

  it("forgets an account that has stopped calling", () => {
    const { take, size, clock } = limit();
    for (let n = 0; n < 100; n += 1) take(`account-${n}`);
    expect(size()).toBe(100);
    clock.at += 60_000;
    take("another");
    expect(size()).toBe(1);
  });

  it("keeps a window that is still open through a sweep", () => {
    const { take, clock } = limit();
    clock.at += 30_000;
    fill(take, "a");
    clock.at += 30_000; // a sweep is due; a's window has half a minute left
    take("b");
    expect(() => take("a")).toThrow(RateLimitedError);
  });
});
