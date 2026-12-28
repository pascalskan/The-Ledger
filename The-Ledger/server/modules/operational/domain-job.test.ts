import { describe, expect, it } from "vitest";
import {
  addDays,
  companyDate,
  daysCovered,
  parseCalendarDate,
  parseJobDates,
  sharesADay,
  type CalendarDate,
} from "./domain/calendar-date";
import { InvalidValueError, RefusedError } from "./domain/errors";
import type { ClientId, SiteId, UserId } from "./domain/ids";
import {
  CancellationReason,
  ClosureNotes,
  isEligibleManager,
  isOpenJob,
  isOverdue,
  JOB_STATUSES,
  JobDescription,
  JobTitle,
  parseJobStatus,
  planActivation,
  planCancellation,
  planClosure,
  planCreation,
  planDateChange,
  planDetailsChange,
  planManagerChange,
  planPendingClosure,
  planReopen,
  planSchedule,
  requireJobRepeat,
  type CancellationFacts,
  type JobStatus,
} from "./domain/job";
import { parseJobId } from "./domain/job-ids";

// Phase 3 spec §3.6, §4.2, §4.12, §5.3, §5.4.

const day = (text: string) => text as CalendarDate;

/** The refusal code, or what the plan answered: the next status, `changed` or `same`. */
function outcome(run: () => { changed: boolean; status?: JobStatus }): string {
  try {
    const plan = run();
    if (!plan.changed) return "same";
    return plan.status ?? "changed";
  } catch (error) {
    expect(error).toBeInstanceOf(RefusedError);
    return (error as RefusedError).code;
  }
}

describe("values", () => {
  it.each([
    ["JobTitle", (v: unknown) => new JobTitle(v), 200, false],
    ["JobDescription", (v: unknown) => new JobDescription(v), 4000, true],
    ["ClosureNotes", (v: unknown) => new ClosureNotes(v), 4000, true],
    ["CancellationReason", (v: unknown) => new CancellationReason(v), 1000, true],
  ])("%s trims, needs a value, counts code points and keeps to its lines", (_name, build, max, multiline) => {
    expect(build("  a \n").value).toBe("a");
    expect(build("\u{1F600}".repeat(max)).value).toBe("\u{1F600}".repeat(max));
    expect(() => build("a".repeat(max + 1))).toThrow(InvalidValueError);
    expect(() => build("  ")).toThrow(InvalidValueError);
    expect(() => build(null)).toThrow(InvalidValueError);
    expect(() => build("a\rb")).toThrow(InvalidValueError);
    if (multiline) expect(build("a\nb").value).toBe("a\nb");
    else expect(() => build("a\nb")).toThrow(InvalidValueError);
  });

  it("reads statuses and job ids exactly", () => {
    for (const status of JOB_STATUSES) expect(parseJobStatus(status)).toBe(status);
    expect(() => parseJobStatus("completed")).toThrow(InvalidValueError);
    expect(parseJobId("3F2B1C4D-5E6F-4A7B-8C9D-0E1F2A3B4C5D")).toBe("3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    expect(() => parseJobId("x")).toThrow(InvalidValueError);
  });
});

describe("dates", () => {
  it.each(["2026-01-31", "2028-02-29", "0001-01-01", "0099-03-01", "9999-12-31"])("accepts %s", (text) => {
    expect(parseCalendarDate("scheduledDate", text)).toBe(text);
  });

  it.each([
    "2027-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-01-00", "0000-01-01", "2026-1-1",
    "2026-01-01T00:00:00Z", " 2026-01-01", "", null, 20260101,
  ])("refuses %j", (raw) => {
    expect(() => parseCalendarDate("scheduledDate", raw)).toThrow(InvalidValueError);
  });

  it("counts both ends of a range, across a leap day", () => {
    expect(daysCovered(day("2028-02-28"), day("2028-03-01"))).toBe(3);
    expect(daysCovered(day("2028-03-01"), day("2028-03-01"))).toBe(1);
    expect(daysCovered(day("2028-03-02"), day("2028-03-01"))).toBe(0);
    expect(addDays(day("2028-02-28"), 1)).toBe("2028-02-29");
    expect(addDays(day("2027-01-01"), -1)).toBe("2026-12-31");
    expect(addDays(day("0001-01-02"), -1095)).toBe("0001-01-01");
    expect(addDays(day("9999-12-31"), 1)).toBe("9999-12-31");
  });

  it("allows 1,096 days and no more, and no end before the start", () => {
    const start = day("2026-01-01");
    expect(parseJobDates(start, addDays(start, 1095)).end).toBe("2028-12-31");
    expect(() => parseJobDates(start, addDays(start, 1096))).toThrow("1,096");
    expect(parseJobDates(start, start)).toEqual({ start, end: start });
    expect(parseJobDates(start, null)).toEqual({ start, end: null });
    expect(parseJobDates(start, undefined)).toEqual({ start, end: null });
    expect(() => parseJobDates(start, "2025-12-31")).toThrow("before");
    expect(() => parseJobDates(null, start)).toThrow(InvalidValueError);
  });

  it("takes today in Europe/London, in winter and in summer time", () => {
    expect(companyDate(new Date("2026-01-15T23:59:59.999Z"))).toBe("2026-01-15");
    expect(companyDate(new Date("2026-01-16T00:00:00.000Z"))).toBe("2026-01-16");
    // British Summer Time: London midnight is 23:00 UTC the day before.
    expect(companyDate(new Date("2026-06-15T22:59:59.999Z"))).toBe("2026-06-15");
    expect(companyDate(new Date("2026-06-15T23:00:00.000Z"))).toBe("2026-06-16");
  });

  it("shares a day when ranges touch, a job with no end lasting one day", () => {
    const range = (start: string, end: string | null) => ({ start: day(start), end: end === null ? null : day(end) });
    expect(sharesADay(range("2026-03-01", "2026-03-05"), range("2026-03-05", null))).toBe(true);
    expect(sharesADay(range("2026-03-05", null), range("2026-03-01", "2026-03-05"))).toBe(true);
    expect(sharesADay(range("2026-03-01", "2026-03-05"), range("2026-03-06", null))).toBe(false);
    expect(sharesADay(range("2026-03-01", null), range("2026-03-02", "2026-03-04"))).toBe(false);
    expect(sharesADay(range("2026-03-01", "2026-03-09"), range("2026-03-03", "2026-03-04"))).toBe(true);
    expect(sharesADay(range("2026-03-03", null), range("2026-03-03", null))).toBe(true);
  });

  it("is overdue only when scheduled or active and past its last day", () => {
    const dates = { start: day("2026-03-01"), end: day("2026-03-03") };
    for (const status of JOB_STATUSES) {
      const open = status === "scheduled" || status === "active";
      expect(isOverdue(status, dates, day("2026-03-04"))).toBe(open);
      expect(isOverdue(status, dates, day("2026-03-03"))).toBe(false);
    }
    expect(isOverdue("active", { start: day("2026-03-01"), end: null }, day("2026-03-02"))).toBe(true);
    expect(isOverdue("active", { start: day("2026-03-01"), end: null }, day("2026-03-01"))).toBe(false);
  });
});

const facts: CancellationFacts = {
  shiftInProgress: false,
  reasonGiven: true,
  pending: { timesheet: 0, report: 0, expense: 0 },
  unacknowledgedIssues: [],
  losses: [],
  acknowledgedLosses: [],
};
const loss = { submissionId: "s1", type: "timesheet" };

describe("the state machine (G3-37)", () => {
  const range = { start: day("2026-03-01"), end: null };
  const moved = { start: day("2026-03-02"), end: null };
  const pm = "p1" as UserId;
  const other = "p2" as UserId;
  const NO = "INVALID_TRANSITION";
  const DONE = "JOB_NOT_OPEN";

  // One row per command and role; the columns follow JOB_STATUSES.
  it.each<[string, (status: JobStatus) => string, string[]]>([
    ["schedule, ceo", (s) => outcome(() => planSchedule("ceo", s, 1)), ["scheduled", "same", NO, NO, DONE, DONE]],
    ["schedule, pm", (s) => outcome(() => planSchedule("pm", s, 1)), ["scheduled", "same", NO, NO, DONE, DONE]],
    ["activation", (s) => outcome(() => planActivation(s)), [NO, "active", "same", "same", DONE, DONE]],
    ["pending closure, ceo", (s) => outcome(() => planPendingClosure("ceo", s, false)), [NO, NO, "pending_closure", "same", DONE, DONE]],
    ["pending closure, pm", (s) => outcome(() => planPendingClosure("pm", s, false)), [NO, NO, "pending_closure", "same", DONE, DONE]],
    ["reopen, ceo", (s) => outcome(() => planReopen("ceo", s)), [NO, NO, "same", "active", DONE, DONE]],
    ["reopen, pm", (s) => outcome(() => planReopen("pm", s)), [NO, NO, "same", "active", DONE, DONE]],
    ["cancel, ceo", (s) => outcome(() => planCancellation("ceo", s, facts)), ["cancelled", "cancelled", "cancelled", NO, DONE, "same"]],
    ["cancel, pm", (s) => outcome(() => planCancellation("pm", s, facts)), ["cancelled", "cancelled", "FORBIDDEN", NO, DONE, "same"]],
    ["close, ceo", (s) => outcome(() => planClosure("ceo", s, false)), [NO, NO, NO, "closed", DONE, DONE]],
    ["close, pm", (s) => outcome(() => planClosure("pm", s, false)), Array(6).fill("FORBIDDEN")],
    ["new dates, ceo", (s) => outcome(() => planDateChange("ceo", s, range, moved)), ["changed", "changed", "changed", NO, DONE, DONE]],
    ["new dates, pm", (s) => outcome(() => planDateChange("pm", s, range, moved)), ["changed", "changed", "changed", NO, DONE, DONE]],
    ["same dates", (s) => outcome(() => planDateChange("pm", s, range, { ...range })), Array(6).fill("same")],
    ["new title", (s) => outcome(() => planDetailsChange("pm", s, { title: "a", description: null }, { title: "b" })), ["changed", "changed", "changed", "changed", DONE, DONE]],
    ["same details", (s) => outcome(() => planDetailsChange("ceo", s, { title: "a", description: null }, { title: "a", description: null })), Array(6).fill("same")],
    ["new PM, ceo", (s) => outcome(() => planManagerChange("ceo", s, pm, other, true)), ["changed", "changed", "changed", "changed", DONE, DONE]],
    ["same PM, ceo", (s) => outcome(() => planManagerChange("ceo", s, pm, pm, false)), Array(6).fill("same")],
    ["new PM, pm", (s) => outcome(() => planManagerChange("pm", s, pm, other, true)), Array(6).fill("FORBIDDEN")],
  ])("%s", (_name, run, expected) => {
    expect(JOB_STATUSES.map(run)).toEqual(expected);
  });

  it.each(["worker", null] as const)("gives role %s no command at all", (role) => {
    for (const status of JOB_STATUSES) {
      for (const run of [
        () => planSchedule(role, status, 1),
        () => planPendingClosure(role, status, false),
        () => planReopen(role, status),
        () => planCancellation(role, status, facts),
        () => planClosure(role, status, false),
        () => planDateChange(role, status, range, moved),
        () => planDetailsChange(role, status, { title: "a", description: null }, {}),
        () => planManagerChange(role, status, pm, other, true),
      ]) {
        expect(outcome(run)).toBe("FORBIDDEN");
      }
    }
  });

  it("says which statuses are open", () => {
    expect(JOB_STATUSES.filter(isOpenJob)).toEqual(["draft", "scheduled", "active", "pending_closure"]);
  });
});

describe("preconditions", () => {
  it("needs a worker to schedule", () => {
    expect(outcome(() => planSchedule("ceo", "draft", 0))).toBe("NO_ASSIGNED_WORKER");
    expect(outcome(() => planSchedule("ceo", "scheduled", 0))).toBe("same");
  });

  it("needs no open shift to declare completion or to close", () => {
    expect(outcome(() => planPendingClosure("pm", "active", true))).toBe("SHIFT_IN_PROGRESS");
    expect(outcome(() => planClosure("ceo", "pending_closure", true))).toBe("SHIFT_IN_PROGRESS");
  });

  it("sees a changed description, cleared or set", () => {
    const current = { title: "a", description: "d" };
    expect(planDetailsChange("pm", "draft", current, { description: null }).changed).toBe(true);
    expect(planDetailsChange("pm", "draft", current, { description: "d" }).changed).toBe(false);
    expect(planDetailsChange("pm", "draft", current, {}).changed).toBe(false);
  });

  it("sees an end date added or removed", () => {
    const one = { start: day("2026-03-01"), end: null };
    const same = { start: day("2026-03-01"), end: day("2026-03-01") };
    expect(planDateChange("ceo", "draft", one, same).changed).toBe(true);
    expect(planDateChange("ceo", "draft", same, one).changed).toBe(true);
  });
});

describe("cancelling (UC3-23)", () => {
  const cancel = (role: "ceo" | "pm", status: JobStatus, change: Partial<CancellationFacts>) =>
    outcome(() => planCancellation(role, status, { ...facts, ...change }));
  const pending = { timesheet: 0, report: 0, expense: 1 };

  it("needs a reason only for an active job", () => {
    expect(cancel("ceo", "active", { reasonGiven: false })).toBe("REASON_REQUIRED");
    expect(cancel("ceo", "draft", { reasonGiven: false })).toBe("cancelled");
    expect(cancel("pm", "scheduled", { reasonGiven: false })).toBe("cancelled");
  });

  it.each(["timesheet", "report", "expense"] as const)("refuses one pending %s", (kind) => {
    expect(cancel("ceo", "draft", { pending: { ...facts.pending, [kind]: 1 } })).toBe("PENDING_SUBMISSIONS");
  });

  it("checks in order: PM on active, shift, reason, pending, losses", () => {
    const all = { shiftInProgress: true, reasonGiven: false, pending, losses: [loss] };
    expect(cancel("pm", "active", all)).toBe("FORBIDDEN");
    expect(cancel("ceo", "active", all)).toBe("SHIFT_IN_PROGRESS");
    expect(cancel("ceo", "active", { ...all, shiftInProgress: false })).toBe("REASON_REQUIRED");
    expect(cancel("ceo", "active", { pending, losses: [loss] })).toBe("PENDING_SUBMISSIONS");
    expect(cancel("pm", "draft", { pending, losses: [loss] })).toBe("PENDING_SUBMISSIONS");
    expect(cancel("pm", "draft", { losses: [loss] })).toBe("FORBIDDEN");
    expect(cancel("ceo", "draft", { losses: [loss] })).toBe("UNRESOLVED_LOSSES");
  });

  it("refuses a serious problem nobody acknowledged, after the pending and before the losses (D-40)", () => {
    const unacknowledgedIssues = ["i1", "i2"];
    for (const [role, status] of [["ceo", "draft"], ["ceo", "scheduled"], ["ceo", "active"], ["pm", "draft"]] as const) {
      expect(cancel(role, status, { unacknowledgedIssues })).toBe("ISSUE_UNACKNOWLEDGED");
      expect(cancel(role, status, { unacknowledgedIssues, losses: [loss] })).toBe("ISSUE_UNACKNOWLEDGED");
      expect(cancel(role, status, { unacknowledgedIssues, pending })).toBe("PENDING_SUBMISSIONS");
    }
    let details: unknown;
    try {
      planCancellation("ceo", "draft", { ...facts, unacknowledgedIssues });
    } catch (error) {
      details = (error as RefusedError).details;
    }
    expect(details).toEqual({ issueIds: ["i1", "i2"] });
    expect(cancel("ceo", "cancelled", { unacknowledgedIssues })).toBe("same");
  });

  it("refuses a PM any loss, acknowledged or not", () => {
    expect(cancel("pm", "scheduled", { losses: [loss], acknowledgedLosses: ["s1"] })).toBe("FORBIDDEN");
  });

  it("needs every present loss named, ignoring ids that are none", () => {
    const losses = [loss, { submissionId: "s2", type: "expense" }];
    expect(cancel("ceo", "draft", { losses, acknowledgedLosses: ["s1", "gone"] })).toBe("UNRESOLVED_LOSSES");
    expect(cancel("ceo", "draft", { losses, acknowledgedLosses: ["s2", "s1", "gone"] })).toBe("cancelled");
    expect(cancel("ceo", "draft", { acknowledgedLosses: ["gone"] })).toBe("cancelled");
  });

  it("lists every present loss in the refusal, and nothing more", () => {
    const losses = [{ ...loss, extra: "x" }, { submissionId: "s2", type: "expense" }];
    let details: unknown;
    try {
      planCancellation("ceo", "draft", { ...facts, losses, acknowledgedLosses: ["s1"] });
    } catch (error) {
      details = (error as RefusedError).details;
    }
    expect(details).toEqual({ losses: [loss, { submissionId: "s2", type: "expense" }] });
  });
});

describe("creating a job (UC3-17)", () => {
  const good = {
    site: { status: "active" },
    mayOpenHere: true,
    clientStatus: "active",
    managerEligible: true,
  } as const;
  const create = (role: "ceo" | "pm" | "worker" | null, change: Partial<Parameters<typeof planCreation>[1]> = {}) =>
    outcome(() => planCreation(role, { ...good, ...change }));

  it("makes a draft for the CEO or a PM", () => {
    expect(create("ceo")).toBe("draft");
    expect(create("pm")).toBe("draft");
    expect(create("worker")).toBe("FORBIDDEN");
    expect(create(null)).toBe("FORBIDDEN");
  });

  it("checks in order: role, site, right, site status, client, PM", () => {
    const bad = { site: { status: "inactive" }, mayOpenHere: false, clientStatus: "inactive", managerEligible: false } as const;
    expect(create("worker", { ...bad, site: null })).toBe("FORBIDDEN");
    expect(create("pm", { ...bad, site: null })).toBe("NOT_FOUND");
    expect(create("pm", bad)).toBe("FORBIDDEN");
    expect(create("pm", { ...bad, mayOpenHere: true })).toBe("SITE_NOT_ACTIVE");
    expect(create("pm", { clientStatus: "inactive", managerEligible: false })).toBe("NOT_ELIGIBLE");
    expect(create("pm", { site: { status: "archived" } })).toBe("SITE_NOT_ACTIVE");
    expect(create("pm", { clientStatus: "inactive" })).toBe("NOT_ELIGIBLE");
    expect(create("pm", { managerEligible: false })).toBe("NOT_ELIGIBLE");
  });

  it.each([
    ["pm", "active", true],
    ["pm", "invited", true],
    ["ceo", "active", true],
    ["ceo", "invited", true],
    ["pm", "deactivated", false],
    ["ceo", "deactivated", false],
    ["worker", "active", false],
    ["client", "active", false],
  ] as const)("takes a %s who is %s as PM: %s", (role, status, expected) => {
    expect(isEligibleManager({ role, status })).toBe(expected);
  });

  it("refuses an ineligible new PM, after the job's status", () => {
    const pm = "p1" as UserId;
    const next = "p2" as UserId;
    expect(outcome(() => planManagerChange("ceo", "active", pm, next, false))).toBe("NOT_ELIGIBLE");
    expect(outcome(() => planManagerChange("ceo", "closed", pm, next, false))).toBe("JOB_NOT_OPEN");
    expect(outcome(() => planManagerChange("ceo", "active", pm, pm, false))).toBe("same");
  });

  it("repeats a job id only for the same creator, client and site", () => {
    const stored = { createdBy: "u1" as UserId, clientId: "c1" as ClientId, siteId: "s1" as SiteId };
    expect(() => requireJobRepeat(stored, { ...stored })).not.toThrow();
    for (const change of [{ createdBy: "u2" as UserId }, { clientId: "c2" as ClientId }, { siteId: "s2" as SiteId }]) {
      expect(() => requireJobRepeat(stored, { ...stored, ...change })).toThrow(expect.objectContaining({ code: "ID_IN_USE" }));
    }
  });
});
