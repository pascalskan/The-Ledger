import type { UnitOfWork } from "../../../platform";
import type { ArchivedEquipment } from "../../identity";
import type { AssetRepository, AssignmentRepository } from "../domain/asset-repositories";
import { isUuid } from "../domain/ids";
import type { LocationRepository } from "../domain/repositories";

// F4a-6, `identity.archivedEquipment` (§4.6): what an archived person still holds, shown to the CEO
// before reactivating them. No money, and nothing is written.

const SHOWN = 200;
/** Before every location id, so that the first van after `(holder, this)` is the holder's first. */
const FIRST_ID = "00000000-0000-0000-0000-000000000000";

export interface HoldingReads {
  readonly assets: AssetRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
  readonly locations: LocationRepository<UnitOfWork>;
}

export async function describeHoldings(deps: HoldingReads, uow: UnitOfWork, rawId: string): Promise<ArchivedEquipment> {
  const none = { items: [], truncated: false };
  if (!isUuid(rawId)) return { assetAssignments: none, vans: none };
  const userId = rawId.toLowerCase();

  // By asset id, one more than is shown.
  const open = (
    await deps.assignments.listOpen(uow, "worker", { first: userId, second: FIRST_ID }, SHOWN + 1)
  ).filter((row) => row.workerId === userId);
  const names = new Map(
    (await deps.assets.readByIds(uow, open.map((row) => row.assetId))).map((asset) => [asset.assetId, asset.name]),
  );
  // A person holds at most one active van (§3.3).
  const vans = (await deps.locations.listHeldVans(uow, { first: userId, second: FIRST_ID }, 1)).filter(
    (van) => van.holderWorkerId === userId,
  );
  return {
    assetAssignments: {
      items: open.slice(0, SHOWN).map((row) => ({
        assignmentId: row.assignmentId,
        assetId: row.assetId,
        name: names.get(row.assetId)!,
      })),
      truncated: open.length > SHOWN,
    },
    vans: { items: vans.map((van) => ({ locationId: van.locationId, name: van.name })), truncated: false },
  };
}
