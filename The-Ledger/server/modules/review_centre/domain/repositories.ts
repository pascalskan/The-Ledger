import type { SubmissionType } from "./codes";
import type { StoredFlags } from "./shift-timesheet";

// What the use cases need of the store. Rows are of the company of the unit's context.

/** A timesheet as made at shift end: header, facts and price. */
export interface NewTimesheet extends StoredFlags {
  readonly submissionId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly shiftId: string;
  readonly offlineQueued: boolean;
  readonly deviceId: string | null;
  readonly assignmentId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly notes: string | null;
  readonly pmClosed: boolean;
  readonly pmClosedBy: string | null;
  readonly pmCloseReason: string | null;
  readonly recordedBy: string;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date;
  readonly removedAt: Date | null;
  /** Decimal text, frozen with the submission. */
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: string;
  readonly rateSetBy: string;
  readonly requiresCeo: boolean;
}

export interface TimesheetRepository<Unit> {
  /**
   * Writes the header, the facts and the price: there is no way to write one without the others. All
   * the worked time is billable, and the database computes the value.
   */
  insertTimesheet(unit: Unit, timesheet: NewTimesheet): Promise<void>;
}

/** A submission of a job that keeps it from closing: waiting, or lost for good by closing. */
export interface UnsettledSubmission {
  readonly submissionId: string;
  readonly type: SubmissionType;
  /** True while it waits for review; false for a loss. */
  readonly pending: boolean;
}

export interface SubmissionRepository<Unit> {
  /** The pending rows and the losses of §4.9 step 3, oldest first, from one statement. No lock. */
  listUnsettled(unit: Unit, jobId: string): Promise<readonly UnsettledSubmission[]>;
}
