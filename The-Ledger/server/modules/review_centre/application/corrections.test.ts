import { describe, expect, it } from "vitest";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { submitExpense } from "./submit-expense";
import { submitReport } from "./submit-report";
import { submitTimesheet, type TimesheetCorrectionDependencies } from "./timesheet-correction";

/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const RATE_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;

// The order of a correction, what it copies and what it writes to the audit log and the outbox, with
// no database: api/intake.db.test.ts has the stored rows.

const ME = "11111111-1111-4111-8111-111111111111";
const JOB = "55555555-5555-4555-8555-555555555555";
const OLD_JOB = "22222222-2222-4222-8222-222222222222";
const SHIFT = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";
const REF = "66666666-6666-4666-8666-666666666666";

const context = {
  companyId: "c",
  actor: { kind: "user", userId: ME, role: "worker" },
  causation: null,
} as unknown as ExecutionContext;

const price = { rate: "7391.17", rateCurrency: "GBP", rateSource: "worker_profile", rateSetBy: "c" };

function world({ previousJob = JOB, live = false, shiftHours = 8 } = {}) {
  const calls: string[] = [];
  const audit: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const written: Record<string, unknown>[] = [];
  const note = <T>(name: string, value: T) => async () => {
    calls.push(name);
    return value;
  };
  const insert = async (_uow: unknown, row: Record<string, unknown>) => {
    calls.push("insert");
    written.push(row);
    return "inserted";
  };
  const uow = {
    audit: { append: async (entry: Record<string, unknown>) => void audit.push(entry) },
    events: { record: async (event: Record<string, unknown>) => void events.push(event) },
  } as unknown as UnitOfWork;
  const row = {
    submissionId: ID, type: "timesheet", jobId: JOB, shiftId: SHIFT, status: "pending_review", openedAt: null,
    submittedAt: new Date("2026-03-02T09:00:00Z"), rejectedSubmissionRef: REF, rejectionReason: null,
    position: { at: "2026-03-02T09:00:00.000000Z", id: ID },
  };
  const previous = {
    submissionId: REF, type: "expense", jobId: previousJob, submitterId: ME, workOf: null, status: "rejected",
    requiresCeo: true,
  };
  const deps = {
    run: (_context: unknown, work: (unit: UnitOfWork) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: note("user", undefined) },
    jobs: {
      lockJobForSubmission: async (_uow: unknown, id: string) => (calls.push(`job ${id[0]}`), "active"),
      wasEverAssigned: note("assigned", true),
      getLastRemoval: note("removal", { removedAt: new Date(0), itemsUntil: new Date(0) }),
      getLimitLiftedAt: note("lift", null),
      getShiftRecord: note("shift", {
        jobId: JOB, workerId: ME, startedAt: new Date("2026-03-01T08:00:00Z"),
        endedAt: new Date(Date.parse("2026-03-01T08:00:00Z") + shiftHours * 3_600_000), breakMinutes: 30,
      }),
      getJobContexts: note("jobs", [{ jobId: JOB, status: "active" }]),
    },
    intake: {
      now: note("now", new Date("2026-03-02T10:00:00Z")),
      findHeader: note("replay", null),
      lineageOfShift: note("lineage", { live, latestRejected: REF, latest: { submissionId: REF, status: "rejected" } }),
      hasCorrection: note("corrected", false),
      countedFor: note("count", { items: [], files: [] }),
    },
    reviews: {
      findHeader: note("previous", previous),
      lockHeader: note("lock", previous),
      listChain: note("chain", [{ submittedAt: new Date("2026-03-02T09:00:00Z") }]),
    },
    timesheets: {
      findShiftFacts: note("facts", {
        assignmentId: "a", recordedBy: ME, removedAt: null, startedAt: new Date(0), endedAt: new Date(1000),
      }),
      insertTimesheet: async (_uow: unknown, sheet: Record<string, unknown>) => (await insert(_uow, sheet), true),
    },
    pricing: { findPrice: note("price", { ...price, billableSeconds: 10, grossValue: "1.00" }) },
    expenses: { insertExpense: insert },
    reports: { insertReport: insert },
    mine: {
      listSubmissions: note("view", [row]),
      contentsOf: note("contents", {
        timesheets: new Map([[ID, { workedSeconds: 3600 }]]), reports: new Map(), files: new Map(), expenses: new Map(),
      }),
      correctionFacts: note("correctable", { lineages: new Map(), corrected: new Set() }),
    },
    usageCatalogue: {},
  } as unknown as TimesheetCorrectionDependencies;
  return { deps, calls, audit, events, written };
}

const timesheet = {
  submissionId: ID, shiftId: SHIFT, rejectedSubmissionRef: REF, workedSeconds: 3600, breakMinutes: 15,
  notes: " MARKER words ", offlineQueued: false,
};
const expense = {
  submissionId: ID, jobId: JOB, amount: "1", category: "travel", dateIncurred: "2026-03-02",
  description: "MARKER words", billableToClient: false, offlineQueued: false, rejectedSubmissionRef: REF,
};
const report = {
  submissionId: ID, shiftId: SHIFT, rejectedSubmissionRef: REF, workSummary: "MARKER words", stockLines: [],
  equipmentLines: [], observations: [], photos: [], offlineQueued: false,
};
const types = (audit: Record<string, unknown>[]) => audit.map((entry) => entry.entryType);

describe("a correction of hours (UC4-02)", () => {
  it("locks the job and then the predecessor, copies the price and answers no money", async () => {
    const { deps, calls, written, audit, events } = world();
    const answer = await submitTimesheet(deps, context, timesheet);
    expect(calls).toEqual([
      "user", "shift", "job 5", "replay", "lineage", "lock", "lineage", "lift", "count", "now", "facts", "price",
      "insert", "view", "contents", "correctable", "jobs",
    ]);
    expect(written[0]).toMatchObject({
      ...price, assignmentId: "a", workedSeconds: 3600, breakMinutes: 15, notes: "MARKER words",
      rejectedSubmissionRef: REF, requiresCeo: false, workerId: ME, jobId: JOB,
    });
    expect(JSON.stringify(answer)).not.toMatch(RATE_MARK);
    expect(types(audit)).toEqual([
      "timesheet_resubmitted", "submission_correction_created", "submission_resubmitted", "timesheet_pending_review",
      "submission_pending_review",
    ]);
    expect(audit[0]).toMatchObject({ newValue: { rejectedSubmissionRef: REF }, sourceObjectType: "Timesheet" });
    expect(events).toEqual([
      {
        eventType: "TimesheetResubmitted", sourceObjectType: "Timesheet", sourceObjectId: ID, jobId: JOB,
        payload: { submissionId: ID, jobId: JOB, submitterId: ME, requiresCeo: false, rejectedSubmissionRef: REF },
      },
    ]);
    expect(JSON.stringify([audit, events])).not.toContain("MARKER");
  });

  it("takes a long shift's own clocked time and not a second more", async () => {
    // 20 hours less the 30 minutes of break the shift itself recorded.
    const clocked = 70_200;
    const over = world({ shiftHours: 20 });
    await expect(submitTimesheet(over.deps, context, { ...timesheet, workedSeconds: clocked + 1 })).rejects.toMatchObject({
      code: "HOURS_ABOVE_LIMIT", details: { maxSeconds: clocked },
    });
    const at = world({ shiftHours: 20 });
    await submitTimesheet(at.deps, context, { ...timesheet, workedSeconds: clocked });
    expect(at.written[0]).toMatchObject({ workedSeconds: clocked });
  });

  it("refuses a break as long as the shift may be, as a fault of that field", async () => {
    const { deps, written } = world();
    await expect(submitTimesheet(deps, context, { ...timesheet, breakMinutes: 960 })).rejects.toMatchObject({
      field: "breakMinutes",
    });
    expect(written).toEqual([]);
  });

  it("writes nothing while one of the shift's timesheets is live", async () => {
    const { deps, written } = world({ live: true });
    await expect(submitTimesheet(deps, context, timesheet)).rejects.toMatchObject({ code: "TIMESHEET_EXISTS" });
    expect(written).toEqual([]);
  });
});

describe("a correction of a cost", () => {
  it("locks both jobs in id order, inherits the CEO and names the job it left", async () => {
    const { deps, calls, written, audit, events } = world({ previousJob: OLD_JOB });
    // The grace period holds a moved cost as a first one.
    await expect(submitExpense(deps, context, expense)).rejects.toMatchObject({ code: "GRACE_PERIOD_ENDED" });
    expect(calls.slice(0, 4)).toEqual(["user", "previous", "job 2", "job 5"]);
    Object.assign(deps.jobs, { getLastRemoval: async () => null });
    await submitExpense(deps, context, expense);
    expect(written[0]).toMatchObject({ rejectedSubmissionRef: REF, requiresCeo: true });
    expect(types(audit)).toEqual([
      "expense_resubmitted", "submission_correction_created", "submission_resubmitted", "expense_pending_review",
      "submission_pending_review",
    ]);
    expect(audit[0]).toMatchObject({ newValue: { rejectedSubmissionRef: REF, amount: "1.00", previousJobId: OLD_JOB } });
    expect(events[0]).toMatchObject({
      eventType: "ExpenseResubmitted", payload: { rejectedSubmissionRef: REF, workOf: null },
    });
    expect(JSON.stringify([audit, events])).not.toContain("MARKER");
  });

  it("is not held by the grace period of the job it moves to where its chain began in time", async () => {
    const { deps, written } = world({ previousJob: OLD_JOB });
    const began = [{ submittedAt: new Date(-1) }, { submittedAt: new Date("2026-03-02T09:00:00Z") }];
    Object.assign(deps.reviews, { listChain: async () => began });
    await submitExpense(deps, context, expense);
    expect(written).toHaveLength(1);
  });

  it("locks in id order when the new job's id is the lower one", async () => {
    const { deps, calls } = world({ previousJob: "99999999-9999-4999-8999-999999999999" });
    Object.assign(deps.jobs, { getLastRemoval: async () => null });
    await submitExpense(deps, context, expense);
    expect(calls.filter((name) => name.startsWith("job "))).toEqual(["job 5", "job 9"]);
  });

  it("is not held by the grace period on its own job, and names no job it left", async () => {
    const { deps, calls, audit } = world();
    await submitExpense(deps, context, expense);
    expect(calls.filter((name) => name.startsWith("job "))).toEqual(["job 5"]);
    expect(calls.indexOf("lock")).toBeGreaterThan(calls.indexOf("replay"));
    expect(audit[0]).not.toHaveProperty("newValue.previousJobId");
  });
});

describe("a correction of a report", () => {
  it("locks the predecessor, reads the shift again and records a resubmission", async () => {
    const { deps, calls, audit, events } = world();
    await submitReport(deps, context, report);
    expect(calls.slice(0, 7)).toEqual(["user", "shift", "job 5", "replay", "lineage", "lock", "lineage"]);
    expect(types(audit)).toEqual([
      "report_resubmitted", "submission_correction_created", "submission_resubmitted", "report_pending_review",
      "submission_pending_review",
    ]);
    expect(audit[0]).toMatchObject({ newValue: { rejectedSubmissionRef: REF, shiftId: SHIFT, observations: 0 } });
    expect(events[0]).toMatchObject({ eventType: "ReportResubmitted", payload: { workOf: null } });
  });
});

describe("a re-entry (§4.16)", () => {
  const AUTHOR = "77777777-7777-4777-8777-777777777777";
  const manager = { ...context, actor: { kind: "user", userId: ME, role: "pm" } } as unknown as ExecutionContext;

  /** The referenced row is another's, its author gone or here, the sender a PM of the job or not. */
  function entering(type: "report" | "expense", { status = "deactivated", manages = true } = {}) {
    const made = world();
    const row = {
      submissionId: REF, type, jobId: JOB, shiftId: SHIFT, submitterId: AUTHOR, workOf: null, status: "rejected",
      requiresCeo: false,
    };
    Object.assign(made.deps.reviews, { findHeader: async () => row, lockHeader: async () => row });
    Object.assign(made.deps.jobs, {
      isJobManager: async () => manages,
      getShiftRecord: async () => ({
        jobId: JOB, workerId: AUTHOR, startedAt: new Date(0), endedAt: new Date(1000), breakMinutes: 0,
      }),
    });
    Object.assign(made.deps, { users: { getUserContexts: async () => [{ userId: AUTHOR, status, role: "worker" }] } });
    return made;
  }

  it.each(["report", "expense"] as const)("stores a %s as the departed author's work, and says whose", async (type) => {
    const { deps, written, audit, events } = entering(type);
    await (type === "report" ? submitReport(deps, manager, report) : submitExpense(deps, manager, expense));
    expect(written[0]).toMatchObject({ submitterId: ME, workOf: AUTHOR, rejectedSubmissionRef: REF });
    expect(audit[0]).toMatchObject({ entryType: `${type}_resubmitted`, newValue: { workOf: AUTHOR } });
    expect(events[0]).toMatchObject({ payload: { submitterId: ME, workOf: AUTHOR } });
  });

  it.each(["report", "expense"] as const)("takes no %s while its author is here, nor from another's manager", async (type) => {
    const send = (made: ReturnType<typeof entering>) =>
      type === "report" ? submitReport(made.deps, manager, report) : submitExpense(made.deps, manager, expense);
    const here = entering(type, { status: "active" });
    await expect(send(here)).rejects.toMatchObject({ code: "CORRECTION_NOT_ALLOWED" });
    const stranger = entering(type, { manages: false });
    // To them the reference is an unknown one.
    Object.assign(stranger.deps.jobs, { getLastRemoval: async () => null });
    await expect(send(stranger)).rejects.toMatchObject({ code: type === "report" ? "SHIFT_NOT_FOUND" : "NOT_FOUND" });
    expect([here.written, stranger.written]).toEqual([[], []]);
  });
});
