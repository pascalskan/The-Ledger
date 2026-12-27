import type { UserId } from "./ids";
import type { JobId } from "./job-ids";
import { RefusalError } from "./refusals";
import { checkTimes, type ShiftEnd } from "./shift";

// A shift id already known, to a shift or a held record (§4.6, UC3-29 to 33). A retry after a lost
// reply never meets a refusal for something already saved. A held record answers as an ended shift,
// whatever was decided; once accepted it is the shift.

export interface StoredRecord {
  readonly workerId: UserId;
  readonly jobId: JobId;
  readonly recordedBy: UserId;
  readonly startedAt: Date;
  /** Null exactly while a shift is in progress. */
  readonly end: ShiftEnd | null;
  readonly notes: string | null;
  /** Closed or typed by someone else; for a held record, typed by someone else. */
  readonly pmClosed: boolean;
  /** The reason of the close or hand entry. */
  readonly pmCloseReason: string | null;
}

/** `stored`: answer the record as it is and write nothing. `end`: end the open shift. */
export type RepeatPlan = "stored" | "end";

const sameTime = (a: Date, b: Date): boolean => a.getTime() === b.getTime();
const sameEnd = (a: ShiftEnd, b: ShiftEnd): boolean =>
  sameTime(a.endedAt, b.endedAt) && a.breakMinutes === b.breakMinutes;

function requireSameStart(
  stored: StoredRecord,
  sent: { readonly workerId: UserId; readonly jobId: JobId; readonly startedAt: Date },
): void {
  const same =
    stored.workerId === sent.workerId && stored.jobId === sent.jobId && sameTime(stored.startedAt, sent.startedAt);
  if (!same) throw new RefusalError("SHIFT_KEY_REUSED");
}

/** A start sent again, whatever the shift's status now. */
export function repeatOfStart(
  stored: StoredRecord,
  sent: { readonly workerId: UserId; readonly jobId: JobId; readonly startedAt: Date },
): RepeatPlan {
  requireSameStart(stored, sent);
  return "stored";
}

/**
 * The end route (UC3-30). The caller found the record among the sender's own; another's id is
 * unknown. Ending an open shift checks the end; a shift already ended answers only the same end.
 */
export function planEnd(
  stored: StoredRecord,
  sent: { readonly end: ShiftEnd; readonly notes: string | null },
  now: Date,
): RepeatPlan {
  if (stored.end === null) {
    checkTimes(stored.startedAt, sent.end, now);
    return "end";
  }
  if (stored.pmClosed || !sameEnd(stored.end, sent.end) || stored.notes !== sent.notes) {
    throw new RefusalError("SHIFT_ALREADY_ENDED");
  }
  return "stored";
}

/**
 * A completed record on a known id (UC3-31): on the open shift it is that shift's end (the start
 * arrived and the reply was lost).
 */
export function repeatOfCompleted(
  stored: StoredRecord,
  sent: {
    readonly workerId: UserId;
    readonly jobId: JobId;
    readonly startedAt: Date;
    readonly end: ShiftEnd;
    readonly notes: string | null;
  },
  now: Date,
): RepeatPlan {
  requireSameStart(stored, sent);
  return planEnd(stored, sent, now);
}

/** A hand entry on a known id (UC3-33): the same entry or a reused id, never an end. */
export function repeatOfHandEntry(
  stored: StoredRecord,
  sent: {
    readonly recordedBy: UserId;
    readonly workerId: UserId;
    readonly jobId: JobId;
    readonly startedAt: Date;
    readonly end: ShiftEnd;
  },
): RepeatPlan {
  requireSameStart(stored, sent);
  if (stored.recordedBy !== sent.recordedBy || stored.end === null || !sameEnd(stored.end, sent.end)) {
    throw new RefusalError("SHIFT_KEY_REUSED");
  }
  return "stored";
}

/**
 * UC3-32, after the change right on the job and with the shift found on it (a held id is not found).
 * Own pay first; a repeat is the same only if end, break and reason all match.
 */
export function planPmClose(
  actorId: UserId,
  stored: StoredRecord,
  sent: { readonly end: ShiftEnd; readonly reason: string },
  now: Date,
): "stored" | "close" {
  if (actorId === stored.workerId) throw new RefusalError("OWN_PAY");
  if (stored.end === null) {
    checkTimes(stored.startedAt, sent.end, now);
    return "close";
  }
  if (!stored.pmClosed || !sameEnd(stored.end, sent.end) || stored.pmCloseReason !== sent.reason) {
    throw new RefusalError("SHIFT_ALREADY_ENDED");
  }
  return "stored";
}
