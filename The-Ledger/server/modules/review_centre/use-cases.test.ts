import { describe, expect, it } from "vitest";
import { AppError, type UnitOfWork } from "../../platform";
import type { ShiftEndedInput } from "../operational";
import { toHttpError } from "./api/errors";
import { createPendingSubmissions } from "./application/pending-submissions";
import { createShiftEnded, type ShiftTimesheetDependencies } from "./application/shift-timesheet";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { RefusedError } from "./domain/errors";

/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const RATE_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;

// UC4-01 and the three answers to Operational, with no database: ports.db.test.ts has the real chain.

const shift: ShiftEndedInput = {
  shiftId: "s", jobId: "j", assignmentId: "a", assignedAt: new Date("2026-03-01T00:00:00Z"), workerId: "w",
  startedAt: new Date("2026-03-02T08:00:00Z"), endedAt: new Date("2026-03-02T09:00:00Z"), breakMinutes: 0,
  notes: "Gate code 7", deviceId: null, offlineQueued: false, startReceivedAt: new Date("2026-03-02T08:00:00Z"),
  endReceivedAt: new Date("2026-03-02T09:00:00Z"), pmClosed: true, pmClosedBy: "p", pmCloseReason: "Left early",
  recordedBy: "w", removedAt: null, rate: "7391.17", rateCurrency: "GBP", rateSource: "worker_profile",
  rateSetBy: "c", lateAcceptance: null,
};

describe("a shift end", () => {
  const world = (job: { status: string; completedAt: Date | null } | null = { status: "active", completedAt: null }) => {
    const calls: [string, unknown][] = [];
    const note = (name: string) => async (value?: unknown) => {
      calls.push([name, value]);
      return "id";
    };
    const deps: ShiftTimesheetDependencies = {
      admitLate: async () => {
        calls.push(["admit", null]);
        return async (id) => void calls.push(["approve", id]);
      },
      timesheets: { insertTimesheet: async (_uow, row) => (calls.push(["insert", row]), true) },
      jobs: {
        getJobContext: async () => {
          calls.push(["job", null]);
          return job;
        },
      },
    };
    const uow = { audit: { append: note("audit") }, events: { record: note("event") } } as unknown as UnitOfWork;
    return { calls, run: (input: ShiftEndedInput) => createShiftEnded(deps).onShiftEnded(uow, input) };
  };

  it("reads the job, writes the timesheet, then two entries and one event, and answers its id", async () => {
    const { calls, run } = world();
    const id = await run(shift);
    expect(calls.map(([name]) => name)).toEqual(["job", "insert", "audit", "audit", "event"]);
    expect(calls[1]![1]).toMatchObject({ submissionId: id, workedSeconds: 3600, rate: "7391.17" });
    const about = { sourceObjectType: "Timesheet", sourceObjectId: id, jobId: "j", externalReference: "j" };
    expect(calls[2]![1]).toEqual({
      ...about,
      entryType: "timesheet_pending_review",
      newValue: {
        status: "pending_review", startedAt: "2026-03-02T08:00:00.000Z", endedAt: "2026-03-02T09:00:00.000Z",
        breakMinutes: 0, workedSeconds: 3600, rate: "7391.17", rateCurrency: "GBP", rateSource: "worker_profile",
        pmClosed: true, startsBeforeAssignment: false, endsAfterRemoval: false, endsAfterCompletion: false,
      },
    });
    expect(calls[3]![1]).toEqual({
      ...about,
      entryType: "submission_pending_review",
      newValue: { status: "pending_review", submissionType: "timesheet", requiresCeo: false },
    });
    expect(calls[4]![1]).toEqual({
      eventType: "TimesheetSubmitted", sourceObjectType: "Timesheet", sourceObjectId: id, jobId: "j",
      payload: { submissionId: id, jobId: "j", submitterId: "w", requiresCeo: false },
    });
    // Neither a note nor a reason reaches an entry or the event.
    expect(JSON.stringify(calls.slice(2))).not.toMatch(/Gate code|Left early/);
    expect(JSON.stringify(calls[4])).not.toMatch(RATE_MARK);
  });

  const late = { heldShiftId: "s", acceptedBy: "c", acceptedAt: new Date(), confirmedOverlaps: [] };

  it("asks who may accept first, names the held record on the timesheet, and approves it last", async () => {
    const { calls, run } = world({ status: "closed", completedAt: null });
    const id = await run({ ...shift, lateAcceptance: late });
    expect(calls.map(([name]) => name)).toEqual(["admit", "job", "insert", "audit", "audit", "event", "approve"]);
    expect(calls[2]![1]).toMatchObject({ heldShiftId: "s" });
    expect(calls[6]![1]).toBe(id);
  });

  it("is a fault to accept late hours of a job that is still open", async () => {
    const { calls, run } = world();
    const failure = await run({ ...shift, lateAcceptance: late }).catch((error: unknown) => error);
    expect(failure).not.toHaveProperty("status");
    expect(calls.map(([name]) => name)).toEqual(["admit", "job"]);
  });

  it.each(["closed", "cancelled"])("is a fault without a late acceptance on a job that is %s", async (status) => {
    const { calls, run } = world({ status, completedAt: null });
    const failure = await run(shift).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toHaveProperty("status");
    expect(calls.map(([name]) => name)).toEqual(["job"]);
  });

  it("is a fault, not a refusal, without its job", async () => {
    const { calls, run } = world(null);
    const failure = await run(shift).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AppError);
    expect(calls.map(([name]) => name)).toEqual(["job"]);
  });

  it("registers exactly its types, each about a job", () => {
    expect(Object.values(AUDIT_CATALOGUE)).toEqual([
      { type: "timesheet_pending_review", jobRequired: true },
      { type: "submission_pending_review", jobRequired: true },
      { type: "timesheet_rejected", jobRequired: true },
      { type: "report_rejected", jobRequired: true },
      { type: "expense_rejected", jobRequired: true },
      { type: "submission_rejected", jobRequired: true },
      { type: "submission_withdrawn", jobRequired: true },
      { type: "submission_limit_reached", jobRequired: true },
      { type: "report_submitted", jobRequired: true },
      { type: "report_pending_review", jobRequired: true },
      { type: "expense_submitted", jobRequired: true },
      { type: "expense_pending_review", jobRequired: true },
      { type: "expense_direct_cost_added", jobRequired: true },
      { type: "issue_expense_linked", jobRequired: true },
      { type: "issue_submitted", jobRequired: true },
      ...["issue_acknowledged", "issue_in_progress", "issue_resolved", "issue_closed", "issue_ceo_closed"].map(
        (type) => ({ type, jobRequired: true }),
      ),
      ...[
        "timesheet_resubmitted", "report_resubmitted", "expense_resubmitted", "submission_correction_created",
        "submission_resubmitted",
        "timesheet_approved",
        "report_approved",
        "expense_approved",
        "submission_approved",
        "timesheet_billable_hours_adjusted",
        "timesheet_overlap_confirmed",
        "expense_receipt_override",
        "expense_billable_approved",
        "submission_corrected_on_top",
      ].map((type) => ({ type, jobRequired: true })),
    ]);
    expect(Object.values(EVENT_CATALOGUE)).toEqual(
      [
        "TimesheetSubmitted", "TimesheetRejected", "ReportRejected", "ExpenseRejected", "TimesheetWithdrawn",
        "ReportWithdrawn", "ExpenseWithdrawn", "ReportSubmitted", "ExpenseSubmitted", "IssueSubmitted",
        "IssueAcknowledged", "IssueInProgress", "IssueResolved", "IssueClosed", "TimesheetResubmitted",
        "ReportResubmitted", "ExpenseResubmitted",
        "TimesheetApproved", "ReportApproved", "ExpenseApproved", "SubmissionCorrected",
      ].map((type) => ({
        type,
        jobRequired: true,
      })),
    );
  });
});

describe("the three answers to Operational", () => {
  const port = createPendingSubmissions(
    {
      listUnsettled: async () => [
        { submissionId: "1", type: "timesheet", pending: true, status: "pending_review" },
        { submissionId: "2", type: "timesheet", pending: true, status: "pending_review" },
        { submissionId: "3", type: "expense", pending: true, status: "pending_review" },
        { submissionId: "4", type: "report", pending: false, status: "rejected" },
      ],
    },
    { listUnacknowledgedSerious: async (_uow, jobId) => [`issue of ${jobId}`] },
  );
  const uow = {} as UnitOfWork;

  it("counts the waiting by type, lists only the losses, and passes the problems on", async () => {
    expect(await port.countForJob(uow, "j")).toEqual({ timesheet: 2, report: 0, expense: 1 });
    expect(await port.lossesForJob(uow, "j")).toEqual([{ submissionId: "4", type: "report" }]);
    expect(await port.unacknowledgedSeriousIssues(uow, "j")).toEqual(["issue of j"]);
  });
});

describe("the refusals of the domain at a port", () => {
  it("become the platform's errors, and nothing else is changed", () => {
    expect(toHttpError(new RefusedError("OWN_SUBMISSION"))).toMatchObject({ code: "OWN_SUBMISSION", status: 403 });
    expect(toHttpError(new RefusedError("ALREADY_DECIDED"))).toMatchObject({ code: "ALREADY_DECIDED", status: 409 });
    const fault = new Error("fault");
    expect(toHttpError(fault)).toBe(fault);
  });
});
