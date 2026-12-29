import { definePort, type UnitOfWork } from "../../../platform";
import type { Loss, PendingCounts, UnfinishedItem } from "../domain/job";
import type { JobContextRecord } from "../domain/job-records";
import type { JobShiftInProgress } from "../domain/shift-records";
import type { RateSource } from "../domain/special-rate";

// The contracts with the Review Centre (§4.9) that this module defines.

/** Implemented by the Review Centre; all three are asked on every cancellation (UC3-23). */
export interface PendingSubmissions {
  countForJob(uow: UnitOfWork, jobId: string): Promise<PendingCounts>;
  /** What cancelling would lose for good. */
  lossesForJob(uow: UnitOfWork, jobId: string): Promise<readonly Loss[]>;
  /** The ids of open safety and critical problems: cancelling waits for them (D-40). */
  unacknowledgedSeriousIssues(uow: UnitOfWork, jobId: string): Promise<readonly string[]>;
}

export const pendingSubmissionsPort = definePort<PendingSubmissions>("operational.pendingSubmissions", {
  humanOnly: true,
  roles: ["ceo", "pm"],
});

/** Set only when the CEO accepts held hours (§4.14): Phase 4 then makes and approves the timesheet. */
export interface LateAcceptance {
  readonly heldShiftId: string;
  readonly acceptedBy: string;
  readonly acceptedAt: Date;
  readonly confirmedOverlaps: readonly string[];
}

export interface ShiftEndedInput {
  readonly shiftId: string;
  readonly jobId: string;
  readonly assignmentId: string;
  readonly assignedAt: Date;
  readonly workerId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly notes: string | null;
  readonly deviceId: string | null;
  readonly offlineQueued: boolean;
  readonly startReceivedAt: Date;
  readonly endReceivedAt: Date;
  readonly pmClosed: boolean;
  readonly pmClosedBy: string | null;
  readonly pmCloseReason: string | null;
  readonly recordedBy: string;
  readonly removedAt: Date | null;
  /** The rate in force at the pricing moment (§4.6). It goes nowhere else. */
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: RateSource;
  readonly rateSetBy: string;
  readonly lateAcceptance: LateAcceptance | null;
}

/**
 * Implemented by the Review Centre. Called in the unit of every shift end, after the row is written
 * as `ended`; a refusal rolls the end back. Gives the timesheet's id: hours never end without one.
 */
export interface ShiftEnded {
  onShiftEnded(uow: UnitOfWork, shift: ShiftEndedInput): Promise<string>;
}

export const shiftEndedPort = definePort<ShiftEnded>("operational.shiftEnded", {
  humanOnly: true,
  roles: ["ceo", "pm", "worker"],
});

/** Implemented here, required by the Review Centre, run inside its unit (§5.4): the one way to `closed`. */
export interface JobClosure {
  lockForClosure(uow: UnitOfWork, jobId: string): Promise<JobContextRecord>;
  /**
   * This module's unfinished milestones, deliverables and pending requests, by kind, then id (§4.9). A
   * read: no lock and no check of the job's state. The closing unit asks after `lockForClosure`.
   */
  unfinishedForJob(uow: UnitOfWork, jobId: string): Promise<UnfinishedItem[]>;
  /** A read like the one above: the job's shifts without an end, which `close` refuses, oldest first. */
  shiftsInProgress(uow: UnitOfWork, jobId: string): Promise<JobShiftInProgress[]>;
  /** Records what the CEO confirmed and checks none of it: the Review Centre compares. */
  close(uow: UnitOfWork, jobId: string, notes: string | null, acknowledged: readonly UnfinishedItem[]): Promise<void>;
  recordBlocked(uow: UnitOfWork, jobId: string, pendingCounts: PendingCounts): Promise<void>;
}

export const jobClosurePort = definePort<JobClosure>("operational.jobClosure", {
  humanOnly: true,
  roles: ["ceo"],
});
