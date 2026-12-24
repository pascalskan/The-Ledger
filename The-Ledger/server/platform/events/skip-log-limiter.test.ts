import { describe, expect, it } from "vitest";
import { createSkipLogLimiter, SKIP_LOG_WINDOW_MS } from "./skip-log-limiter";

// PA-06: the rate limit of the "handled with no effect" line, on an injected clock.

describe("the skip log limiter", () => {
  it("logs once per key per minute, carrying the deliveries the line stands for", () => {
    let now = 1_000;
    const limiter = createSkipLogLimiter(() => now);
    expect(limiter.take("a")).toBe(1);
    now += 10;
    expect(limiter.take("a")).toBeUndefined();
    now = 1_000 + SKIP_LOG_WINDOW_MS - 1;
    expect(limiter.take("a")).toBeUndefined();
    now += 1;
    expect(limiter.take("a")).toBe(3);
    expect(limiter.take("a")).toBeUndefined();
    now += SKIP_LOG_WINDOW_MS;
    expect(limiter.take("a")).toBe(2);
    now += SKIP_LOG_WINDOW_MS;
    expect(limiter.take("a")).toBe(1);
  });

  it("limits each key on its own", () => {
    const limiter = createSkipLogLimiter(() => 0);
    expect(limiter.take("a")).toBe(1);
    expect(limiter.take("b")).toBe(1);
    expect(limiter.take("a")).toBeUndefined();
  });

  it("is bounded, evicting the least recently used key", () => {
    const limiter = createSkipLogLimiter(() => 0, 2);
    limiter.take("a");
    limiter.take("b");
    limiter.take("a"); // "a" is now the more recently used
    limiter.take("c"); // evicts "b"
    expect(limiter.size).toBe(2);
    expect(limiter.take("a")).toBeUndefined();
    expect(limiter.take("b")).toBe(1);
  });
});
