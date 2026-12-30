import { definePort, type UnitOfWork } from "../../../platform";

// The corrections of a job's records still waiting, as closing it asks for them (Phase 5 spec §4.16).
// Financial Normalization provides it.

export interface UnfinishedCorrections {
  /**
   * Every pending request on a record of the job, oldest first. An unknown job, or another company's,
   * has none. It locks nothing.
   */
  listForJob(uow: UnitOfWork, jobId: string): Promise<readonly UnfinishedCorrection[]>;
}

export interface UnfinishedCorrection {
  readonly kind: "correction_request";
  /** The request's id. */
  readonly id: string;
}

export const unfinishedCorrectionsPort = definePort<UnfinishedCorrections>("review_centre.unfinishedCorrections", {
  humanOnly: true,
  roles: ["ceo"],
});
