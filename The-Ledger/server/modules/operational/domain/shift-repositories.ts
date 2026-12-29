import type { Scope } from "./access-policy";
import type { AssignmentId } from "./assignment";
import type { HeldDecision, HeldStatus } from "./held-hours";
import type { UserId } from "./ids";
import type { JobId } from "./job-ids";
import type { AssignmentSpan, DeviceId, ShiftEnd, ShiftId, ShiftNotes, ShiftReason } from "./shift";
import type {
  HeldDetailRecord,
  HeldRecord,
  JobShiftInProgress,
  OpenShift,
  OverlapRecord,
  OwnShiftRecord,
  RecordJob,
  ShiftRecord,
  ShiftStatus,
} from "./shift-records";

// Data access for shifts and held records (§3.8, §3.13), under the rules at the head of
// `repositories.ts`. A worker's scope reaches their own records on every job, removed from it or
// finished included (§4.6).

interface NewHours {
  readonly shiftId: ShiftId;
  readonly assignmentId: AssignmentId;
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly recordedBy: UserId;
  readonly startedAt: Date;
  readonly notes: ShiftNotes | null;
  readonly deviceId: DeviceId | null;
  readonly offlineQueued: boolean;
}

export interface NewShift extends NewHours {
  /** Null for a start: the shift is then in progress. */
  readonly end: ShiftEnd | null;
  /** Set for a hand entry. */
  readonly pmClose: { readonly by: UserId; readonly reason: ShiftReason } | null;
}

export interface NewHeldRecord extends NewHours {
  readonly end: ShiftEnd;
  /** Set exactly for a hand entry. */
  readonly entryReason: ShiftReason | null;
}

export interface EndOfShift {
  readonly end: ShiftEnd;
  /** Null keeps what the shift has, and so for the device. */
  readonly notes: ShiftNotes | null;
  readonly deviceId: DeviceId | null;
  /** The shift is marked if either of its actions was queued. */
  readonly offlineQueued: boolean;
  /** Set for a PM close. */
  readonly pmClose: { readonly by: UserId; readonly reason: ShiftReason } | null;
}

/** Newest first, by the start and then the id. */
export interface ShiftPosition {
  readonly startedAt: string;
  readonly shiftId: ShiftId;
}

/** Newest first, by receipt and then the id. */
export interface HeldPosition {
  readonly receivedAt: string;
  readonly shiftId: ShiftId;
}

/** The records one account's limit counts (§4.6): its own as a worker, or those it typed by hand. */
export interface CountedRecords {
  readonly kind: "own" | "hand";
  readonly userId: UserId;
}

export interface RecordTimes {
  readonly now: Date;
  readonly times: Date[];
}

/** At most this many overlaps are answered. */
export const OVERLAPS_MAX = 200;
/** The most job ids, and the most worker ids, `listOpenShifts` takes (§4.9). */
export const OPEN_SHIFT_IDS_MAX = 200;

export interface ShiftRepository<Unit> {
  /** False when the id is already a shift's or a held record's. Every new one inserts its key first. */
  insertShiftKey(unit: Unit, shiftId: ShiftId): Promise<boolean>;
  /**
   * Whether the id names a shift or a held record of the company. A used id that the scope's reads do
   * not find is another person's.
   */
  isShiftKeyUsed(unit: Unit, shiftId: ShiftId): Promise<boolean>;
  /** The receipt times are the database's clock. A second open shift of the worker is a unique violation. */
  insertShift(unit: Unit, shift: NewShift): Promise<void>;
  /** False when no row was there to lock. */
  lockShift(unit: Unit, shiftId: ShiftId): Promise<boolean>;
  findShift(unit: Unit, scope: Scope, shiftId: ShiftId): Promise<ShiftRecord | null>;
  findOpenShift(unit: Unit, scope: Scope, workerId: UserId): Promise<ShiftRecord | null>;
  /** Of a shift in progress only. The caller holds its lock. */
  endShift(unit: Unit, scope: Scope, shiftId: ShiftId, end: EndOfShift): Promise<void>;
  /** "No shift in progress" (§4.2): on the job, or of one worker on it. */
  shiftInProgress(unit: Unit, scope: Scope, jobId: JobId, workerId?: UserId): Promise<boolean>;
  /** Shifts in progress on any of those jobs or of any of those workers (§4.9), at most 200 ids each. */
  listOpenShifts(
    unit: Unit,
    scope: Scope,
    of: { readonly jobIds: readonly JobId[]; readonly workerIds: readonly UserId[] },
  ): Promise<OpenShift[]>;
  /** The job's shifts without an end, oldest first. */
  listShiftsInProgress(unit: Unit, scope: Scope, jobId: JobId): Promise<JobShiftInProgress[]>;
  listJobShifts(
    unit: Unit,
    scope: Scope,
    jobId: JobId,
    filter: { readonly status?: ShiftStatus },
    after: ShiftPosition | null,
    limit: number,
  ): Promise<ShiftRecord[]>;
  /** *My shifts* (§6.3): shifts and held hours, an accepted record once. Held hours count as ended. */
  listOwnShifts(
    unit: Unit,
    scope: Scope,
    workerId: UserId,
    filter: { readonly status?: ShiftStatus },
    after: ShiftPosition | null,
    limit: number,
  ): Promise<OwnShiftRecord[]>;
  /**
   * When the counted records of the last `withinMs` were received, shifts and held records in one read;
   * an accepted record is counted once. `now` is the database's clock in that same read, which the
   * window starts from: what `overLimit` takes, so that the window and the wait it answers use one
   * clock. Only those received after the account's latest limit lift count (§4.15).
   */
  listRecordTimes(unit: Unit, scope: Scope, counted: CountedRecords, withinMs: number): Promise<RecordTimes>;
  /** The job of a record command, whatever its status; the caller checks the assignment (§4.6). */
  findRecordJob(unit: Unit, scope: Scope, jobId: JobId): Promise<RecordJob | null>;
  /** Every assignment the worker has had on the job, removed ones included (`assignmentFor`). */
  listAssignmentSpans(unit: Unit, scope: Scope, jobId: JobId, workerId: UserId): Promise<AssignmentSpan[]>;
}

/** The database's clock: as text to the microsecond for a write, and as a `Date`. */
export interface DatabaseMoment {
  readonly at: Date;
  readonly text: string;
}

export interface HeldShiftRepository<Unit> {
  insertHeld(unit: Unit, record: NewHeldRecord): Promise<void>;
  /** False when no row was there to lock. */
  lockHeld(unit: Unit, shiftId: ShiftId): Promise<boolean>;
  findHeld(unit: Unit, scope: Scope, shiftId: ShiftId): Promise<HeldDetailRecord | null>;
  listHeld(
    unit: Unit,
    scope: Scope,
    filter: { readonly status?: HeldStatus; readonly jobId?: JobId },
    after: HeldPosition | null,
    limit: number,
  ): Promise<HeldRecord[]>;
  readClock(unit: Unit): Promise<DatabaseMoment>;
  /** Of a record still `held`. `decidedAt` is `DatabaseMoment.text`; left out, the moment of the write. */
  decideHeld(
    unit: Unit,
    scope: Scope,
    shiftId: ShiftId,
    decision: {
      readonly status: HeldDecision;
      readonly decidedBy: UserId;
      readonly reason: ShiftReason;
      readonly decidedAt?: string;
    },
  ): Promise<void>;
  /**
   * Writes the ended shift of a record still `held`, from its own row: both receipt times are its
   * `received_at`, copied in the database. `close` is `acceptedClose` of the record.
   */
  insertAcceptedShift(
    unit: Unit,
    scope: Scope,
    shiftId: ShiftId,
    close: { readonly pmClosed: boolean; readonly pmClosedBy: UserId | null; readonly pmCloseReason: string | null },
  ): Promise<void>;
  /**
   * The person's shifts and other `held` or `declined` records sharing time with this one, newest first, at most
   * `OVERLAPS_MAX`; `truncated` says there are more.
   */
  listOverlaps(
    unit: Unit,
    scope: Scope,
    shiftId: ShiftId,
  ): Promise<{ readonly overlaps: OverlapRecord[]; readonly truncated: boolean }>;
}
