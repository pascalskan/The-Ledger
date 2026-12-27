import type { AssignmentId, AssignmentRecord } from "./assignment";
import { InvalidValueError, RefusedError, type FieldName } from "./errors";
import { parseUserId, type UserId } from "./ids";
import type { JobStatus } from "./job";
import { windowLimits, type WindowLimit } from "./record-limit";
import type { RowLock } from "./repositories";
import { cleanText } from "./text-rule";

// Shifts (§3.8, §4.6, TIMESHEET_DOMAIN): the values, the order of checks on a new record, the
// assignment a record belongs to and the pricing moment. Every function takes the moment and the
// facts; repeats of a known id are in `shift-repeat.ts`, held hours in `held-hours.ts`.

declare const shiftIdBrand: unique symbol;
export type ShiftId = string & { readonly [shiftIdBrand]: "shift" };

export const parseShiftId = (raw: unknown): ShiftId => parseUserId("shiftId", raw) as string as ShiftId;

export class ShiftNotes {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("notes", raw, { max: 2000, multiline: true });
    Object.freeze(this);
  }
}

export class DeviceId {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("deviceId", raw, { max: 100 });
    Object.freeze(this);
  }
}

/** The reason of a PM close or a hand entry, and of a decision on held hours. */
export class ShiftReason {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("reason", raw, { max: 1000, multiline: true });
    Object.freeze(this);
  }
}

// The column is `integer`.
const BREAK_MAX = 2_147_483_647;

export function parseBreakMinutes(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    throw new InvalidValueError("breakMinutes", "type", "Enter the break in whole minutes.");
  }
  if (raw < 0 || raw > BREAK_MAX) {
    throw new InvalidValueError("breakMinutes", "out_of_range", "The break cannot be less than zero.");
  }
  return raw;
}

// A date and a time with its offset, to the millisecond at most, which is what a `Date` holds.
const INSTANT = /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/** A device's time, as `2026-03-02T08:00:00Z`. */
export function parseInstant(field: FieldName, raw: unknown): Date {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter a date and time.");
  const match = INSTANT.exec(raw);
  const [year, month, day] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
  // `Date` would roll 30 February over into March.
  const onCalendar = match !== null && year >= 1 && new Date(Date.UTC(2000 + (year % 400), month - 1, day)).getUTCDate() === day && month >= 1 && month <= 12;
  const time = onCalendar ? new Date(raw) : null;
  // The year in UTC, after the offset. A year below 100 is read back from the database as 19xx or 20xx.
  if (time === null || time.getUTCFullYear() < 100) {
    throw new InvalidValueError(field, "format", "Enter a date and time with its time zone.");
  }
  return time;
}

/** How far ahead of the server's clock a device's time may be (§4.6). */
export const FUTURE_ALLOWANCE_MS = 5 * 60_000;

function requireNotAhead(time: Date, now: Date): void {
  if (time.getTime() - now.getTime() > FUTURE_ALLOWANCE_MS) throw new RefusedError("TIME_IN_FUTURE");
}

/** The end of a shift and its break. A record is never refused for being old or long. */
export interface ShiftEnd {
  readonly endedAt: Date;
  readonly breakMinutes: number;
}

/** The time checks of a start (`end` null), a completed record, a hand entry, an end and a close. */
export function checkTimes(startedAt: Date, end: ShiftEnd | null, now: Date): void {
  requireNotAhead(startedAt, now);
  if (end === null) return;
  requireNotAhead(end.endedAt, now);
  const duration = end.endedAt.getTime() - startedAt.getTime();
  // Hours are positive (TIMESHEET constraint 2): the break is shorter than the shift.
  if (duration <= 0 || end.breakMinutes * 60_000 >= duration) throw new RefusedError("INVALID_INTERVAL");
}

/** A record with both times, `completed` by the worker or typed by hand, or a start without an end. */
export type RecordKind = "start" | "completed" | "hand";

export type AssignmentSpan = Pick<AssignmentRecord, "assignmentId" | "assignedAt" | "removedAt">;

const latest = (spans: readonly AssignmentSpan[]): AssignmentSpan | null =>
  spans.reduce<AssignmentSpan | null>(
    (found, span) => (found === null || span.assignedAt > found.assignedAt ? span : found),
    null,
  );

/**
 * The assignment a new record belongs to (§4.6), of all the worker's on the job; null when none
 * qualifies. A start takes the current one only. A completed record takes the one whose
 * `[assignedAt, removedAt)` holds its start, else the current one. Failing those, a hand entry, and
 * any completed record of a finished job, takes the most recent: late hours are held, not refused.
 */
export function assignmentFor(
  kind: RecordKind,
  spans: readonly AssignmentSpan[],
  startedAt: Date,
  jobFinished = false,
): AssignmentId | null {
  const current = latest(spans.filter((span) => span.removedAt === null));
  if (kind === "start") return current?.assignmentId ?? null;
  const containing = latest(
    spans.filter((span) => span.assignedAt <= startedAt && (span.removedAt === null || startedAt < span.removedAt)),
  );
  const found = containing ?? current ?? (kind === "hand" || jobFinished ? latest(spans) : null);
  return found?.assignmentId ?? null;
}

/**
 * UC3-33: nobody types their own hours as a hand entry, a CEO included (§4.5). Straight after the
 * change right on the job, before the id is looked up.
 */
export function requireNotOwnEntry(actorId: UserId, workerId: UserId): void {
  if (actorId === workerId) throw new RefusedError("OWN_PAY");
}

/**
 * Check 1, of the worker's own commands only: a worker never assigned to the job learns nothing about
 * it. Before the id is looked up. A hand entry starts at check 2, and for a worker never assigned
 * ends in `NOT_ASSIGNED`.
 */
export function requireEverAssigned(spans: readonly AssignmentSpan[]): void {
  if (spans.length === 0) throw new RefusedError("NOT_FOUND");
}

const isFinished = (status: JobStatus): boolean => status === "closed" || status === "cancelled";

/**
 * The lock of a start or record on its job, from a read without one (§4.10). `share` on `active` and
 * `pending_closure` is followed by a second look at the status; a lock is never upgraded.
 */
export function jobLockForRecord(status: JobStatus): RowLock {
  return isFinished(status) || status === "active" || status === "pending_closure" ? "share" : "no_key_update";
}

export interface NewRecordFacts {
  readonly jobStatus: JobStatus;
  /** Set exactly in `pending_closure` and `closed`. */
  readonly completedAt: Date | null;
  readonly spans: readonly AssignmentSpan[];
  readonly startedAt: Date;
  /** Null exactly for a start. */
  readonly end: ShiftEnd | null;
  /** Asked of a start only: the worker has another shift in progress. */
  readonly hasOpenShift: boolean;
}

export type NewRecordPlan =
  /** The job is closed or cancelled: the hours wait for the CEO (§4.14). */
  | { readonly stored: "held"; readonly assignmentId: AssignmentId }
  | { readonly stored: "shift"; readonly assignmentId: AssignmentId; readonly activatesJob: boolean };

/**
 * Checks 3 to 5 of §4.6, for an id not yet known, after `requireEverAssigned` (the worker's own) or
 * `requireNotOwnEntry` (a hand entry). The limit comes after all of them (`shiftLimitsFor`).
 */
export function planNewRecord(kind: RecordKind, facts: NewRecordFacts, now: Date): NewRecordPlan {
  const { jobStatus, completedAt, startedAt, end } = facts;
  if ((kind === "start") !== (end === null)) throw new Error("A start has no end; every other record has one");
  const finished = isFinished(jobStatus);
  if (finished && kind === "start") throw new RefusedError("JOB_NOT_OPEN");
  const assignmentId = assignmentFor(kind, facts.spans, startedAt, finished);
  if (assignmentId === null) throw new RefusedError("NOT_ASSIGNED");
  checkTimes(startedAt, end, now);
  if (finished) return { stored: "held", assignmentId };
  const takesRecords =
    jobStatus === "scheduled" ||
    jobStatus === "active" ||
    (jobStatus === "pending_closure" && completedAt !== null && startedAt < completedAt);
  if (!takesRecords) throw new RefusedError("INVALID_TRANSITION");
  if (kind === "start" && facts.hasOpenShift) throw new RefusedError("SHIFT_ALREADY_OPEN");
  return { stored: "shift", assignmentId, activatesJob: jobStatus === "scheduled" };
}

/** A worker's own new records, and the hand entries of one account, whatever its role (D-22). */
export const OWN_RECORD_LIMITS = windowLimits(50, 100);
export const HAND_ENTRY_LIMITS = windowLimits(200, 400);

/** Which limit a new record counts against: by who typed it. */
export function shiftLimitsFor(recordedBy: UserId, workerId: UserId): readonly WindowLimit[] {
  return recordedBy === workerId ? OWN_RECORD_LIMITS : HAND_ENTRY_LIMITS;
}

/**
 * The moment whose rate prices a shift (§4.6, D-31): the earlier of its end and the server's receipt
 * of the end. Both in microseconds since 1970, as `resolveRate` takes them.
 */
export function pricingMoment(endedAtMicros: bigint, receivedAtMicros: bigint): bigint {
  return endedAtMicros < receivedAtMicros ? endedAtMicros : receivedAtMicros;
}
