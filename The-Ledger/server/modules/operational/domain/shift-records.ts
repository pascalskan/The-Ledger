import type { AssignmentId } from "./assignment";
import type { HeldStatus } from "./held-hours";
import type { ClientId, SiteId, UserId } from "./ids";
import type { JobStatus } from "./job";
import type { JobId } from "./job-ids";
import type { ShiftId } from "./shift";

// What the shift repositories read (§3.8, §3.13). No record holds money or a staff name (§4.4, D-19).
// A `position` is a timestamp as database text to the microsecond, for a cursor (§6.5); a `...Micros`
// is microseconds since 1970, for the pricing moment and billable time (§4.6). A `Date` holds neither.

export type ShiftStatus = "in_progress" | "ended";

interface RecordedHours {
  readonly shiftId: ShiftId;
  readonly jobId: JobId;
  readonly assignmentId: AssignmentId;
  readonly workerId: UserId;
  readonly startedAt: Date;
  readonly breakMinutes: number;
  readonly notes: string | null;
  readonly deviceId: string | null;
  readonly offlineQueued: boolean;
  readonly recordedBy: UserId;
  /** Of the assignment the record belongs to (§6.3). */
  readonly assignedAt: Date;
}

export interface ShiftRecord extends RecordedHours {
  readonly status: ShiftStatus;
  /** Null exactly while in progress, as the two receipt-of-end fields are. */
  readonly endedAt: Date | null;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date | null;
  readonly pmClosed: boolean;
  readonly pmClosedBy: UserId | null;
  readonly pmCloseReason: string | null;
  /** `startedAt`. */
  readonly position: string;
  readonly startedAtMicros: bigint;
  readonly endedAtMicros: bigint | null;
  readonly endReceivedAtMicros: bigint | null;
}

/** A held record as a list shows it. The reason of a decision is in `HeldDetailRecord` only. */
export interface HeldRecord extends RecordedHours {
  readonly status: HeldStatus;
  readonly endedAt: Date;
  readonly receivedAt: Date;
  readonly entryReason: string | null;
  readonly decidedBy: UserId | null;
  readonly decidedAt: Date | null;
  /** `receivedAt`. */
  readonly position: string;
  readonly startedAtMicros: bigint;
  readonly endedAtMicros: bigint;
  readonly receivedAtMicros: bigint;
}

export interface HeldDetailRecord extends HeldRecord {
  readonly decisionReason: string | null;
}

/** One entry of *My shifts* (§6.3): a shift, or hours held or declined, which are ended. */
export interface OwnShiftRecord {
  readonly shiftId: ShiftId;
  readonly jobId: JobId;
  readonly status: ShiftStatus;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly breakMinutes: number;
  readonly notes: string | null;
  /** For held hours: someone else typed them. */
  readonly pmClosed: boolean;
  readonly offlineQueued: boolean;
  readonly startReceivedAt: Date;
  /** Null for a shift that was never held; what `lateView` takes. */
  readonly held: { readonly status: HeldStatus; readonly decisionReason: string | null } | null;
  /** `startedAt`. */
  readonly position: string;
}

export interface OpenShift {
  readonly shiftId: ShiftId;
  readonly jobId: JobId;
  readonly workerId: UserId;
}

/** A shift of a job that has not ended, as closing it names them (§4.9). */
export interface JobShiftInProgress {
  readonly shiftId: ShiftId;
  readonly workerId: UserId;
  readonly startedAt: Date;
}

/** Another record of the same person sharing time with a held one (§6.3). */
export interface OverlapRecord {
  readonly shiftId: ShiftId;
  readonly jobId: JobId;
  readonly startedAt: Date;
  /** Null for an open shift. */
  readonly endedAt: Date | null;
  readonly recordedBy: UserId;
  readonly status: ShiftStatus | "held" | "declined";
}

/** What a record command reads of its job, which the job rules of §4.3 would hide from a worker. */
export interface RecordJob {
  readonly jobId: JobId;
  readonly siteId: SiteId;
  readonly clientId: ClientId;
  readonly status: JobStatus;
  readonly completedAt: Date | null;
  readonly assignedPmId: UserId;
}
