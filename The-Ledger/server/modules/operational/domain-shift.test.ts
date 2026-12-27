import { describe, expect, it } from "vitest";
import type { AssignmentId } from "./domain/assignment";
import { InvalidValueError, type RefusalCode, RefusedError } from "./domain/errors";
import { parseUserId } from "./domain/ids";
import { JOB_STATUSES } from "./domain/job";
import { parseJobId } from "./domain/job-ids";
import { overLimit } from "./domain/record-limit";
import {
  assignmentFor,
  checkTimes,
  DeviceId,
  jobLockForRecord,
  parseBreakMinutes,
  parseInstant,
  planNewRecord,
  pricingMoment,
  requireEverAssigned,
  requireNotOwnEntry,
  ShiftNotes,
  ShiftReason,
  shiftLimitsFor,
  type AssignmentSpan,
  type NewRecordFacts,
  type RecordKind,
} from "./domain/shift";
import {
  planEnd,
  planPmClose,
  repeatOfCompleted,
  repeatOfHandEntry,
  repeatOfStart,
  type StoredRecord,
} from "./domain/shift-repeat";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [worker, mate, pm] = [1, 2, 3].map((n) => parseUserId("userId", uuid(n)));
const [jobA, jobB] = [parseJobId(uuid(10)), parseJobId(uuid(11))];
const at = (time: string) => new Date(`2026-03-${time}Z`);
const now = at("10T12:00:00");
const ms = (date: Date, delta: number) => new Date(date.getTime() + delta);

const refused = (code: RefusalCode, work: () => unknown) => {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(RefusedError);
    expect((error as RefusedError).code).toBe(code);
    return;
  }
  throw new Error(`Not refused: ${code}`);
};

const span = (n: number, assigned: string, removed: string | null = null): AssignmentSpan => ({
  assignmentId: uuid(100 + n) as AssignmentId,
  assignedAt: at(assigned),
  removedAt: removed === null ? null : at(removed),
});
const id = (s: AssignmentSpan) => s.assignmentId;

describe("values", () => {
  it("reads a device's time with its zone, and nothing that is not on the calendar", () => {
    expect(parseInstant("startedAt", "2026-03-02T08:00:00Z")).toEqual(at("02T08:00:00"));
    expect(parseInstant("startedAt", "2026-03-02T09:00:00.000+01:00")).toEqual(at("02T08:00:00"));
    expect(parseInstant("startedAt", "2024-02-29T23:59Z").toISOString()).toBe("2024-02-29T23:59:00.000Z");
    for (const bad of [
      "2026-02-29T08:00:00Z", "2026-13-01T08:00:00Z", "2026-00-01T08:00:00Z", "2026-03-00T08:00:00Z",
      "2026-03-02T24:00:00Z", "2026-03-02T08:00:00", "2026-03-02", "2026-03-02T08:00:00.0001Z", "0000-01-01T00:00:00Z", 5, null,
    ]) {
      expect(() => parseInstant("startedAt", bad), String(bad)).toThrow(InvalidValueError);
    }
    // The year in UTC, after the offset: 100 is the first that is read back as stored.
    for (const early of ["0001-01-01T00:00:00+23:00", "0099-12-31T23:59:59Z", "0100-01-01T00:00:00+01:00"]) {
      expect(() => parseInstant("startedAt", early), early).toThrow(InvalidValueError);
    }
    expect(parseInstant("startedAt", "0100-01-01T00:00:00Z").getUTCFullYear()).toBe(100);
  });

  it("limits the break, the notes, the device and a reason", () => {
    expect(parseBreakMinutes(0)).toBe(0);
    for (const bad of [-1, 1.5, "30", null, NaN, 2 ** 31]) expect(() => parseBreakMinutes(bad)).toThrow(InvalidValueError);
    expect(new ShiftNotes(`a\n${"b".repeat(1998)}`).value).toHaveLength(2000);
    expect(() => new ShiftNotes("b".repeat(2001))).toThrow(InvalidValueError);
    expect(new DeviceId("d".repeat(100)).value).toHaveLength(100);
    expect(() => new DeviceId("d".repeat(101))).toThrow(InvalidValueError);
    expect(() => new DeviceId("a\nb")).toThrow(InvalidValueError);
    expect(() => new ShiftReason("r".repeat(1001))).toThrow(InvalidValueError);
    expect(() => new ShiftReason("")).toThrow(InvalidValueError);
  });
});

describe("times", () => {
  const start = at("02T08:00:00");
  const limit = ms(now, 5 * 60_000);
  const end = (endedAt: Date, breakMinutes = 0) => ({ endedAt, breakMinutes });

  it("allows five minutes ahead and not a millisecond more", () => {
    checkTimes(limit, null, now);
    refused("TIME_IN_FUTURE", () => checkTimes(ms(limit, 1), null, now));
    checkTimes(start, end(limit), now);
    refused("TIME_IN_FUTURE", () => checkTimes(start, end(ms(limit, 1)), now));
  });

  it("needs an end after the start and a break shorter than the shift", () => {
    checkTimes(start, end(ms(start, 1)), now);
    refused("INVALID_INTERVAL", () => checkTimes(start, end(start), now));
    refused("INVALID_INTERVAL", () => checkTimes(start, end(ms(start, -1)), now));
    checkTimes(start, end(ms(start, 30 * 60_000 + 1), 30), now);
    refused("INVALID_INTERVAL", () => checkTimes(start, end(ms(start, 30 * 60_000), 30), now));
  });

  it("refuses nothing for being old or long", () => {
    checkTimes(new Date("2001-01-01T00:00:00Z"), end(now), now);
  });
});

describe("the assignment of a record (§4.6)", () => {
  const old = span(1, "01T00:00:00", "03T00:00:00");
  const later = span(2, "05T00:00:00", "06T00:00:00");
  const current = span(3, "08T00:00:00");

  it("gives a start the current one only", () => {
    expect(assignmentFor("start", [old, current], at("02T00:00:00"))).toBe(id(current));
    expect(assignmentFor("start", [old, later], at("02T00:00:00"))).toBeNull();
  });

  it("gives a completed record the one holding its start, from assigned_at to just before removed_at", () => {
    const spans = [old, later, current];
    for (const kind of ["completed", "hand"] as const) {
      expect(assignmentFor(kind, spans, old.assignedAt)).toBe(id(old));
      expect(assignmentFor(kind, spans, ms(old.removedAt!, -1))).toBe(id(old));
      expect(assignmentFor(kind, spans, old.removedAt!)).toBe(id(current));
      expect(assignmentFor(kind, spans, later.assignedAt)).toBe(id(later));
      // Before any assignment: the current one.
      expect(assignmentFor(kind, spans, new Date("2026-02-01T00:00:00Z"))).toBe(id(current));
    }
  });

  it("with none holding the start and none current, refuses a completed record and takes the latest for a hand entry", () => {
    expect(assignmentFor("completed", [old, later], at("04T00:00:00"))).toBeNull();
    expect(assignmentFor("hand", [later, old], at("04T00:00:00"))).toBe(id(later));
    expect(assignmentFor("hand", [], at("04T00:00:00"))).toBeNull();
  });

  it("on a finished job holds a completed record on the latest, whatever its start", () => {
    expect(assignmentFor("completed", [later, old], at("04T00:00:00"), true)).toBe(id(later));
    expect(assignmentFor("completed", [later, old], at("07T00:00:00"), true)).toBe(id(later));
    expect(assignmentFor("completed", [old, later], old.assignedAt, true)).toBe(id(old));
    expect(assignmentFor("completed", [], at("04T00:00:00"), true)).toBeNull();
  });

  it("answers not found to a worker never assigned", () => {
    refused("NOT_FOUND", () => requireEverAssigned([]));
    requireEverAssigned([old]);
  });
});

describe("a new record (checks 3 to 5 of §4.6)", () => {
  const current = span(3, "01T00:00:00");
  const startedAt = at("02T08:00:00");
  const end = { endedAt: at("02T16:00:00"), breakMinutes: 30 };
  const facts = (kind: RecordKind, change: Partial<NewRecordFacts> = {}): NewRecordFacts => ({
    jobStatus: "active", completedAt: null, spans: [current], startedAt, end: kind === "start" ? null : end,
    hasOpenShift: false, ...change,
  });
  const plan = (kind: RecordKind, change: Partial<NewRecordFacts> = {}) => planNewRecord(kind, facts(kind, change), now);
  const KINDS = ["start", "completed", "hand"] as const;

  it("takes records on scheduled, which activates, and active; not on draft", () => {
    for (const kind of KINDS) {
      expect(plan(kind)).toEqual({ stored: "shift", assignmentId: id(current), activatesJob: false });
      expect(plan(kind, { jobStatus: "scheduled" })).toMatchObject({ activatesJob: true });
      refused("INVALID_TRANSITION", () => plan(kind, { jobStatus: "draft" }));
    }
  });

  it("takes work started before a pending closure, not at or after it", () => {
    const pending = (completedAt: Date) => ({ jobStatus: "pending_closure" as const, completedAt });
    for (const kind of KINDS) {
      expect(plan(kind, pending(ms(startedAt, 1)))).toMatchObject({ stored: "shift", activatesJob: false });
      refused("INVALID_TRANSITION", () => plan(kind, pending(startedAt)));
    }
  });

  it("refuses a start on a finished job and holds any other record, checked as far as its times", () => {
    for (const jobStatus of ["closed", "cancelled"] as const) {
      refused("JOB_NOT_OPEN", () => plan("start", { jobStatus, spans: [], startedAt: ms(now, 1e9) }));
      for (const kind of ["completed", "hand"] as const) {
        expect(plan(kind, { jobStatus })).toEqual({ stored: "held", assignmentId: id(current) });
        refused("NOT_ASSIGNED", () => plan(kind, { jobStatus, spans: [] }));
        refused("INVALID_INTERVAL", () => plan(kind, { jobStatus, end: { endedAt: startedAt, breakMinutes: 0 } }));
      }
    }
  });

  it("checks assignment, then times, then status, then an open shift", () => {
    const bad = { jobStatus: "draft" as const, startedAt: ms(now, 3_600_000), end: null, hasOpenShift: true };
    refused("NOT_ASSIGNED", () => plan("start", { ...bad, spans: [] }));
    refused("TIME_IN_FUTURE", () => plan("start", bad));
    refused("INVALID_TRANSITION", () => plan("start", { jobStatus: "draft", hasOpenShift: true }));
    refused("SHIFT_ALREADY_OPEN", () => plan("start", { hasOpenShift: true }));
    // A queued finished shift is accepted while a newer one is open.
    expect(plan("completed", { hasOpenShift: true })).toMatchObject({ stored: "shift" });
  });

  it("refuses a hand entry of one's own hours, a CEO's too, and one for a worker never assigned", () => {
    refused("OWN_PAY", () => requireNotOwnEntry(worker!, worker!));
    requireNotOwnEntry(pm!, worker!);
    refused("NOT_ASSIGNED", () => plan("hand", { spans: [] }));
  });

  it("faults on a start with an end, or a record without one", () => {
    expect(() => planNewRecord("start", facts("completed"), now)).toThrow(/start has no end/);
    expect(() => planNewRecord("completed", facts("start"), now)).toThrow(/start has no end/);
  });

  it("locks the job by what it was read as (§4.10)", () => {
    expect(Object.fromEntries(JOB_STATUSES.map((status) => [status, jobLockForRecord(status)]))).toEqual({
      draft: "no_key_update", scheduled: "no_key_update", active: "share",
      pending_closure: "share", closed: "share", cancelled: "share",
    });
  });
});

describe("limits and the pricing moment", () => {
  it("counts a worker's own records against 50 and 100, hand entries by their typist against 200 and 400", () => {
    const hours = (count: number, ago: number) => Array<Date>(count).fill(ms(now, -ago * 3_600_000));
    const own = shiftLimitsFor(worker!, worker!);
    const hand = shiftLimitsFor(pm!, worker!);
    expect(overLimit(hours(49, 1), now, own)).toBeNull();
    expect(overLimit(hours(50, 1), now, own)).toMatchObject({ exceeded: ["24h"], retryAfterSeconds: 23 * 3600 });
    expect(overLimit(hours(99, 25), now, own)).toBeNull();
    expect(overLimit(hours(100, 25), now, own)).toMatchObject({ exceeded: ["7d"] });
    expect(overLimit(hours(199, 1), now, hand)).toBeNull();
    expect(overLimit(hours(200, 1), now, hand)).toMatchObject({ exceeded: ["24h"] });
    expect(overLimit(hours(399, 25), now, hand)).toBeNull();
    expect(overLimit(hours(400, 25), now, hand)).toMatchObject({ exceeded: ["7d"] });
  });

  it("prices at the end or its receipt, whichever is earlier", () => {
    expect(pricingMoment(BigInt(5), BigInt(9))).toBe(BigInt(5));
    expect(pricingMoment(BigInt(9), BigInt(5))).toBe(BigInt(5));
  });
});

describe("a known shift id (§4.6, UC3-29 to 33)", () => {
  const startedAt = at("02T08:00:00");
  const end = { endedAt: at("02T16:00:00"), breakMinutes: 30 };
  const open: StoredRecord = {
    workerId: worker!, jobId: jobA, recordedBy: worker!, startedAt, end: null, notes: null, pmClosed: false,
    pmCloseReason: null,
  };
  const ended: StoredRecord = { ...open, end, notes: "n" };
  const closed: StoredRecord = { ...open, end, pmClosed: true, pmCloseReason: "forgot" };
  const sent = { workerId: worker!, jobId: jobA, startedAt, end, notes: "n" };
  const otherStarts = [{ workerId: mate! }, { jobId: jobB }, { startedAt: ms(startedAt, 1) }];
  const otherEnds = [{ endedAt: ms(end.endedAt, 1), breakMinutes: 30 }, { endedAt: end.endedAt, breakMinutes: 29 }];

  it("answers a start again with the stored record, whatever it is now", () => {
    for (const stored of [open, ended, closed]) expect(repeatOfStart(stored, sent)).toBe("stored");
    for (const change of otherStarts) refused("SHIFT_KEY_REUSED", () => repeatOfStart(open, { ...sent, ...change }));
  });

  it("ends an open shift from a completed record, with every check on its end", () => {
    expect(repeatOfCompleted(open, sent, now)).toBe("end");
    refused("TIME_IN_FUTURE", () => repeatOfCompleted(open, { ...sent, end: { endedAt: ms(now, 300_001), breakMinutes: 0 } }, now));
    refused("INVALID_INTERVAL", () => repeatOfCompleted(open, { ...sent, end: { endedAt: startedAt, breakMinutes: 0 } }, now));
    for (const change of otherStarts) refused("SHIFT_KEY_REUSED", () => repeatOfCompleted(open, { ...sent, ...change }, now));
  });

  it("answers an ended shift only to the same end, break and notes, and never after a PM close", () => {
    for (const run of [
      (stored: StoredRecord, change: object = {}) => planEnd(stored, { ...sent, ...change }, now),
      (stored: StoredRecord, change: object = {}) => repeatOfCompleted(stored, { ...sent, ...change }, now),
    ]) {
      expect(run(ended)).toBe("stored");
      for (const other of otherEnds) refused("SHIFT_ALREADY_ENDED", () => run(ended, { end: other }));
      refused("SHIFT_ALREADY_ENDED", () => run(ended, { notes: null }));
      refused("SHIFT_ALREADY_ENDED", () => run(closed, { notes: null }));
    }
    // A repeat is not checked against the clock again.
    expect(planEnd(ended, sent, at("01T00:00:00"))).toBe("stored");
  });

  it("takes a hand entry again only when typist, job, worker, times and break match", () => {
    const entry = { ...sent, recordedBy: pm! };
    const stored: StoredRecord = { ...closed, recordedBy: pm! };
    expect(repeatOfHandEntry(stored, entry)).toBe("stored");
    for (const change of [...otherStarts, { recordedBy: mate! }, ...otherEnds.map((e) => ({ end: e }))]) {
      refused("SHIFT_KEY_REUSED", () => repeatOfHandEntry(stored, { ...entry, ...change }));
    }
    refused("SHIFT_KEY_REUSED", () => repeatOfHandEntry({ ...open, recordedBy: pm! }, entry));
  });

  it("closes for a PM, never their own, and repeats only with the same end, break and reason", () => {
    const close = { end, reason: "forgot" };
    expect(planPmClose(pm!, open, close, now)).toBe("close");
    expect(planPmClose(pm!, closed, close, now)).toBe("stored");
    refused("OWN_PAY", () => planPmClose(worker!, open, close, now));
    refused("OWN_PAY", () => planPmClose(worker!, closed, close, now));
    for (const other of otherEnds) refused("SHIFT_ALREADY_ENDED", () => planPmClose(pm!, closed, { ...close, end: other }, now));
    refused("SHIFT_ALREADY_ENDED", () => planPmClose(pm!, closed, { ...close, reason: "other" }, now));
    refused("SHIFT_ALREADY_ENDED", () => planPmClose(pm!, ended, close, now));
    refused("INVALID_INTERVAL", () => planPmClose(pm!, open, { ...close, end: { endedAt: startedAt, breakMinutes: 0 } }, now));
  });
});
