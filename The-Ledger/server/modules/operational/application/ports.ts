import { definePort, type UnitOfWork } from "../../../platform";
import type { Loss, PendingCounts } from "../domain/job";
import type { JobContextRecord } from "../domain/job-records";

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
