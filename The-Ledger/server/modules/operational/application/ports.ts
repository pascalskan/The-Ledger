import { AppError, definePort, type UnitOfWork } from "../../../platform";
import type { Loss, PendingCounts } from "../domain/job";
import type { JobContextRecord } from "../domain/job-records";
import type { RateSource } from "../domain/special-rate";

// The contracts with the Review Centre (§4.9) that this module defines.

/** Implemented by the Review Centre; both methods are asked on every cancellation (UC3-23). */
export interface PendingSubmissions {
  countForJob(uow: UnitOfWork, jobId: string): Promise<PendingCounts>;
  /** What cancelling or closing would lose for good. */
  lossesForJob(uow: UnitOfWork, jobId: string): Promise<readonly Loss[]>;
}

/** True while no submission exists: what the module is built with until Phase 4. */
export const noPendingSubmissions: PendingSubmissions = Object.freeze({
  countForJob: async () => ({ timesheet: 0, report: 0, expense: 0 }),
  lossesForJob: async () => [],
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
 * Implemented by the Review Centre (Phase 4). Called in the unit of every shift end, after the row is
 * written as `ended`; a refusal rolls the end back. Gives the timesheet's id, or null with none.
 */
export interface ShiftEnded {
  onShiftEnded(uow: UnitOfWork, shift: ShiftEndedInput): Promise<string | null>;
}

/**
 * What the module is built with until Phase 4: no timesheet. A late acceptance is refused, so that
 * held hours wait and none reads `accepted` without pay following.
 */
export const noTimesheets: ShiftEnded = Object.freeze({
  onShiftEnded: async (_uow: UnitOfWork, shift: ShiftEndedInput) => {
    if (shift.lateAcceptance !== null) {
      throw new AppError("APPROVAL_UNAVAILABLE", 503, "Late hours cannot be accepted until approvals are available.");
    }
    return null;
  },
});

/** Implemented here, required by the Review Centre, run inside its unit (§5.4): the one way to `closed`. */
export interface JobClosure {
  lockForClosure(uow: UnitOfWork, jobId: string): Promise<JobContextRecord>;
  close(uow: UnitOfWork, jobId: string, notes: string | null, acknowledgedLosses: readonly string[]): Promise<void>;
  recordBlocked(uow: UnitOfWork, jobId: string, pendingCounts: PendingCounts): Promise<void>;
}

export const jobClosurePort = definePort<JobClosure>("operational.jobClosure", {
  humanOnly: true,
  roles: ["ceo"],
});
