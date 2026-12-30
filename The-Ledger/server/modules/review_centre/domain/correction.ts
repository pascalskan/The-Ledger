import type { SubmissionStatus, SubmissionType } from "./codes";
import { InvalidValueError, RefusedError } from "./errors";
import { takesNew } from "./intake";

// The rules of a correction (§4.5) that need no store.

/** D-33: a worker's correction states at most 16 hours, or the shift's own time when that is longer. */
export const MAX_CORRECTED_SECONDS = 57_600;

export function assertWithinCeiling(workedSeconds: number, clockedSeconds: number): void {
  const maxSeconds = Math.max(MAX_CORRECTED_SECONDS, clockedSeconds);
  if (workedSeconds > maxSeconds) throw new RefusedError("HOURS_ABOVE_LIMIT", { maxSeconds });
}

/**
 * A break is shorter than 16 hours, or than the shift from start to end when that is longer: a
 * corrected shift may be longer than the clocked one, so the clocked time alone is no bound.
 */
export function assertBreakWithin(breakMinutes: number, startedAt: Date, endedAt: Date): void {
  const longest = Math.max(MAX_CORRECTED_SECONDS, (endedAt.getTime() - startedAt.getTime()) / 1000);
  if (breakMinutes * 60 >= longest) {
    throw new InvalidValueError("breakMinutes", "out_of_range", "The break is as long as the whole shift or longer.");
  }
}

export interface ShiftSubmission {
  readonly submissionId: string;
  readonly status: SubmissionStatus;
}

/** The submissions of one type of a shift, as a correction or replacement is judged. */
export interface Lineage {
  /** One is pending or approved. */
  readonly live: boolean;
  readonly latestRejected: string | null;
  readonly latest: ShiftSubmission | null;
}

/** Of a shift's submissions of one type, newest first. */
export function lineageOf(newestFirst: readonly ShiftSubmission[]): Lineage {
  return {
    live: newestFirst.some((row) => row.status === "pending_review" || row.status === "approved"),
    latestRejected: newestFirst.find((row) => row.status === "rejected")?.submissionId ?? null,
    latest: newestFirst[0] ?? null,
  };
}

export interface CorrectionFacts {
  /** The viewer is the row's author: a manager who entered it again corrects nothing of it. */
  readonly ownWork: boolean;
  readonly jobStatus: string;
  /** Null for a cost, which has no shift. */
  readonly lineage: Lineage | null;
  /** A correction of this row that was not withdrawn is stored. */
  readonly corrected: boolean;
}

/**
 * Whether §4.5 would accept a correction or replacement of this row now, limits aside. A cost is
 * corrected on a finished job too, as a late one. Hours and a report are made again from the shift:
 * from its latest rejected submission, or its latest when none was rejected.
 */
export function canCorrect(
  row: {
    readonly submissionId: string;
    readonly type: SubmissionType;
    readonly status: SubmissionStatus;
    readonly isDirect: boolean;
  },
  { ownWork, jobStatus, lineage, corrected }: CorrectionFacts,
): boolean {
  // A direct cost is added again, never corrected (§4.5a).
  if (!ownWork || row.isDirect) return false;
  if (row.type === "expense") return row.status === "rejected" && !corrected;
  if (!takesNew("report", jobStatus)) return false;
  if (lineage === null || lineage.live) return false;
  return row.submissionId === (lineage.latestRejected ?? lineage.latest?.submissionId);
}
