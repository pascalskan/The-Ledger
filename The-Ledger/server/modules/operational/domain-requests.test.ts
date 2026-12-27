import { describe, expect, it } from "vitest";
import { InvalidValueError } from "./domain/errors";
import type { UserId } from "./domain/ids";
import { JOB_STATUSES, type JobStatus } from "./domain/job";
import type { JobId } from "./domain/job-ids";
import { Rate, type BaseRate } from "./domain/rate";
import { overLimit, REQUEST_LIMITS, windowLimits } from "./domain/record-limit";
import { RefusalError } from "./domain/refusals";
import {
  blockerOf,
  checkCancellationRequest,
  checkRateRequest,
  DecisionNote,
  parseRateRequestKind,
  parseRequestId,
  parseRequestStatus,
  planApprovedRate,
  planDecision,
  RequestNote,
  REQUEST_STATUSES,
  requireRepeat,
  seenRatesAreCurrent,
  type BlockerFacts,
  type Decision,
  type DecisionFacts,
} from "./domain/requests";
import {
  changesSpecialRate,
  latestSpecialRate,
  planSpecialRate,
  resolveRate,
  type SpecialRate,
} from "./domain/special-rate";

// Phase 3 spec §3.5, §4.5, §4.6, §4.13.

const w1 = "w1" as UserId;
const pm = "p1" as UserId;
const ceo = "c1" as UserId;
const j1 = "j1" as JobId;

const base = (rateId: string, amount: string, at: bigint, seq: bigint): BaseRate => ({
  rateId, workerId: w1, rate: new Rate(amount), currency: "GBP", setBy: ceo, setAtMicros: at, seq,
});
const special = (jobRateId: string, amount: string | null, at: bigint, seq: bigint): SpecialRate => ({
  jobRateId, jobId: j1, workerId: w1, rate: amount === null ? null : new Rate(amount), currency: "GBP",
  setBy: "c2" as UserId, setAtMicros: at, seq,
});

function code(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(RefusalError);
    return (error as RefusalError).code;
  }
}

describe("the rate of a job and worker", () => {
  const bases = [base("b1", "10", 100n, 1n), base("b2", "11", 200n, 2n)];
  const at = (rows: SpecialRate[], moment: bigint) => {
    const found = resolveRate(bases, rows, moment);
    return [found?.rate.value, found?.source, found?.setBy];
  };

  it("is the base rate without a special one", () => {
    expect(at([], 150n)).toEqual(["10.00", "worker_profile", ceo]);
    expect(at([], 200n)).toEqual(["11.00", "worker_profile", ceo]);
    // Before the first base row, the first applies.
    expect(at([], 1n)).toEqual(["10.00", "worker_profile", ceo]);
  });

  it("is the special rate in force, from the moment it was set and not before", () => {
    const rows = [special("s1", "20", 150n, 1n)];
    expect(at(rows, 149n)).toEqual(["10.00", "worker_profile", ceo]);
    expect(at(rows, 150n)).toEqual(["20.00", "job_assignment_override", "c2"]);
    expect(at(rows, 500n)).toEqual(["20.00", "job_assignment_override", "c2"]);
  });

  it("goes back to the base rate on a removal, never to an older special one", () => {
    const rows = [special("s2", null, 160n, 2n), special("s1", "20", 150n, 1n)];
    expect(at(rows, 159n)).toEqual(["20.00", "job_assignment_override", "c2"]);
    expect(at(rows, 160n)).toEqual(["10.00", "worker_profile", ceo]);
    expect(at(rows, 300n)).toEqual(["11.00", "worker_profile", ceo]);
  });

  it("takes the newest of equal times by seq", () => {
    expect(at([special("a", "20", 150n, 2n), special("b", "21", 150n, 1n)], 150n)[0]).toBe("20.00");
    expect(latestSpecialRate([special("a", "20", 150n, 9n), special("b", "21", 150n, 10n)])?.jobRateId).toBe("b");
  });

  it("is null only without any rate", () => {
    expect(resolveRate([], [], 1n)).toBeNull();
    expect(latestSpecialRate([])).toBeNull();
  });

  it("refuses rows of two jobs or two workers", () => {
    const otherJob = { ...special("x", "20", 150n, 2n), jobId: "j2" as JobId };
    const otherWorker = { ...special("y", "20", 900n, 3n), workerId: "w2" as UserId };
    for (const other of [otherJob, otherWorker]) {
      expect(() => latestSpecialRate([special("s", "20", 100n, 1n), other])).toThrow("more than one");
      expect(() => resolveRate(bases, [special("s", "20", 100n, 1n), other], 150n)).toThrow("more than one");
    }
    // A special row of another worker than the base rows, in force or not.
    expect(() => resolveRate(bases, [otherWorker], 950n)).toThrow("different workers");
    expect(() => resolveRate(bases, [otherWorker], 150n)).toThrow("different workers");
  });

  it("changes a special rate only against the special rows", () => {
    expect(changesSpecialRate(null, null)).toBe(false);
    expect(changesSpecialRate(special("s", null, 1n, 1n), null)).toBe(false);
    expect(changesSpecialRate(null, new Rate("10"))).toBe(true);
    expect(changesSpecialRate(special("s", null, 1n, 1n), new Rate("10"))).toBe(true);
    expect(changesSpecialRate(special("s", "10", 1n, 1n), null)).toBe(true);
    expect(changesSpecialRate(special("s", "10", 1n, 1n), new Rate("10.00"))).toBe(false);
    expect(changesSpecialRate(special("s", "10", 1n, 1n), new Rate("10.01"))).toBe(true);
  });

  it("is set by the CEO, not on their own pay, on an open job from a current assignment", () => {
    const facts = { ownPay: false, assignmentIsCurrent: true, latest: null, requested: new Rate("10") };
    const run = (status: JobStatus, change = {}) => code(() => planSpecialRate("ceo", status, { ...facts, ...change }));
    expect(JOB_STATUSES.map((s) => run(s))).toEqual([
      undefined, undefined, undefined, undefined, "JOB_NOT_OPEN", "JOB_NOT_OPEN",
    ]);
    expect(run("closed", { ownPay: true, requested: null })).toBe("OWN_PAY");
    expect(run("active", { assignmentIsCurrent: false })).toBe("NOT_ASSIGNED");
    expect(planSpecialRate("ceo", "closed", { ...facts, requested: null })).toEqual({ changed: false });
    for (const role of ["pm", "worker", null] as const) {
      expect(code(() => planSpecialRate(role, "active", facts))).toBe("FORBIDDEN");
    }
  });
});

describe("request values and repeats", () => {
  it("reads codes and ids", () => {
    expect(parseRateRequestKind("special")).toBe("special");
    for (const status of REQUEST_STATUSES) expect(parseRequestStatus(status)).toBe(status);
    expect(() => parseRateRequestKind("base")).toThrow(InvalidValueError);
    expect(parseRequestId("3F2B1C4D-5E6F-4A7B-8C9D-0E1F2A3B4C5D")).toBe("3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
  });

  it.each([RequestNote, DecisionNote])("limits %o to 1,000 code points over several lines", (Note) => {
    expect(new Note("a\nb").value).toBe("a\nb");
    expect(new Note("\u{1F600}".repeat(1000)).value).toHaveLength(2000);
    expect(() => new Note("a".repeat(1001))).toThrow(InvalidValueError);
    expect(() => new Note("")).toThrow(InvalidValueError);
  });

  it("repeats only for the same requester and target", () => {
    const stored = { requestedBy: pm, jobId: j1, kind: "special" as const, workerId: w1 };
    expect(code(() => requireRepeat(stored, { ...stored }))).toBeUndefined();
    for (const change of [{ requestedBy: ceo }, { jobId: "j2" as JobId }, { kind: "normal" as const }, { workerId: pm }]) {
      expect(code(() => requireRepeat(stored, { ...stored, ...change }))).toBe("ID_IN_USE");
    }
    expect(code(() => requireRepeat({ requestedBy: pm, jobId: j1 }, { requestedBy: pm, jobId: j1 }))).toBeUndefined();
  });
});

describe("asking", () => {
  const rate = { jobStatus: "active" as JobStatus, workerKnown: true, workerAssigned: true, ownPay: false, pendingOfTheirs: false };

  it("refuses a PM their own pay before anything about the job or worker (G3-147)", () => {
    for (const jobStatus of JOB_STATUSES) {
      const noProfile = { jobStatus, workerKnown: false, workerAssigned: false, ownPay: true, pendingOfTheirs: true };
      expect(code(() => checkRateRequest("pm", noProfile))).toBe("OWN_PAY");
    }
    expect(code(() => checkRateRequest("ceo", { ...rate, ownPay: true }))).toBe("FORBIDDEN");
  });

  it("then refuses a rate request in the order of §4.13", () => {
    const worst = { jobStatus: "closed" as const, workerKnown: false, workerAssigned: false, ownPay: false, pendingOfTheirs: true };
    const run = (facts: typeof rate) => code(() => checkRateRequest("pm", facts));
    expect(run(worst)).toBe("JOB_NOT_OPEN");
    expect(run({ ...worst, jobStatus: "active" })).toBe("NOT_FOUND");
    expect(run({ ...rate, workerAssigned: false, pendingOfTheirs: true })).toBe("NOT_ASSIGNED");
    expect(run({ ...rate, pendingOfTheirs: true })).toBe("REQUEST_PENDING");
    expect(run({ ...rate, jobStatus: "pending_closure" })).toBeUndefined();
    expect(run({ ...rate, jobStatus: "cancelled" })).toBe("JOB_NOT_OPEN");
  });

  it("asks for a cancellation only where the PM cannot cancel alone", () => {
    const run = (jobStatus: JobStatus, presentLosses = 0) =>
      code(() => checkCancellationRequest("pm", { jobStatus, presentLosses, pendingOfTheirs: false }));
    expect(JOB_STATUSES.map((s) => run(s))).toEqual([
      "REQUEST_NOT_NEEDED", "REQUEST_NOT_NEEDED", undefined, "INVALID_TRANSITION", "JOB_NOT_OPEN", "JOB_NOT_OPEN",
    ]);
    expect(run("draft", 1)).toBeUndefined();
    expect(run("scheduled", 1)).toBeUndefined();
    expect(code(() => checkCancellationRequest("pm", { jobStatus: "active", presentLosses: 0, pendingOfTheirs: true }))).toBe(
      "REQUEST_PENDING",
    );
  });

  it.each(["ceo", "worker", null] as const)("is not for role %s", (role) => {
    expect(code(() => checkRateRequest(role, rate))).toBe("FORBIDDEN");
    expect(code(() => checkCancellationRequest(role, { jobStatus: "active", presentLosses: 0, pendingOfTheirs: false }))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("blockers", () => {
  const good = {
    status: "pending", jobStatus: "active", jobPmId: pm, requestedBy: pm,
    requester: { status: "active", role: "pm" },
  } as const;
  const rate: BlockerFacts = { ...good, type: "rate", workerAssigned: true, workerDeactivated: false };
  const cancellation: BlockerFacts = { ...good, type: "cancellation" };

  it("lets a sound request through", () => {
    expect(blockerOf(rate)).toBeNull();
    expect(blockerOf(cancellation)).toBeNull();
  });

  it("names the job's status, pending closure for a cancellation only", () => {
    for (const type of [rate, cancellation]) {
      expect(blockerOf({ ...type, jobStatus: "closed" })).toBe("job_closed");
      expect(blockerOf({ ...type, jobStatus: "cancelled" })).toBe("job_cancelled");
    }
    expect(blockerOf({ ...cancellation, jobStatus: "pending_closure" })).toBe("job_pending_closure");
    expect(blockerOf({ ...rate, jobStatus: "pending_closure" })).toBeNull();
  });

  it("names the requester and the worker", () => {
    for (const requester of [
      { status: "deactivated", role: "pm" },
      { status: "invited", role: "pm" },
      { status: "active", role: "worker" },
    ] as const) {
      expect(blockerOf({ ...rate, requester })).toBe("requester_inactive");
    }
    // A CEO who is named on the job is its manager; a CEO who is not, is not.
    expect(blockerOf({ ...rate, requester: { status: "active", role: "ceo" } })).toBeNull();
    expect(blockerOf({ ...cancellation, jobPmId: ceo })).toBe("requester_not_manager");
    expect(blockerOf({ ...rate, workerAssigned: false, workerDeactivated: true })).toBe("worker_removed");
    expect(blockerOf({ ...rate, workerDeactivated: true })).toBe("worker_archived");
  });

  it("takes the first that applies", () => {
    const worst: BlockerFacts = {
      ...rate, jobPmId: ceo, requester: { status: "deactivated", role: "worker" },
      workerAssigned: false, workerDeactivated: true,
    };
    expect(blockerOf({ ...worst, jobStatus: "closed" })).toBe("job_closed");
    expect(blockerOf(worst)).toBe("requester_inactive");
    expect(blockerOf({ ...worst, requester: good.requester })).toBe("requester_not_manager");
  });

  it("is for pending requests only", () => {
    for (const status of ["approved", "declined", "withdrawn"] as const) {
      expect(blockerOf({ ...rate, status, jobStatus: "closed" })).toBeNull();
    }
  });
});

describe("decisions", () => {
  const pending: DecisionFacts = {
    status: "pending", requestedBy: pm, decidedBy: null, ownPay: false, blocker: null, rateChanged: false,
  };
  const run = (decision: Decision, change: Partial<DecisionFacts> = {}) => {
    const [role, actor] = decision === "withdrawn" ? (["pm", pm] as const) : (["ceo", ceo] as const);
    try {
      return planDecision(role, actor, decision, { ...pending, ...change }).changed ? "changed" : "same";
    } catch (error) {
      return (error as RefusalError).code;
    }
  };

  it("decides a pending request", () => {
    for (const decision of ["approved", "declined", "withdrawn"] as const) expect(run(decision)).toBe("changed");
  });

  it("answers the same decision by the same person before any other check", () => {
    const blocked = { ownPay: true, blocker: "job_closed" as const, rateChanged: true };
    expect(run("approved", { status: "approved", decidedBy: ceo, ...blocked })).toBe("same");
    expect(run("declined", { status: "declined", decidedBy: ceo, ...blocked })).toBe("same");
    expect(run("withdrawn", { status: "withdrawn", decidedBy: pm, ...blocked })).toBe("same");
    expect(run("approved", { status: "approved", decidedBy: "c9" as UserId })).toBe("REQUEST_NOT_PENDING");
    expect(run("declined", { status: "approved", decidedBy: ceo })).toBe("REQUEST_NOT_PENDING");
    expect(run("approved", { status: "withdrawn", decidedBy: pm, ...blocked })).toBe("REQUEST_NOT_PENDING");
  });

  it("checks own pay, then the blocker, then the rate", () => {
    const all = { ownPay: true, blocker: "worker_removed" as const, rateChanged: true };
    expect(run("approved", all)).toBe("OWN_PAY");
    expect(run("declined", all)).toBe("OWN_PAY");
    expect(run("approved", { ...all, ownPay: false })).toBe("REQUEST_BLOCKED");
    expect(run("approved", { rateChanged: true })).toBe("RATE_CHANGED");
    expect(run("declined", { ...all, ownPay: false })).toBe("changed");
    expect(run("withdrawn", all)).toBe("changed");
  });

  it("says which blocker", () => {
    try {
      planDecision("ceo", ceo, "approved", { ...pending, blocker: "worker_archived" });
    } catch (error) {
      expect((error as RefusalError).details).toEqual({ blocker: "worker_archived" });
    }
    expect.assertions(1);
  });

  it("lets the CEO decide and the requester withdraw", () => {
    expect(code(() => planDecision("pm", pm, "approved", pending))).toBe("FORBIDDEN");
    expect(code(() => planDecision("pm", pm, "declined", pending))).toBe("FORBIDDEN");
    expect(code(() => planDecision("ceo", ceo, "withdrawn", pending))).toBe("FORBIDDEN");
    expect(code(() => planDecision("pm", "p2" as UserId, "withdrawn", pending))).toBe("NOT_FOUND");
    expect(code(() => planDecision("worker", w1, "withdrawn", pending))).toBe("FORBIDDEN");
  });
});

describe("approving a rate", () => {
  const seen = { normalRateId: "b1", specialRateRowId: "s1" };

  it("needs what the CEO saw to be in force still", () => {
    expect(seenRatesAreCurrent("special", seen, { ...seen })).toBe(true);
    expect(seenRatesAreCurrent("special", { ...seen, specialRateRowId: "S1" }, seen)).toBe(true);
    expect(seenRatesAreCurrent("special", seen, { ...seen, normalRateId: "b2" })).toBe(false);
    expect(seenRatesAreCurrent("special", seen, { ...seen, specialRateRowId: "s2" })).toBe(false);
    expect(seenRatesAreCurrent("special", seen, { ...seen, specialRateRowId: null })).toBe(false);
    expect(seenRatesAreCurrent("special", { ...seen, specialRateRowId: null }, seen)).toBe(false);
    const none = { ...seen, specialRateRowId: null };
    expect(seenRatesAreCurrent("special", none, none)).toBe(true);
    expect(seenRatesAreCurrent("normal", none, seen)).toBe(true);
    expect(seenRatesAreCurrent("normal", none, { ...seen, normalRateId: "b2" })).toBe(false);
  });

  it("writes no row for a normal rate already in force", () => {
    const inForce = base("b1", "12.50", 1n, 1n);
    expect(planApprovedRate(new Rate("12.5"), { kind: "normal", inForce })).toEqual({
      writes: false, rateId: "b1", jobRateId: null,
    });
    expect(planApprovedRate(new Rate("13"), { kind: "normal", inForce })).toEqual({ writes: true });
  });

  it("writes a special row unless the special rows hold the amount", () => {
    const amount = new Rate("12.50");
    const approve = (latest: SpecialRate | null) => planApprovedRate(amount, { kind: "special", latest });
    expect(approve(null)).toEqual({ writes: true });
    expect(approve(special("s0", null, 1n, 1n))).toEqual({ writes: true });
    expect(approve(special("s1", "13", 1n, 1n))).toEqual({ writes: true });
    expect(approve(special("s2", "12.50", 1n, 1n))).toEqual({ writes: false, rateId: null, jobRateId: "s2" });
  });
});

describe("limits", () => {
  const now = new Date("2026-06-10T12:00:00.000Z");
  const DAY = 86_400_000;
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const many = (n: number, ms: number) => Array.from({ length: n }, () => ago(ms));

  it("are 50 a day and 100 a week for requests", () => {
    expect(overLimit([], now, REQUEST_LIMITS)).toBeNull();
    expect(overLimit(many(49, 1000), now, REQUEST_LIMITS)).toBeNull();
    expect(overLimit(many(50, 1000), now, REQUEST_LIMITS)).toEqual({ retryAfterSeconds: 86_399, exceeded: ["24h"] });
    expect(overLimit(many(99, 2 * DAY), now, REQUEST_LIMITS)).toBeNull();
    expect(overLimit(many(100, 2 * DAY), now, REQUEST_LIMITS)).toEqual({ retryAfterSeconds: 5 * 86_400, exceeded: ["7d"] });
  });

  it("counts a row until it is exactly one window old", () => {
    const limits = windowLimits(1, 100);
    expect(overLimit([ago(DAY)], now, limits)).toBeNull();
    expect(overLimit([ago(DAY - 1)], now, limits)).toEqual({ retryAfterSeconds: 60, exceeded: ["24h"] });
  });

  it("waits until enough rows have left, in any order, rounded up", () => {
    // Three counted and room for two: two of them must leave, so wait for the second oldest.
    const times = [ago(1000), ago(DAY - 500_000), ago(DAY - 200_500)];
    expect(overLimit(times, now, windowLimits(2, 100))).toEqual({ retryAfterSeconds: 500, exceeded: ["24h"] });
    expect(overLimit(times, now, windowLimits(3, 100))).toEqual({ retryAfterSeconds: 201, exceeded: ["24h"] });
  });

  it("waits for the longest of the exceeded windows", () => {
    const times = [...many(2, 6 * DAY), ago(1000)];
    expect(overLimit(times, now, windowLimits(1, 3))).toEqual({ retryAfterSeconds: 86_400, exceeded: ["24h", "7d"] });
    expect(overLimit(times, now, windowLimits(1, 1))).toEqual({
      retryAfterSeconds: 7 * 86_400 - 1,
      exceeded: ["24h", "7d"],
    });
  });

  it("counts a time a little ahead of now", () => {
    expect(overLimit([ago(-5000)], now, windowLimits(1, 9))?.retryAfterSeconds).toBe(86_405);
  });
});
