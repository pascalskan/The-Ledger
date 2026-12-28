import { describe, expect, it } from "vitest";
import {
  isAssignableWorker,
  isCurrent,
  parseAssignmentId,
  parseGraceDays,
  planAssignment,
  planRemoval,
} from "./domain/assignment";
import { addDays, type CalendarDate } from "./domain/calendar-date";
import { checkOverride, countsForConflicts, findClashes, indicatorClashes, type Holding } from "./domain/conflicts";
import { InvalidValueError, RefusedError } from "./domain/errors";
import type { UserId } from "./domain/ids";
import { JOB_STATUSES, type JobStatus } from "./domain/job";
import type { JobId } from "./domain/job-ids";
import { isInSchedule, parseScheduleWindow, scheduleBounds, SCHEDULE_STATUSES } from "./domain/schedule";

// Phase 3 spec §4.5, §4.12, §5.3.

const day = (text: string) => text as CalendarDate;
const range = (start: string, end: string | null = null) => ({ start: day(start), end: end === null ? null : day(end) });
const w1 = "w1" as UserId;
const w2 = "w2" as UserId;
const job = (name: string) => name as JobId;

function code(run: () => { changed: boolean }): string {
  try {
    return run().changed ? "changed" : "same";
  } catch (error) {
    expect(error).toBeInstanceOf(RefusedError);
    return (error as RefusedError).code;
  }
}

describe("assignments", () => {
  it("are current until removed", () => {
    expect(isCurrent({ removedAt: null })).toBe(true);
    expect(isCurrent({ removedAt: new Date(0) })).toBe(false);
  });

  it("parse their ids", () => {
    expect(parseAssignmentId("3F2B1C4D-5E6F-4A7B-8C9D-0E1F2A3B4C5D")).toBe("3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    expect(() => parseAssignmentId("x")).toThrow(InvalidValueError);
  });

  it.each([
    [true, "worker", "active", true],
    [true, "worker", "invited", true],
    [true, "worker", "deactivated", false],
    [false, "worker", "active", false],
    [true, "pm", "active", false],
    [true, "ceo", "active", false],
  ] as const)("profile %s, role %s, %s: may be assigned %s", (hasWorkerProfile, role, status, expected) => {
    expect(isAssignableWorker({ hasWorkerProfile, role, status })).toBe(expected);
  });

  const NO = "INVALID_TRANSITION";
  const DONE = "JOB_NOT_OPEN";

  it("are given on draft, scheduled and active jobs only", () => {
    const run = (status: JobStatus) =>
      code(() => planAssignment("pm", status, { alreadyAssigned: false, assignable: true }));
    expect(JOB_STATUSES.map(run)).toEqual(["changed", "changed", "changed", NO, DONE, DONE]);
  });

  it("answer an assigned worker before the job's status and eligibility", () => {
    for (const status of JOB_STATUSES) {
      expect(code(() => planAssignment("ceo", status, { alreadyAssigned: true, assignable: false }))).toBe("same");
    }
    expect(code(() => planAssignment("ceo", "draft", { alreadyAssigned: false, assignable: false }))).toBe("NOT_ELIGIBLE");
    expect(code(() => planAssignment("ceo", "closed", { alreadyAssigned: false, assignable: false }))).toBe(DONE);
  });

  it("are removed from an open job, not while a shift is open", () => {
    const run = (status: JobStatus) =>
      code(() => planRemoval("pm", status, { alreadyRemoved: false, shiftInProgress: false, currentAssignments: 2 }));
    expect(JOB_STATUSES.map(run)).toEqual(["changed", "changed", "changed", "changed", DONE, DONE]);
    const shift = { alreadyRemoved: false, shiftInProgress: true, currentAssignments: 1 };
    expect(code(() => planRemoval("ceo", "scheduled", shift))).toBe("SHIFT_IN_PROGRESS");
    expect(code(() => planRemoval("ceo", "cancelled", shift))).toBe(DONE);
  });

  it("keep the last worker of a scheduled job only", () => {
    const last = { alreadyRemoved: false, shiftInProgress: false, currentAssignments: 1 };
    const run = (status: JobStatus) => code(() => planRemoval("ceo", status, last));
    expect(JOB_STATUSES.map(run)).toEqual(["changed", "LAST_WORKER", "changed", "changed", DONE, DONE]);
  });

  it("answer a removed assignment as it is", () => {
    for (const status of JOB_STATUSES) {
      const gone = { alreadyRemoved: true, shiftInProgress: true, currentAssignments: 0 };
      expect(code(() => planRemoval("pm", status, gone))).toBe("same");
    }
  });

  it.each(["worker", null] as const)("are not role %s's to change", (role) => {
    expect(code(() => planAssignment(role, "draft", { alreadyAssigned: true, assignable: true }))).toBe("FORBIDDEN");
    expect(
      code(() => planRemoval(role, "draft", { alreadyRemoved: true, shiftInProgress: false, currentAssignments: 1 })),
    ).toBe("FORBIDDEN");
  });
});

const holding = (jobId: string, dates = range("2026-03-10"), change: Partial<Holding> = {}): Holding => ({
  workerId: w1,
  jobId: job(jobId),
  status: "scheduled",
  dates,
  removedAt: null,
  ...change,
});

describe("clashes", () => {
  const target = { jobId: job("t"), dates: range("2026-03-10", "2026-03-12") };
  const ids = (holdings: Holding[]) => findClashes(target, holdings).map((h) => h.jobId);

  it("are of the draft, scheduled and active jobs", () => {
    expect(JOB_STATUSES.filter(countsForConflicts)).toEqual(["draft", "scheduled", "active"]);
    const all = JOB_STATUSES.map((status) => holding(status, range("2026-03-11"), { status }));
    expect(ids(all)).toEqual(["draft", "scheduled", "active"]);
  });

  it("need one shared day", () => {
    expect(
      ids([
        holding("before", range("2026-03-09")),
        holding("endsOnStart", range("2026-03-01", "2026-03-10")),
        holding("startsOnEnd", range("2026-03-12", "2026-03-20")),
        holding("oneDayBefore", range("2026-03-01", "2026-03-09")),
        holding("after", range("2026-03-13")),
      ]),
    ).toEqual(["endsOnStart", "startsOnEnd"]);
  });

  it("count a job with no end date as one day", () => {
    const oneDay = { jobId: job("t"), dates: range("2026-03-10") };
    expect(findClashes(oneDay, [holding("next", range("2026-03-11"))])).toEqual([]);
    expect(findClashes(oneDay, [holding("same", range("2026-03-10"))])).toHaveLength(1);
  });

  it("leave out the job itself and removed assignments", () => {
    expect(ids([holding("t"), holding("gone", range("2026-03-10"), { removedAt: new Date(0) })])).toEqual([]);
    expect(findClashes(target, [])).toEqual([]);
  });

  it("keep what else the holding carries, and every worker", () => {
    const held = [{ ...holding("a"), title: "A" }, { ...holding("a", range("2026-03-10"), { workerId: w2 }), title: "A" }];
    expect(findClashes(target, held)).toEqual(held);
  });

  it("show on a schedule entry only for its crew, and not on a completed one", () => {
    const held = [holding("a"), holding("a", range("2026-03-10"), { workerId: w2 })];
    const entry = { jobId: job("t"), dates: target.dates, crew: new Set([w2]) };
    for (const status of SCHEDULE_STATUSES) {
      const found = indicatorClashes({ ...entry, status }, held).map((h) => h.workerId);
      expect(found).toEqual(status === "pending_closure" ? [] : [w2]);
    }
    expect(indicatorClashes({ ...entry, status: "active", crew: new Set<UserId>() }, held)).toEqual([]);
  });
});

describe("overrideConflicts", () => {
  const a = { workerId: w1, jobId: job("a") };
  const b = { workerId: w1, jobId: job("b") };
  const otherWorker = { workerId: w2, jobId: job("b") };

  it("allows no clashes whatever was named", () => {
    expect(checkOverride([], [])).toEqual({ allowed: true, clashes: [] });
    expect(checkOverride([], [a])).toEqual({ allowed: true, clashes: [] });
  });

  it("refuses a present clash that is not named, listing all present", () => {
    expect(checkOverride([a], [])).toEqual({ allowed: false, clashes: [a] });
    expect(checkOverride([a, b], [a])).toEqual({ allowed: false, clashes: [a, b] });
  });

  it("matches the worker and the job together", () => {
    expect(checkOverride([b], [otherWorker]).allowed).toBe(false);
    expect(checkOverride([b], [a]).allowed).toBe(false);
  });

  it("ignores a named clash that has gone", () => {
    expect(checkOverride([a], [a, b, otherWorker])).toEqual({ allowed: true, clashes: [a] });
  });
});

describe("the schedule window", () => {
  it("allows 62 days, both counted", () => {
    const from = day("2026-03-01");
    expect(parseScheduleWindow(from, addDays(from, 61))).toEqual({ from, to: "2026-05-01" });
    expect(() => parseScheduleWindow(from, addDays(from, 62))).toThrow("62");
    expect(parseScheduleWindow(from, from)).toEqual({ from, to: from });
    expect(() => parseScheduleWindow(from, "2026-02-28")).toThrow("before");
    expect(() => parseScheduleWindow(undefined, from)).toThrow(InvalidValueError);
  });

  const window = { from: day("2026-03-10"), to: day("2026-03-12") };
  const shown = (status: JobStatus, dates = range("2026-03-11"), today = day("2026-04-01")) =>
    isInSchedule({ status, dates }, window, today);

  it("shows scheduled, active and pending-closure jobs that share a day with it", () => {
    expect(JOB_STATUSES.filter((status) => shown(status))).toEqual(["scheduled", "active", "pending_closure"]);
    expect(shown("active", range("2026-03-01", "2026-03-10"))).toBe(true);
    expect(shown("active", range("2026-03-12", "2026-03-20"))).toBe(true);
    expect(shown("active", range("2026-03-09"))).toBe(false);
    expect(shown("active", range("2026-03-13"))).toBe(false);
    expect(shown("active", range("2026-03-01", "2026-03-31"))).toBe(true);
  });

  it("adds overdue jobs only when today is inside it, ends included", () => {
    const old = range("2026-03-01");
    for (const today of [window.from, day("2026-03-11"), window.to]) {
      expect(shown("active", old, today)).toBe(true);
      expect(shown("scheduled", old, today)).toBe(true);
      for (const status of ["draft", "pending_closure", "closed", "cancelled"] as const) {
        expect(shown(status, old, today)).toBe(false);
      }
    }
    expect(shown("active", old, day("2026-03-09"))).toBe(false);
    expect(shown("active", old, day("2026-03-13"))).toBe(false);
  });

  it("does not call a job overdue on its last day", () => {
    const today = { from: day("2026-03-12"), to: day("2026-03-12") };
    expect(isInSchedule({ status: "active", dates: range("2026-03-01", "2026-03-11") }, today, today.from)).toBe(true);
    expect(isInSchedule({ status: "active", dates: range("2026-04-01") }, today, today.from)).toBe(false);
  });

  it("bounds the query by the longest a job can be", () => {
    expect(scheduleBounds(window, day("2026-03-12"))).toEqual({
      startsFrom: addDays(window.from, -1095),
      startsTo: window.to,
      endsFrom: window.from,
      today: "2026-03-12",
      withOverdue: true,
    });
    expect(scheduleBounds(window, day("2026-03-13")).withOverdue).toBe(false);
  });
});

describe("the grace period of a removal (D-34)", () => {
  it.each([[undefined, 3], [0, 0], [30, 30]])("takes %s as %s days", (raw, days) => {
    expect(parseGraceDays(raw)).toBe(days);
  });

  it.each([31, -1, 1.5, "3", null, Number.NaN])("refuses %s", (raw) => {
    expect(() => parseGraceDays(raw)).toThrow(InvalidValueError);
  });
});
