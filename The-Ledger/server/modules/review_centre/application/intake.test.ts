import { describe, expect, it } from "vitest";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import type { ReviewDependencies } from "./context";
import { submitExpense } from "./submit-expense";
import { submitIssue } from "./submit-issue";
import { submitReport } from "./submit-report";

// The order of an intake and what it writes to the audit log and the event outbox (§7, §8), with no
// database: api/intake.db.test.ts has the stored rows and the refusals.

const ME = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const SHIFT = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";
const ISSUE = "55555555-5555-4555-8555-555555555555";

const context = {
  companyId: "c",
  actor: { kind: "user", userId: ME, role: "worker" },
  causation: null,
} as unknown as ExecutionContext;

interface Options {
  readonly status?: string;
  /** Items already on the job. */
  readonly stored?: number;
}

function world({ status = "active", stored = 0 }: Options = {}) {
  const calls: string[] = [];
  const audit: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const note = <T>(name: string, value: T) => async () => {
    calls.push(name);
    return value;
  };
  const uow = {
    audit: { append: async (entry: Record<string, unknown>) => void audit.push(entry) },
    events: { record: async (event: Record<string, unknown>) => void events.push(event) },
  } as unknown as UnitOfWork;
  const row = {
    submissionId: ID, type: "expense", jobId: JOB, shiftId: null, status: "pending_review", openedAt: null,
    submittedAt: new Date("2026-03-02T09:00:00Z"), rejectedSubmissionRef: null, rejectionReason: null,
    position: { at: "2026-03-02T09:00:00.000000Z", id: ID },
  };
  const deps = {
    run: (_context: unknown, work: (unit: UnitOfWork) => Promise<unknown>) => work(uow),
    authority: { lockAndConfirm: note("user", undefined) },
    jobs: {
      lockJobForSubmission: note("job", status),
      wasEverAssigned: note("assigned", true),
      getLastRemoval: note("removal", null),
      getLimitLiftedAt: note("lift", null),
      getShiftRecord: note("shift", { jobId: JOB, workerId: ME, endedAt: new Date() }),
      getJobContext: note("context", { siteId: "site" }),
      getJobContexts: note("jobs", [{ jobId: JOB, status }]),
    },
    intake: {
      now: note("now", new Date("2026-03-02T10:00:00Z")),
      findHeader: note("replay", null),
      lineageOfShift: note("lineage", { live: false, latestRejected: null, latest: null }),
      countedFor: note("count", {
        items: Array.from({ length: stored }, () => ({ at: new Date("2026-03-02T09:00:00Z"), jobId: JOB })),
        files: [],
      }),
    },
    issues: {
      findIssue: note("findIssue", null),
      insertIssue: note("insert", "inserted"),
    },
    expenses: { insertExpense: note("insert", "inserted") },
    reports: { insertReport: note("insert", "inserted") },
    notices: { recordNotice: note("notice", true) },
    mine: {
      listSubmissions: note("view", [row]),
      correctionFacts: note("correctable", { lineages: new Map(), corrected: new Set() }),
      contentsOf: note("contents", {
        timesheets: new Map(), reports: new Map(), files: new Map(),
        expenses: new Map([[ID, { amount: "600.00" }]]),
      }),
      listIssues: note("view", [{ issueId: ISSUE, status: "open", resolvedAt: null, createdAt: new Date() }]),
      filesOfIssues: note("files", new Map()),
    },
    usageCatalogue: {},
  } as unknown as ReviewDependencies;
  return { deps, calls, audit, events };
}

const expense = {
  submissionId: ID, jobId: JOB, amount: "600", category: "travel", dateIncurred: "2026-03-02",
  description: "MARKER words", billableToClient: false, offlineQueued: false,
};
const issue = {
  issueId: ISSUE, jobId: JOB, issueType: "access", severity: "safety", title: "MARKER title",
  description: "MARKER words", costRequest: true, photos: [], offlineQueued: false,
};
const report = {
  submissionId: ID, shiftId: SHIFT, workSummary: "MARKER words", stockLines: [], equipmentLines: [],
  observations: [{ type: "defect", description: "MARKER words", photos: [] }], photos: [], offlineQueued: false,
};
const types = (audit: Record<string, unknown>[]) => audit.map((entry) => entry.entryType);

describe("an intake", () => {
  it("locks the user and the job, reads the id, then judges and writes a cost", async () => {
    const { deps, calls, audit, events } = world();
    await submitExpense(deps, context, { ...expense, sourceIssueId: undefined });
    expect(calls).toEqual(["user", "job", "assigned", "replay", "removal", "now", "lift", "count", "now", "insert", "view", "contents", "correctable", "jobs"]);
    expect(types(audit)).toEqual(["expense_submitted", "expense_pending_review", "submission_pending_review"]);
    expect(audit[0]).toMatchObject({
      sourceObjectType: "Expense", sourceObjectId: ID, jobId: JOB, externalReference: JOB,
      newValue: {
        amount: "600.00", currency: "GBP", category: "travel", dateIncurred: "2026-03-02", billableToClient: false,
        assignmentRemovedAt: null, arrivedLate: false,
      },
    });
    expect(audit[2]).toMatchObject({ newValue: { submissionType: "expense", requiresCeo: true } });
    expect(events).toEqual([
      {
        eventType: "ExpenseSubmitted", sourceObjectType: "Expense", sourceObjectId: ID, jobId: JOB,
        payload: { submissionId: ID, jobId: JOB, submitterId: ME, requiresCeo: true },
      },
    ]);
    expect(JSON.stringify([audit, events])).not.toContain("MARKER");
  });

  it("writes a problem with its site, and a report with its counts, and no text of either", async () => {
    const problem = world();
    await submitIssue(problem.deps, context, issue);
    expect(types(problem.audit)).toEqual(["issue_submitted"]);
    expect(problem.audit[0]).toMatchObject({
      sourceObjectType: "Issue", siteId: "site",
      newValue: { status: "open", issueType: "access", severity: "safety", costRequest: true, assignmentRemovedAt: null },
    });
    expect(problem.events[0]).toMatchObject({
      eventType: "IssueSubmitted",
      payload: { issueId: ISSUE, jobId: JOB, siteId: "site", reporterId: ME, issueType: "access", severity: "safety", costRequest: true },
    });
    const work = world();
    work.deps.mine.listSubmissions = async () => [{ type: "expense", submissionId: ID } as never];
    await submitReport(work.deps, context, report);
    expect(types(work.audit)).toEqual(["report_submitted", "report_pending_review", "submission_pending_review"]);
    expect(work.audit[0]).toMatchObject({ newValue: { shiftId: SHIFT, stockLines: 0, equipmentLines: 0, observations: 1 } });
    expect(work.events[0]).toMatchObject({ eventType: "ReportSubmitted" });
    expect(JSON.stringify([problem.audit, problem.events, work.audit, work.events])).not.toContain("MARKER");
  });

  it("links a cost to its problem, naming the cost as the destination", async () => {
    const { deps, audit } = world();
    deps.issues.findIssue = async () => ({ jobId: JOB, reportedBy: ME }) as never;
    await submitExpense(deps, context, { ...expense, sourceIssueId: ISSUE });
    expect(audit[3]).toEqual({
      entryType: "issue_expense_linked", sourceObjectType: "Issue", sourceObjectId: ISSUE,
      destinationObjectType: "Expense", destinationObjectId: ID, jobId: JOB, externalReference: JOB, siteId: "site",
    });
  });

  it("writes one entry for a refusal that makes a notice, none for one that does not, and returns it", async () => {
    const first = world({ stored: 80 });
    const answer = await submitExpense(first.deps, context, expense);
    expect(answer).toMatchObject({ kind: "limited", details: { limits: ["job_items_day"], jobId: JOB } });
    expect(first.calls).not.toContain("insert");
    expect(types(first.audit)).toEqual(["submission_limit_reached"]);
    expect(first.audit[0]).toMatchObject({
      sourceObjectType: "SubmissionLimitNotice", jobId: JOB, newValue: { job_items_day: 80 },
    });
    const again = world({ stored: 80 });
    again.deps.notices.recordNotice = async () => false;
    expect(await submitIssue(again.deps, context, issue)).toMatchObject({ kind: "limited" });
    expect(again.audit).toEqual([]);
  });

  const passed = { removedAt: new Date("2026-03-01T00:00:00Z"), itemsUntil: new Date("2026-03-02T09:59:59Z") };

  it("holds a first item to the grace period, after the replay and before the job's state", async () => {
    const late = world({ status: "closed" });
    Object.assign(late.deps.jobs, { getLastRemoval: async () => passed });
    await expect(submitExpense(late.deps, context, expense)).rejects.toMatchObject({ code: "GRACE_PERIOD_ENDED" });
    await expect(submitIssue(late.deps, context, issue)).rejects.toMatchObject({ code: "GRACE_PERIOD_ENDED" });
    expect(late.calls).not.toContain("insert");
    // Stored before the period ended: answered again, without the period being read.
    const again = world();
    Object.assign(again.deps.jobs, { getLastRemoval: async () => passed });
    again.deps.issues.findIssue = async () => ({ ...issue, reportedBy: ME }) as never;
    Object.assign(again.deps, { files: { listForIssue: async () => [], listForSubmission: async () => [] } });
    expect(await submitIssue(again.deps, context, issue)).toMatchObject({ kind: "stored", created: false });
    expect(again.audit).toEqual([]);
  });

  it("marks a cost on a finished job as late", async () => {
    const { deps, audit } = world({ status: "cancelled" });
    await submitExpense(deps, context, expense);
    expect(audit[0]).toMatchObject({ newValue: { arrivedLate: true } });
  });

  it("refuses a file id in use from inside the unit, so that the header goes back", async () => {
    const { deps, audit } = world();
    deps.expenses.insertExpense = async () => "file_id_taken";
    await expect(submitExpense(deps, context, expense)).rejects.toMatchObject({ code: "FILE_ID_IN_USE" });
    expect(audit).toEqual([]);
  });

  // The database's own index would refuse the insert too: this pins the order, before the reference rule.
  it("says a shift has its report before anything about references", async () => {
    const { deps, calls } = world();
    Object.assign(deps.intake, { lineageOfShift: async () => ({ live: true, latestRejected: ID, latest: null }) });
    Object.assign(deps, { reviews: { lockHeader: async () => null } });
    await expect(submitReport(deps, context, report)).rejects.toMatchObject({ code: "REPORT_EXISTS" });
    expect(calls).not.toContain("insert");
  });

  it("reads an ended shift once, and one still open again under the job's lock", async () => {
    const ended = world();
    ended.deps.mine.listSubmissions = async () => [{ type: "expense", submissionId: ID } as never];
    await submitReport(ended.deps, context, report);
    expect(ended.calls.filter((name) => name === "shift")).toHaveLength(1);
    // Open at the first read, ended by the time the job is locked: the second read is what counts.
    const ending = world();
    ending.deps.mine.listSubmissions = ended.deps.mine.listSubmissions;
    let reads = 0;
    Object.assign(ending.deps.jobs, {
      getShiftRecord: async () => ({ jobId: JOB, workerId: ME, endedAt: (reads += 1) === 1 ? null : new Date() }),
    });
    await submitReport(ending.deps, context, report);
    expect(reads).toBe(2);
  });
});
