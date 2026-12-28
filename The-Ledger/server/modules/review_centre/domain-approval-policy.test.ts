import { describe, expect, it } from "vitest";
import {
  assertApproverAuthority,
  assertReviewerInScope,
  canDecide,
  type ApproverAction,
  type Decider,
  type SubmissionToDecide,
} from "./domain/approval-policy";
import { NotDecidedError, RefusedError } from "./domain/errors";

const PM: Decider = { kind: "user", causationId: null, userId: "pm-1", role: "pm" };
const CEO: Decider = { kind: "user", causationId: null, userId: "ceo-1", role: "ceo" };
const AT = new Date("2026-03-01T10:00:00Z");
const ACTIONS: readonly ApproverAction[] = ["open", "approve", "reject"];

const row = (over: Partial<SubmissionToDecide> = {}): SubmissionToDecide => ({
  status: "pending_review",
  openedAt: null,
  submitterId: "worker-1",
  requiresCeo: false,
  actorManagesJob: true,
  recordedBy: null,
  pmClosedBy: null,
  ...over,
});

const outcome = (action: ApproverAction, actor: Decider, over: Partial<SubmissionToDecide> = {}) => {
  try {
    return assertApproverAuthority(action, actor, row(over));
  } catch (error) {
    if (error instanceof RefusedError) return error.code;
    throw error;
  }
};

const every = (actor: Decider, over: Partial<SubmissionToDecide> = {}) => [
  ...ACTIONS.map((action) => outcome(action, actor, over)),
  canDecide(actor, row(over)),
];

const allow = ["proceed", "proceed", "proceed", true];
const refuse = (code: string) => [code, code, code, false];

describe("who may open, approve and reject", () => {
  it("lets the CEO and the job's PM decide another's pending row", () => {
    expect(every(PM)).toEqual(allow);
    expect(every(CEO)).toEqual(allow);
    expect(every(CEO, { actorManagesJob: false, requiresCeo: true })).toEqual(allow);
  });

  it("rule 1: refuses a worker, an unconfirmed user and automation", () => {
    for (const actor of [
      { ...PM, role: "worker" as const },
      { ...PM, role: null },
      { ...CEO, kind: "system" },
      { ...CEO, causationId: "an-event" },
    ]) {
      expect(every(actor)).toEqual(refuse("FORBIDDEN"));
    }
  });

  it("rule 2: hides a job the PM does not manage now", () => {
    expect(every(PM, { actorManagesJob: false })).toEqual(refuse("NOT_FOUND"));
  });

  it("rule 3: never your own, the CEO included", () => {
    expect(every(PM, { submitterId: PM.userId })).toEqual(refuse("OWN_SUBMISSION"));
    expect(every(CEO, { submitterId: CEO.userId })).toEqual(refuse("OWN_SUBMISSION"));
  });

  it("rule 4: a CEO-only row is not a PM's", () => {
    expect(every(PM, { requiresCeo: true })).toEqual(refuse("CEO_REQUIRED"));
  });
});

describe("rule 5, undecided (OQ4-01)", () => {
  const MADE = [{ recordedBy: PM.userId }, { pmClosedBy: PM.userId }] as const;

  it.each(MADE)("answers neither way for a PM who made the hours: %o", (made) => {
    for (const action of ACTIONS) {
      expect(() => assertApproverAuthority(action, PM, row(made))).toThrow(NotDecidedError);
    }
    expect(canDecide(PM, row(made))).toBe(false);
  });

  it("does not concern a CEO, nor a PM who made none of the facts", () => {
    expect(every(CEO, { recordedBy: CEO.userId, pmClosedBy: CEO.userId })).toEqual(allow);
    expect(every(PM, { recordedBy: "worker-1", pmClosedBy: "pm-2" })).toEqual(allow);
  });

  it.each(MADE)("yields to scope and to rules 3 and 4: %o", (made) => {
    expect(every(PM, { ...made, actorManagesJob: false })).toEqual(refuse("NOT_FOUND"));
    expect(every(PM, { ...made, submitterId: PM.userId })).toEqual(refuse("OWN_SUBMISSION"));
    expect(every(PM, { ...made, requiresCeo: true })).toEqual(refuse("CEO_REQUIRED"));
    expect(outcome("approve", PM, { ...made, status: "approved" })).toBe("already");
  });
});

describe("which refusal wins", () => {
  it("rule 1 before everything", () => {
    const worker = { ...PM, role: "worker" as const };
    expect(every(worker, { submitterId: worker.userId })).toEqual(refuse("FORBIDDEN"));
    expect(every(worker, { actorManagesJob: false })).toEqual(refuse("FORBIDDEN"));
    expect(outcome("approve", worker, { status: "approved" })).toBe("FORBIDDEN");
    // A PM's automation on a job outside their scope: rule 1, not the 404 of rule 2.
    expect(every({ ...PM, causationId: "an-event" }, { actorManagesJob: false })).toEqual(refuse("FORBIDDEN"));
  });

  it("scope before already, own and CEO-only", () => {
    const outside = { actorManagesJob: false };
    expect(outcome("approve", PM, { ...outside, status: "approved" })).toBe("NOT_FOUND");
    expect(every(PM, { ...outside, submitterId: PM.userId })).toEqual(refuse("NOT_FOUND"));
    expect(every(PM, { ...outside, requiresCeo: true })).toEqual(refuse("NOT_FOUND"));
  });

  it("own before CEO-only", () => {
    expect(every(PM, { submitterId: PM.userId, requiresCeo: true })).toEqual(refuse("OWN_SUBMISSION"));
  });

  it("already in that state before rules 3 and 4: a barred PM who repeats gets the row", () => {
    const barred = { requiresCeo: true, submitterId: PM.userId };
    expect(outcome("approve", PM, { ...barred, status: "approved" })).toBe("already");
    expect(outcome("reject", PM, { ...barred, status: "rejected" })).toBe("already");
    expect(outcome("open", PM, { ...barred, openedAt: AT })).toBe("already");
    expect(outcome("open", PM, { ...barred, status: "withdrawn" })).toBe("already");
  });

  it("rules 3 and 4 before a row decided the other way", () => {
    expect(outcome("reject", PM, { status: "approved", requiresCeo: true })).toBe("CEO_REQUIRED");
    expect(outcome("approve", CEO, { status: "rejected", submitterId: CEO.userId })).toBe("OWN_SUBMISSION");
  });

  it("ends with the state machine: a row decided the other way is refused", () => {
    expect(outcome("approve", PM, { status: "rejected" })).toBe("ALREADY_DECIDED");
    expect(outcome("approve", CEO, { status: "withdrawn" })).toBe("ALREADY_DECIDED");
    expect(outcome("reject", PM, { status: "approved" })).toBe("ALREADY_DECIDED");
    expect(outcome("reject", PM, { status: "withdrawn" })).toBe("ALREADY_DECIDED");
  });
});

describe("rules 1 and 2 alone", () => {
  it("passes a CEO anywhere and a PM on their own job", () => {
    expect(() => assertReviewerInScope(CEO, false)).not.toThrow();
    expect(() => assertReviewerInScope(PM, true)).not.toThrow();
    expect(() => assertReviewerInScope(PM, false)).toThrow("NOT_FOUND");
    expect(() => assertReviewerInScope({ ...PM, role: "worker" }, true)).toThrow("FORBIDDEN");
  });
});

describe("canDecide", () => {
  it("speaks of pending rows only", () => {
    for (const status of ["approved", "rejected", "withdrawn"] as const) {
      expect(canDecide(CEO, row({ status }))).toBe(false);
    }
    expect(canDecide(CEO, row({ openedAt: AT }))).toBe(true);
  });
});
