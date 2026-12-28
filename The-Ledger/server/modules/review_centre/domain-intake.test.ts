import { describe, expect, it } from "vitest";
import { RefusedError } from "./domain/errors";
import { assertDateIncurred, assertWithinGrace, intakeJobState, type IntakeKind } from "./domain/intake";

// The rules of §4.5 that need no store.

const answer = (kind: IntakeKind, status: string): boolean | string => {
  try {
    return intakeJobState(kind, status);
  } catch (error) {
    return (error as RefusedError).code;
  }
};

describe("the job's state at intake", () => {
  it.each(["report", "expense", "issue"] as const)("takes a %s on an open job and not on a draft", (kind) => {
    for (const status of ["scheduled", "active", "pending_closure"]) expect(answer(kind, status)).toBe(false);
    expect(answer(kind, "draft")).toBe("JOB_NOT_ACTIVE");
  });

  it.each(["closed", "cancelled"])("takes only a cost on a %s job, as a late one", (status) => {
    expect([answer("expense", status), answer("issue", status), answer("report", status)]).toEqual([
      true,
      "JOB_NOT_OPEN",
      "JOB_NOT_OPEN",
    ]);
  });
});

describe("the grace period and the date of a cost", () => {
  const until = new Date("2026-03-10T12:00:00Z");

  it("ends after the moment it names, and only for someone removed", () => {
    expect(() => assertWithinGrace(null, new Date("2099-01-01"))).not.toThrow();
    expect(() => assertWithinGrace({ itemsUntil: until }, until)).not.toThrow();
    expect(() => assertWithinGrace({ itemsUntil: until }, new Date(until.getTime() + 1))).toThrow("GRACE_PERIOD_ENDED");
  });

  it("takes today at UTC+14 and no later day", () => {
    const now = new Date("2026-03-10T10:00:00Z");
    expect(() => assertDateIncurred("2026-03-11", now)).not.toThrow();
    expect(() => assertDateIncurred("2026-03-12", now)).toThrow("future");
    expect(() => assertDateIncurred("2026-03-11", new Date("2026-03-10T09:59:59Z"))).toThrow("future");
  });
});
