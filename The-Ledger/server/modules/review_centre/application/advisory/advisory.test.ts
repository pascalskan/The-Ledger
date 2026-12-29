import { describe, expect, it, vi } from "vitest";
import type { ExecutionContext, RunInTransaction, UnitOfWork } from "../../../../platform";
import type { PageFacts } from "../../domain/advisory-reads";
import type { SubmissionHeader, TimesheetFacts } from "../../domain/repositories";
import { createAnalytics, type AnalyticsDependencies } from "./analytics";
import { createPriorities, type QueueRow } from "./priorities";

const PM = "11111111-1111-1111-1111-111111111111";
const WORKER = "22222222-2222-2222-2222-222222222222";
const NOW = new Date("2026-03-20T12:00:00.000Z");

const context = (role: string) => ({ actor: { kind: "user", userId: PM, role }, causation: null }) as unknown as ExecutionContext;
const units = { count: 0 };
const run = (async (_context: unknown, work: (uow: UnitOfWork) => unknown) => {
  units.count++;
  return work({} as UnitOfWork);
}) as unknown as RunInTransaction;

const header = (id: string, type: SubmissionHeader["type"], extra: Partial<SubmissionHeader> = {}) =>
  ({
    submissionId: id,
    type,
    shiftId: type === "expense" ? null : `shift-${id}`,
    submittedAt: NOW,
    requiresCeo: false,
    offlineQueued: false,
    arrivedLate: false,
    workOf: null,
    rejectedSubmissionRef: null,
    ...extra,
  }) as SubmissionHeader;

const rowOf = (h: SubmissionHeader): QueueRow => ({
  header: h,
  key: { position: h.submissionId, id: h.submissionId },
  item: { submissionId: h.submissionId, type: h.type } as QueueRow["item"],
});

const hours = {
  workerId: WORKER,
  startedAt: new Date("2026-03-19T09:00:00.000Z"),
  endedAt: new Date("2026-03-19T17:00:00.000Z"),
  breakMinutes: 0,
  workedSeconds: 28_800,
  recordedBy: WORKER,
  pmClosedBy: null,
} as TimesheetFacts;

function facts(over: Partial<PageFacts<UnitOfWork>> = {}) {
  const none = async () => new Map<string, never>();
  const spies = {
    findTimesheets: vi.fn(over.findTimesheets ?? none),
    findFirstHours: vi.fn(over.findFirstHours ?? none),
    listIntersecting: vi.fn(over.listIntersecting ?? none),
    findExpenses: vi.fn(over.findExpenses ?? none),
    listRelatedExpenses: vi.fn(over.listRelatedExpenses ?? none),
    listFiles: vi.fn(over.listFiles ?? none),
    readClock: vi.fn(async () => NOW),
  };
  return spies;
}

describe("advisory priorities (Q4-09)", () => {
  it("keeps the queue's order and asks each fact once for the whole page, in one unit", async () => {
    units.count = 0;
    const page = [header("t", "timesheet"), header("r", "report"), header("e", "expense"), header("f", "expense")];
    const spies = facts({
      findTimesheets: async () => new Map([["t", hours]]),
      findFirstHours: async () =>
        new Map([["shift-t", { submissionId: "first", workedSeconds: 3600, breakMinutes: 0 }]]),
      findExpenses: async () =>
        new Map([
          ["e", { amount: "25.01", assignmentRemovedAt: null }],
          ["f", { amount: "25.01", assignmentRemovedAt: null }],
        ]),
      listFiles: async () =>
        new Map([
          ["r", [{ purpose: "report_photo", uploadedAt: null }]],
          // Declared and never arrived: still missing.
          ["e", [{ purpose: "receipt", uploadedAt: null }]],
          ["f", [{ purpose: "receipt", uploadedAt: NOW }]],
        ]),
      listRelatedExpenses: async () =>
        new Map([
          [
            "f",
            [
              {
                submissionId: "g",
                status: "approved" as const,
                requiresCeo: false,
                sameDay: true,
                sameCost: false,
                uncorrectedCeo: false,
              },
            ],
          ],
        ]),
    });
    const { priorities } = createPriorities({ run, queuePage: async () => page.map(rowOf), facts: spies });

    const rows = await priorities(context("pm"), {} as never);
    expect(rows.map((row) => [row.item.submissionId, row.item.band, row.item.reasons, row.item.checks])).toEqual([
      ["t", "high", ["hours_differ"], ["hours"]],
      ["r", "low", [], ["photos"]],
      ["e", "high", ["receipt_missing"], ["receipt"]],
      ["f", "low", [], ["related_expenses"]],
    ]);
    expect(units.count).toBe(1);
    for (const spy of Object.values(spies)) expect(spy).toHaveBeenCalledTimes(1);
    expect(spies.listFiles.mock.calls[0]![1]).toEqual(["r", "e", "f"]);
  });

  it("puts a cost only the CEO may decide high, for that alone", async () => {
    const spies = facts({ findExpenses: async () => new Map([["c", { amount: "5.00", assignmentRemovedAt: null }]]) });
    const page = [header("c", "expense", { requiresCeo: true })];
    const { priorities } = createPriorities({ run, queuePage: async () => page.map(rowOf), facts: spies });

    const [row] = await priorities(context("pm"), {} as never);
    expect([row!.item.band, row!.item.reasons]).toEqual(["high", ["requires_ceo"]]);
  });

  it.each(["worker", "client"])("is refused to a %s before anything is read", (role) => {
    const queuePage = vi.fn();
    const { priorities } = createPriorities({ run, queuePage, facts: facts() });
    expect(() => priorities(context(role), {} as never)).toThrow();
    expect(queuePage).not.toHaveBeenCalled();
  });
});

function analyticsDeps(decided: readonly string[], managed: readonly string[]) {
  const analytics = {
    countPending: vi.fn(async () => new Map([["expense" as const, 2]])),
    listDecidedJobIds: vi.fn(async () => decided),
    summariseDecisions: vi.fn(async () => ({
      counts: [{ type: "report" as const, outcome: "rejected" as const, count: 3 }],
      medianHours: 5.26,
    })),
    readClock: vi.fn(async () => NOW),
  };
  const deps = {
    run,
    pendingJobs: vi.fn(async () => ({ kind: "company" as const })),
    managedAmong: vi.fn(async () => managed),
    analytics,
  } satisfies AnalyticsDependencies;
  return deps;
}

const since = new Date("2026-02-18T12:00:00.000Z");

describe("advisory analytics (Q4-10)", () => {
  it("gives a CEO every decision of the last 30 days, with a zero for each type that has none", async () => {
    const deps = analyticsDeps([], []);
    expect(await createAnalytics(deps).analytics(context("ceo"))).toEqual({
      pending: { timesheet: 0, report: 0, expense: 2 },
      decisions: {
        timesheet: { approved: 0, rejected: 0 },
        report: { approved: 0, rejected: 3 },
        expense: { approved: 0, rejected: 0 },
      },
      medianHoursToDecision: 5.3,
    });
    expect(deps.analytics.summariseDecisions).toHaveBeenCalledWith(expect.anything(), { since, decidedBy: null }, null);
    expect(deps.analytics.listDecidedJobIds).not.toHaveBeenCalled();
  });

  it("gives a PM what they decided, on the jobs of those decisions that they manage now", async () => {
    const deps = analyticsDeps(["j1", "j2"], ["j2"]);
    await createAnalytics(deps).analytics(context("pm"));
    expect(deps.managedAmong).toHaveBeenCalledWith(expect.anything(), PM, ["j1", "j2"]);
    expect(deps.analytics.summariseDecisions).toHaveBeenCalledWith(expect.anything(), { since, decidedBy: PM }, ["j2"]);
  });

  it.each([
    [[], []],
    [["j1"], []],
  ])("gives a PM with no such job nothing, and asks for no sum (%o)", async (decided, managed) => {
    const deps = analyticsDeps(decided, managed);
    const answer = await createAnalytics(deps).analytics(context("pm"));
    expect([answer.medianHoursToDecision, answer.decisions.report.rejected]).toEqual([null, 0]);
    expect(deps.analytics.summariseDecisions).not.toHaveBeenCalled();
  });
});
