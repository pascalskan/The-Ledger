import type { UnitOfWork } from "../../../platform";
import type { UnfinishedAssets } from "../../review_centre";
import type { AssignmentRepository } from "../domain/asset-repositories";
import { isUuid } from "../domain/ids";

// F4a-7, `review_centre.unfinishedAssets` (§4.6, D-39): the equipment closing a job asks the CEO to
// confirm. What a worker holds, or is stationed at the site, is not on the job. Nothing is written.

export function createUnfinishedEquipment(assignments: AssignmentRepository<UnitOfWork>): UnfinishedAssets {
  return Object.freeze({
    async listForJob(uow: UnitOfWork, jobId: string) {
      if (!isUuid(jobId)) return [];
      const ids = await assignments.listOpenOnJob(uow, jobId.toLowerCase());
      return ids.map((id) => ({ kind: "asset_assignment" as const, id }));
    },
  });
}
