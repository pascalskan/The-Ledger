import { describe, expect, it } from "vitest";
import {
  assertApproverAuthority,
  assertReviewerInScope,
  canDecide,
  isOnlyCeoException,
  isOwn,
  needsOnlyCeoFacts,
  type ApproverAction,
  type Decider,
  type OnlyCeoFacts,
  type SubmissionToDecide,
} from "./domain/approval-policy";
import { RefusedError } from "./domain/errors";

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
  workOf: null,
  isDirect: false,
  onlyCeoFacts: null,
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

// A re-entry is the sender's, of the work of a person who has left (D-36).
const LEFT = "worker-left";
type Manager = OnlyCeoFacts["jobManager"];
const manager = (userId: string, role: Manager["role"] = "pm", status: Manager["status"] = "active"): Manager => ({
  userId,
  role,
  status,
});
const MANAGERS = {
  "the sender": manager(CEO.userId, "ceo"),
  // They have returned and manage the job: still not someone who may decide their own work.
  "the author": manager(LEFT),
  "another PM": manager("pm-2"),
  "another CEO": manager("ceo-2", "ceo"),
  archived: manager("pm-2", "pm", "deactivated"),
  invited: manager("pm-2", "pm", "invited"),
  "made a worker": manager("pm-2", "worker"),
} satisfies Record<string, Manager>;
/** Who is active beside the sender. */
const CEOS = {
  nobody: [],
  "the author back as a CEO": [LEFT],
  "a third CEO": ["ceo-3"],
  "the author and a third CEO": [LEFT, "ceo-3"],
} satisfies Record<string, string[]>;

const facts = (who: keyof typeof MANAGERS, others: keyof typeof CEOS = "nobody"): OnlyCeoFacts => ({
  activeCeoIds: [CEO.userId, ...CEOS[others]],
  jobManager: MANAGERS[who],
});
const reEntry = (over: Partial<SubmissionToDecide> = {}): Partial<SubmissionToDecide> => ({
  submitterId: CEO.userId,
  workOf: LEFT,
  ...over,
});
const names = <T extends object>(of: T) => Object.keys(of) as (keyof T)[];

describe("rule 3: neither the sender nor the person whose work it is", () => {
  const ABLE: readonly string[] = ["another PM", "another CEO"];
  const rows = names(CEOS).flatMap((others) =>
    [false, true].flatMap((requiresCeo) =>
      names(MANAGERS).map((who) => ({
        others,
        requiresCeo,
        who,
        may: (others === "nobody" || others === "the author back as a CEO") && ((requiresCeo && who !== "another CEO") || !ABLE.includes(who)),
      })),
    ),
  );

  it.each(rows)(
    "a CEO's own re-entry, active beside them $others, CEO-only $requiresCeo, manager $who: decides $may",
    ({ others, requiresCeo, who, may }) => {
      const over = reEntry({ requiresCeo, onlyCeoFacts: facts(who, others) });
      expect(every(CEO, over)).toEqual(may ? allow : refuse("OWN_SUBMISSION"));
      expect(isOnlyCeoException(CEO, row(over))).toBe(may);
    },
  );

  it.each<[string, OnlyCeoFacts | null]>([
    ["no facts", null],
    ["a list of CEOs that is empty", { ...facts("another PM"), activeCeoIds: [] }],
    ["a list without the actor that names nobody who counts", { ...facts("another PM"), activeCeoIds: [LEFT] }],
  ])("throws a fault, not a refusal, given %s", (_what, onlyCeoFacts) => {
    const over = reEntry({ onlyCeoFacts });
    for (const use of [
      () => assertApproverAuthority("approve", CEO, row(over)),
      () => canDecide(CEO, row(over)),
      () => isOnlyCeoException(CEO, row(over)),
    ]) {
      expect(use).toThrow(Error);
      expect(use).not.toThrow(RefusedError);
    }
    // What is already so asks for nothing.
    expect(outcome("approve", CEO, { ...over, status: "approved" })).toBe("already");
  });

  it("finds the actor wherever the list names them", () => {
    const over = reEntry({ onlyCeoFacts: { ...facts("archived"), activeCeoIds: [LEFT, CEO.userId] } });
    expect(every(CEO, over)).toEqual(allow);
  });

  it("refuses on a list cut short of the actor that names another CEO", () => {
    const over = reEntry({ onlyCeoFacts: { ...facts("another PM"), activeCeoIds: ["ceo-3"] } });
    expect(every(CEO, over)).toEqual(refuse("OWN_SUBMISSION"));
  });

  it("asks for the facts of a CEO's own re-entry only", () => {
    expect(needsOnlyCeoFacts(CEO, row(reEntry()))).toBe(true);
    for (const [actor, over] of [
      [PM, reEntry({ submitterId: PM.userId })],
      [{ ...CEO, userId: "ceo-2" }, reEntry()],
      [CEO, { submitterId: CEO.userId }],
      [CEO, reEntry({ workOf: CEO.userId })],
    ] as const) {
      expect(needsOnlyCeoFacts(actor, row(over))).toBe(false);
    }
  });

  it("is no exception for a CEO who did not send it, facts or none", () => {
    const other = { ...CEO, userId: "ceo-2" };
    for (const onlyCeoFacts of [null, facts("archived"), { ...facts("archived"), activeCeoIds: [other.userId] }]) {
      const over = reEntry({ requiresCeo: true, onlyCeoFacts });
      expect(isOnlyCeoException(other, row(over))).toBe(false);
      expect(every(other, over)).toEqual(allow);
    }
  });

  // Each row has every fact the exception could want: what refuses is who is asking.
  const open = { requiresCeo: true, onlyCeoFacts: facts("archived") };
  it.each<[string, Decider, Partial<SubmissionToDecide>]>([
    ["a CEO's own item that is no re-entry", CEO, { ...open, submitterId: CEO.userId }],
    ["a CEO's own work, entered again by another", CEO, { ...open, submitterId: "ceo-2", workOf: CEO.userId }],
    ["a CEO who is both sender and work_of", CEO, reEntry({ ...open, workOf: CEO.userId })],
    ["a PM's own re-entry", PM, reEntry({ ...open, submitterId: PM.userId })],
    ["a PM's own work, entered again by another", PM, reEntry({ ...open, workOf: PM.userId })],
    ["a PM's own item", PM, { ...open, submitterId: PM.userId }],
  ])("refuses %s", (_what, actor, over) => {
    expect(every(actor, over)).toEqual(refuse("OWN_SUBMISSION"));
    expect(isOnlyCeoException(actor, row(over))).toBe(false);
    expect(isOwn(actor, row(over))).toBe(true);
  });

  it("calls own what the actor sent or did the work of, and nothing else", () => {
    expect(isOwn(CEO, row())).toBe(false);
    expect(isOwn(PM, row(reEntry()))).toBe(false);
  });

  it("leaves everyone else to rules 1, 2 and 4", () => {
    const over = reEntry({ onlyCeoFacts: facts("another PM") });
    expect(every(PM, over)).toEqual(allow);
    expect(every(PM, { ...over, requiresCeo: true })).toEqual(refuse("CEO_REQUIRED"));
    expect(every(PM, { ...over, actorManagesJob: false })).toEqual(refuse("NOT_FOUND"));
    expect(isOnlyCeoException(PM, row(over))).toBe(false);
  });

  it("gives the exception to no one but a signed-in human", () => {
    const over = reEntry({ onlyCeoFacts: facts("archived") });
    expect(every({ ...CEO, causationId: "an-event" }, over)).toEqual(refuse("FORBIDDEN"));
    expect(every({ ...CEO, kind: "system" }, over)).toEqual(refuse("FORBIDDEN"));
    expect(every({ ...CEO, role: "worker" }, over)).toEqual(refuse("FORBIDDEN"));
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
