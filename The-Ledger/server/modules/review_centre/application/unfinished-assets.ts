import { definePort, type UnitOfWork } from "../../../platform";

// The equipment still on a job, as closing it asks for it (D-39; Phase 4a spec §4.6). Inventory provides it.

export interface UnfinishedAssets {
  /**
   * Every open assignment whose target is the job, by asset. An unknown job, or another company's, has
   * none. It locks nothing: a closing holds the job's lock, which assigning to the job takes too.
   */
  listForJob(uow: UnitOfWork, jobId: string): Promise<readonly UnfinishedAsset[]>;
}

export interface UnfinishedAsset {
  readonly kind: "asset_assignment";
  /** The assignment's id. */
  readonly id: string;
}

export const unfinishedAssetsPort = definePort<UnfinishedAssets>("review_centre.unfinishedAssets", {
  humanOnly: true,
  roles: ["ceo"],
});
