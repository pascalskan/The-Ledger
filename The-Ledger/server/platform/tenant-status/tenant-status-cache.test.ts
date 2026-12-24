import { describe, expect, it, vi } from "vitest";
import type { TenantStatus } from "../registry/platform-ports";
import { createTenantStatusCache, MAX_TENANT_STATUS_ENTRIES } from "./tenant-status-cache";

// G1-32(a), G1-36(a)-(c): the deterministic tests of PA-02's cache, on an injected clock.

function harness(lifetimeMs: number, maxEntries?: number) {
  let now = 1_000;
  const statuses = new Map<string, TenantStatus | null>();
  const calls: string[] = [];
  const pending: Array<() => void> = [];
  let hold = false;
  let fail: Error | undefined;
  const lookup = vi.fn(async (companyId: string) => {
    calls.push(companyId);
    const answer = statuses.has(companyId) ? statuses.get(companyId)! : "active";
    if (hold) await new Promise<void>((resolve) => pending.push(resolve));
    if (fail !== undefined) throw fail;
    return answer;
  });
  const cache = createTenantStatusCache({ lifetimeMs, lookup, clock: () => now, ...(maxEntries === undefined ? {} : { maxEntries }) });
  return {
    cache,
    lookup,
    calls,
    statuses,
    advance: (ms: number) => (now += ms),
    holdLookups: () => (hold = true),
    release: () => {
      hold = false;
      pending.splice(0).forEach((resolve) => resolve());
    },
    failWith: (error: Error | undefined) => (fail = error),
  };
}

describe.each([0, 300])("the staleness bound at lifetime %i (G1-32 a)", (lifetime) => {
  it.each([
    ["suspend", "active", "suspended"],
    ["reactivate", "suspended", "active"],
  ] as const)("%s: a call before expiry may use the old value; at and after expiry it sees the new one", async (_label, before, after) => {
    const h = harness(lifetime);
    h.statuses.set("a", before);
    expect(await h.cache.get("a")).toBe(before);
    h.statuses.set("a", after);
    if (lifetime === 0) {
      expect(await h.cache.get("a")).toBe(after); // the very next call
      return;
    }
    h.advance(lifetime - 1);
    expect(await h.cache.get("a")).toBe(before);
    h.advance(1);
    expect(await h.cache.get("a")).toBe(after); // exactly at expiry
    h.advance(1);
    expect(await h.cache.get("a")).toBe(after);
  });
});

describe("expiry is measured from the start of the lookup", () => {
  it("a slow lookup does not extend the lifetime", async () => {
    const h = harness(300);
    h.holdLookups();
    const first = h.cache.get("a");
    h.advance(250);
    h.release();
    await first;
    h.statuses.set("a", "suspended");
    h.advance(50); // 300 after the start, though only 50 after the answer
    expect(await h.cache.get("a")).toBe("suspended");
    expect(h.calls).toHaveLength(2);
  });

  it("a caller arriving a lifetime after a slow lookup started does not share it", async () => {
    const h = harness(300);
    h.holdLookups();
    const first = h.cache.get("a");
    h.advance(300);
    h.statuses.set("a", "suspended");
    const second = h.cache.get("a");
    h.release();
    expect(await first).toBe("active");
    expect(await second).toBe("suspended");
    expect(await h.cache.get("a")).toBe("suspended"); // the older answer never overwrites the newer
  });
});

describe("single flight and no sharing (G1-36 a)", () => {
  it("50 concurrent first requests at 5 000 make one lookup", async () => {
    const h = harness(5000);
    h.holdLookups();
    const all = Array.from({ length: 50 }, () => h.cache.get("a"));
    h.release();
    expect(new Set(await Promise.all(all))).toEqual(new Set(["active"]));
    expect(h.lookup).toHaveBeenCalledTimes(1);
  });

  it("at 0, 50 concurrent requests make 50 lookups and nothing is cached", async () => {
    const h = harness(0);
    h.holdLookups();
    const all = Array.from({ length: 50 }, () => h.cache.get("a"));
    h.release();
    await Promise.all(all);
    expect(h.lookup).toHaveBeenCalledTimes(50);
    expect(h.cache.size).toBe(0);
  });

  it("different companies do not share (G1-36 b)", async () => {
    const h = harness(5000);
    h.statuses.set("a", "suspended");
    expect(await Promise.all([h.cache.get("a"), h.cache.get("b")])).toEqual(["suspended", "active"]);
    expect(await h.cache.get("b")).toBe("active");
    expect(h.calls.sort()).toEqual(["a", "b"]);
  });
});

describe("what is and is not cached", () => {
  it("a failed lookup is shared by the waiting callers and never cached", async () => {
    const h = harness(5000);
    h.failWith(new Error("statement timeout"));
    h.holdLookups();
    const both = [h.cache.get("a"), h.cache.get("a")];
    h.release();
    for (const call of both) await expect(call).rejects.toThrow("statement timeout");
    expect(h.cache.size).toBe(0);
    h.failWith(undefined);
    expect(await h.cache.get("a")).toBe("active");
    expect(h.calls).toHaveLength(2);
  });

  it("'no such company' is cached like any other answer", async () => {
    const h = harness(5000);
    h.statuses.set("a", null);
    expect(await h.cache.get("a")).toBeNull();
    expect(await h.cache.get("a")).toBeNull();
    expect(h.lookup).toHaveBeenCalledTimes(1);
  });
});

describe("the size bound and LRU eviction (G1-36 c)", () => {
  it("never holds more than 10 000 entries; an entry read recently survives an older untouched one", async () => {
    const h = harness(60_000);
    for (let i = 0; i < MAX_TENANT_STATUS_ENTRIES; i++) await h.cache.get(`c${i}`);
    await h.cache.get("c0"); // read recently: now the most recently used
    await h.cache.get("new-1");
    expect(h.cache.size).toBe(MAX_TENANT_STATUS_ENTRIES);
    h.calls.length = 0;
    await h.cache.get("c0");
    expect(h.calls).toEqual([]); // survived
    await h.cache.get("c1");
    expect(h.calls).toEqual(["c1"]); // the least recently used was evicted
    expect(h.cache.size).toBe(MAX_TENANT_STATUS_ENTRIES);
  });
});
