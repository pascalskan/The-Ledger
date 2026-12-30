import { describe, expect, it } from "vitest";
import {
  directCostCountsAtOnce,
  directCostRoles,
  mayAddDirectCost,
  mayDecideOwnDirectCost,
} from "./domain/access-policy";
import { assertApproverAuthority, canDecide, type Decider, type SubmissionToDecide } from "./domain/approval-policy";
import { canCorrect } from "./domain/correction";
import { canReenter } from "./domain/re-entry";
import { planSubmissionChange, reviewStarted } from "./domain/submission";

// What is different about a direct cost (§4.2, §4.3, §4.5a), with no store.

const CEO: Decider = { kind: "user", causationId: null, userId: "ceo-1", role: "ceo" };
const PM: Decider = { kind: "user", causationId: null, userId: "pm-1", role: "pm" };
const AT = new Date("2026-03-01T10:00:00Z");
const own = (actor: Decider, over: Partial<SubmissionToDecide> = {}): SubmissionToDecide => ({
  status: "pending_review",
  openedAt: null,
  submitterId: actor.userId,
  workOf: null,
  isDirect: true,
  requiresCeo: true,
  actorManagesJob: true,
  onlyCeoFacts: null,
  ...over,
});

describe("who may do what with a direct cost", () => {
  it("is added by a CEO to any job and by a PM to their own", () => {
    expect([...directCostRoles()].sort()).toEqual(["ceo", "pm"]);
    expect(mayAddDirectCost({ userId: "ceo-1", role: "ceo" }, "other")).toBe(true);
    expect(mayAddDirectCost({ userId: "pm-1", role: "pm" }, "pm-1")).toBe(true);
    expect(mayAddDirectCost({ userId: "pm-1", role: "pm" }, "other")).toBe(false);
  });

  it("counts at once only for a CEO's own with no receipt", () => {
    expect([mayDecideOwnDirectCost(CEO), mayDecideOwnDirectCost(PM)]).toEqual([true, false]);
    expect(directCostCountsAtOnce(CEO, false)).toBe(true);
    expect(directCostCountsAtOnce(CEO, true)).toBe(false);
    expect(directCostCountsAtOnce(PM, false)).toBe(false);
  });

  it("lets a CEO open and approve their own, and never reject it", () => {
    for (const action of ["open", "approve"] as const) {
      expect(assertApproverAuthority(action, CEO, own(CEO))).toBe("proceed");
    }
    expect(() => assertApproverAuthority("reject", CEO, own(CEO))).toThrow(
      expect.objectContaining({ code: "OWN_SUBMISSION" }),
    );
    expect(canDecide(CEO, own(CEO))).toBe(true);
  });

  it("gives a PM no such exception, and nobody one on an ordinary row of their own", () => {
    expect(canDecide(PM, own(PM, { requiresCeo: false }))).toBe(false);
    expect(canDecide(CEO, own(CEO, { isDirect: false }))).toBe(false);
  });

  it("is withdrawn after its sender's own opening, not after another's", () => {
    const row = { status: "pending_review", openedAt: AT, submitterId: "ceo-1", isDirect: true } as const;
    expect(reviewStarted({ ...row, openedBy: "ceo-1" })).toBe(false);
    expect(planSubmissionChange("withdraw", { ...row, openedBy: "ceo-1" })).toBeDefined();
    expect(() => planSubmissionChange("withdraw", { ...row, openedBy: "ceo-2" })).toThrow(
      expect.objectContaining({ code: "REVIEW_STARTED" }),
    );
    expect(reviewStarted({ ...row, isDirect: false, openedBy: "ceo-1" })).toBe(true);
  });

  it("counts an opening by someone unnamed as a review started", () => {
    expect(reviewStarted({ openedAt: AT, isDirect: true })).toBe(true);
    expect(reviewStarted({ openedAt: AT, isDirect: true, openedBy: null })).toBe(true);
  });

  it("is never corrected nor entered again", () => {
    const row = { submissionId: "a", type: "expense", status: "rejected", isDirect: true } as const;
    const facts = { jobStatus: "active", lineage: null, corrected: false };
    expect(canCorrect(row, { ...facts, ownWork: true })).toBe(false);
    expect(canReenter(row, { ...facts, mayEnter: true, authorLeft: true })).toBe(false);
  });
});
