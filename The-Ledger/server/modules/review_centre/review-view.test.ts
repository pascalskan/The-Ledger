import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { reviewToken } from "./application/review-token";
import { needsOpen, seesTimesheetPrice } from "./domain/access-policy";
import { flagsForViewer, needsReceipt, submissionFlags, usageFlags, type FlagFacts } from "./domain/review-flags";

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 2, 2, 9, minute, second));

const shift = {
  workerId: "w",
  startedAt: at(0),
  endedAt: at(0, 59),
  breakMinutes: 0,
  workedSeconds: 59,
  pmClosed: false,
  pmClosedBy: null,
  recordedBy: "p",
  heldShiftId: null,
  startsBeforeAssignment: false,
  endsAfterRemoval: false,
  endsAfterCompletion: false,
  first: { submissionId: "s0", workedSeconds: 59, breakMinutes: 1 },
  overlaps: [
    { jobId: "j2", startedAt: at(0), endedAt: at(1), status: "pending_review" as const, managerId: "m2", submissionId: "o2" },
    { jobId: "j3", startedAt: at(0), endedAt: at(1), status: "approved" as const, managerId: "m3", submissionId: "o1" },
  ],
};
const facts: FlagFacts = {
  type: "timesheet", submissionId: "s1", viewerId: "p", offlineQueued: false, arrivedLate: false, workOf: null,
  isCorrection: false, timesheet: shift,
};
const codes = (change: Partial<FlagFacts>) => submissionFlags({ ...facts, ...change }).map((flag) => flag.code);

describe("the flags", () => {
  it("marks hours by their facts: a break that differs from the first, typed by the viewer, under a minute", () => {
    expect(codes({})).toEqual([
      "under_one_minute", "overlap", "hours_differ", "manual_entry", "reviewer_involved",
    ]);
    expect(codes({ viewerId: "c" })).not.toContain("reviewer_involved");
    expect(codes({ submissionId: "s0" })).not.toContain("hours_differ");
    expect(codes({ timesheet: { ...shift, recordedBy: "w", endedAt: at(1), overlaps: [] } })).toEqual(["hours_differ"]);
  });

  it("gives each fact its own code", () => {
    const quiet: NonNullable<FlagFacts["timesheet"]> = { ...shift, endedAt: at(1), recordedBy: "w", overlaps: [], first: { ...shift.first, breakMinutes: 0 } };
    const of = (change: Partial<NonNullable<FlagFacts["timesheet"]>>, rest: Partial<FlagFacts> = {}) =>
      codes({ timesheet: { ...quiet, ...change }, ...rest });
    expect(of({})).toEqual([]);
    expect(of({ startsBeforeAssignment: true })).toEqual(["starts_before_assignment"]);
    expect(of({ endsAfterRemoval: true })).toEqual(["ends_after_removal"]);
    expect(of({ endsAfterCompletion: true })).toEqual(["ends_after_completion"]);
    expect(of({ pmClosed: true })).toEqual(["pm_closed"]);
    expect(of({ heldShiftId: "h" })).toEqual(["late_hours"]);
    expect(of({}, { offlineQueued: true })).toEqual(["offline"]);
    expect(of({}, { arrivedLate: true })).toEqual(["arrived_late"]);
  });

  it("asks for a receipt above 25.00 only", () => {
    expect([needsReceipt("25.00"), needsReceipt("25.01")]).toEqual([false, true]);
  });

  it("gives each usage flag its lines", () => {
    expect(
      usageFlags(
        [{ lineNo: 1, id: "a" }],
        [{ lineNo: 1, id: "lift" }, { lineNo: 2, id: "saw" }],
        [{ id: "a", status: "discontinued" }],
        [
          { id: "lift", status: "retired", assignment: "none" },
          { id: "saw", status: "maintenance", assignment: "elsewhere" },
        ],
      ),
    ).toEqual([
      { code: "item_discontinued", lines: [{ lineNo: 1, id: "a" }] },
      { code: "asset_retired", lines: [{ lineNo: 1, id: "lift" }] },
      { code: "asset_in_maintenance", lines: [{ lineNo: 2, id: "saw" }] },
      { code: "asset_not_assigned", lines: [{ lineNo: 1, id: "lift" }] },
      { code: "asset_elsewhere", lines: [{ lineNo: 2, id: "saw" }] },
    ]);
  });
});

describe("what a viewer is not shown", () => {
  it("leaves out the id of an overlap outside their scope unless it is approved", () => {
    const [overlap] = flagsForViewer(
      submissionFlags(facts).filter((flag) => flag.code === "overlap"),
      () => false,
    ) as { rows: { submissionId?: string }[] }[];
    expect(overlap!.rows.map((row) => row.submissionId)).toEqual([undefined, "o1"]);
  });

  it("keeps the price of late hours and of one's own from a PM, never from the CEO", () => {
    const row = { heldShiftId: null, submitterId: "w", workOf: null };
    const pm = { userId: "p", role: "pm" as const };
    expect(seesTimesheetPrice(pm, row)).toBe(true);
    expect(seesTimesheetPrice(pm, { ...row, heldShiftId: "h" })).toBe(false);
    expect(seesTimesheetPrice(pm, { ...row, submitterId: "p" })).toBe(false);
    expect(seesTimesheetPrice({ userId: "c", role: "ceo" }, { ...row, heldShiftId: "h" })).toBe(true);
  });

  it("is a summary until a possible decider opens it", () => {
    expect([needsOpen(true, null), needsOpen(true, at(0)), needsOpen(false, null)]).toEqual([true, false, false]);
  });
});

describe("the review token", () => {
  it("is the hash of the files and flags in their order, with the overlaps the viewer is not shown", () => {
    const text =
      '{"v":1,"submissionId":"s1","viewerId":"p","files":["f1","f2"],"flags":[' +
      '{"code":"hours_differ"},{"code":"manual_entry"},' +
      '{"code":"overlap","rows":[{"id":"o1","status":"approved"},{"id":"o2","status":"pending_review"}]},' +
      '{"code":"reviewer_involved"},{"code":"under_one_minute"}]}';
    expect(
      reviewToken({ submissionId: "s1", viewerId: "p", arrivedFileIds: ["f2", "f1"], flags: submissionFlags(facts) }),
    ).toBe(createHash("sha256").update(text).digest("hex"));
  });

  it("changes with the status of the same cost's twin, and not with a same-day expense's", () => {
    const token = (code: "same_day_expenses" | "same_cost_other_sender", status: "pending_review" | "approved") =>
      reviewToken({
        submissionId: "s",
        viewerId: "v",
        arrivedFileIds: [],
        flags: [{ code, rows: [{ submissionId: "a", status, requiresCeo: false }] }],
      });
    expect(token("same_cost_other_sender", "approved")).not.toBe(token("same_cost_other_sender", "pending_review"));
    expect(token("same_day_expenses", "approved")).toBe(token("same_day_expenses", "pending_review"));
  });

  it("names related expenses by id and usage flags by line", () => {
    const flags = [
      { code: "same_day_expenses" as const, rows: [
        { submissionId: "b", status: "approved" as const, requiresCeo: false },
        { submissionId: "a", status: "rejected" as const, requiresCeo: true },
      ] },
      { code: "asset_retired" as const, lines: [{ lineNo: 2, id: "y" }, { lineNo: 1, id: "x" }] },
    ];
    const text =
      '{"v":1,"submissionId":"s","viewerId":"v","files":[],"flags":[' +
      '{"code":"asset_retired","lines":[{"lineNo":1,"id":"x"},{"lineNo":2,"id":"y"}]},' +
      '{"code":"same_day_expenses","ids":["a","b"]}]}';
    expect(reviewToken({ submissionId: "s", viewerId: "v", arrivedFileIds: [], flags })).toBe(
      createHash("sha256").update(text).digest("hex"),
    );
  });
});
