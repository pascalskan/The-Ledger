import { describe, expect, it } from "vitest";
import * as identity from "./index";

// Phase 6a §4.1 (job I1): what another module's application code gets, and nothing that would let
// it reach Identity's stores or share a counter with them.

describe("the rules Identity shares", () => {
  it("hands out the password, address and token rules that staff sign-in uses", () => {
    expect(new identity.EmailAddress("  A@Example.COM ").value).toBe("a@example.com");
    expect(identity.Password.forCheck("")).toBeNull();
    expect(identity.SecretToken.parse("nonsense")).toBeNull();
    expect(String(new identity.Sensitive("hash"))).toBe("[redacted]");
    expect(identity.ATTEMPT_LIMIT).toBe(5);
  });

  it("gives each caller of the reset bucket a bucket of its own", () => {
    const now = new Date("2026-12-31T00:00:00Z");
    const first = identity.createResetBucket();
    const second = identity.createResetBucket();
    for (let taken = 0; taken < 30; taken += 1) expect(first.take(now)).toBe(true);
    expect(first.take(now)).toBe(false);
    expect(second.take(now)).toBe(true);
  });

  it("exports no repository, table or outbox helper", () => {
    expect(Object.keys(identity).filter((name) => /repository|Repository|schema|Dependencies/.test(name))).toEqual([]);
  });
});
