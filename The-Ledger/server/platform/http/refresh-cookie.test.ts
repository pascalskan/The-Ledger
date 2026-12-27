import type { Response } from "express";
import { describe, expect, it } from "vitest";
import { setRefreshCookie } from "./refresh-cookie";

function setFor(expiresAt: Date, now: Date) {
  const set: string[] = [];
  setRefreshCookie({ append: (_name: string, value: string) => void set.push(value) } as unknown as Response, "token", expiresAt, now);
  return /Max-Age=(-?\d+);/.exec(set[0]!)![1];
}

describe("the refresh cookie's Max-Age", () => {
  const now = new Date("2030-01-01T00:00:00Z");
  const after = (ms: number) => new Date(now.getTime() + ms);

  it.each([
    ["an hour left", 3_600_500, "3600"],
    ["under a second left", 400, "1"],
    ["none left", 0, "1"],
    ["an app clock ahead of the database's", -30_000, "1"],
  ])("%s", (_name, ms, seconds) => {
    expect(setFor(after(ms), now)).toBe(seconds);
  });

  it("is refused for an expiry that is not a date", () => {
    expect(() => setFor(new Date("never"), now)).toThrow("not a date");
  });
});
