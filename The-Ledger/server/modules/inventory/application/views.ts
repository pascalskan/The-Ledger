import type { UnitOfWork } from "../../../platform";
import { seesJobContent } from "../domain/access-policy";
import { isAtLeast, isNegative, totalCost } from "../domain/decimal";
import type {
  CostRecord,
  ItemRecord,
  LevelRecord,
  LocationRecord,
  MovementRecord,
  WriteOffRequestRecord,
} from "../domain/repositories";
import type { Actor, InventoryDependencies } from "./context";
import { inBlocks, personRefs } from "./people";

// The responses of §6.3, each page built with one question of each kind.

export async function itemViews(deps: InventoryDependencies, uow: UnitOfWork, items: readonly ItemRecord[]) {
  const itemIds = items.map((item) => item.itemId);
  const costs = await deps.costs.costsInForce(uow, itemIds);
  const totals = await deps.levels.totalsOf(uow, itemIds);
  const person = await personRefs(deps.users, uow, [...costs.values()].map((cost) => cost.setBy));
  return items.map((item) => {
    // An item gets its first cost in the unit that creates it: the database says so at commit.
    const cost = costs.get(item.itemId)!;
    return {
      itemId: item.itemId,
      name: item.name,
      sku: item.sku,
      category: item.category,
      description: item.description,
      unit: item.unit,
      reorderThreshold: item.reorderThreshold,
      status: item.status,
      totalQuantity: totals.get(item.itemId) ?? "0.000",
      unitCost: cost.unitCost,
      currency: cost.currency,
      costSetBy: person(cost.setBy),
      costSetAt: cost.setAt,
      createdAt: item.createdAt,
    };
  });
}

export async function costViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  costs: readonly CostRecord[],
) {
  const person = await personRefs(deps.users, uow, costs.map((cost) => cost.setBy));
  return costs.map((cost) => ({
    id: cost.costId,
    unitCost: cost.unitCost,
    currency: cost.currency,
    setBy: person(cost.setBy),
    setAt: cost.setAt,
  }));
}

/** The sites among these, archived or not. */
export async function archivedSites(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  siteIds: readonly (string | null)[],
): Promise<Set<string>> {
  const ids = siteIds.filter((id): id is string => id !== null);
  const sites = await inBlocks(ids, (block) => deps.operations.getSiteContexts(uow, block));
  return new Set(sites.filter((site) => site.status === "archived").map((site) => site.siteId as string));
}

export async function locationViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  locations: readonly LocationRecord[],
) {
  const archived = await archivedSites(deps, uow, locations.map((location) => location.siteId));
  const person = await personRefs(deps.users, uow, locations.map((location) => location.holderWorkerId));
  return locations.map((location) => ({
    locationId: location.locationId,
    type: location.type,
    name: location.name,
    siteId: location.siteId,
    holder: person(location.holderWorkerId),
    isDefault: location.isDefault,
    status: location.status,
    siteArchived: location.siteId !== null && archived.has(location.siteId),
  }));
}

export async function levelViews(deps: InventoryDependencies, uow: UnitOfWork, levels: readonly LevelRecord[]) {
  const archived = await archivedSites(deps, uow, levels.map((level) => level.siteId));
  return levels.map((level) => ({
    itemId: level.itemId,
    itemName: level.itemName,
    unit: level.unit,
    locationId: level.locationId,
    locationName: level.locationName,
    quantity: level.quantity,
    negative: isNegative(level.quantity),
    // A closed place is not short (§4.4).
    belowThreshold:
      level.itemActive &&
      level.threshold !== null &&
      !isAtLeast(level.quantity, `${level.threshold}`) &&
      level.locationStatus === "active" &&
      !(level.siteId !== null && archived.has(level.siteId)),
    updatedAt: level.updatedAt,
  }));
}

export async function movementViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  movements: readonly MovementRecord[],
) {
  const costs = await deps.costs.movementCosts(
    uow,
    movements
      .filter((movement) => movement.kind === "replenishment" || movement.kind === "writeoff")
      .map((movement) => movement.movementId),
  );
  const jobIds = movements.flatMap((movement) => (movement.jobId === null ? [] : [movement.jobId]));
  const jobs = await inBlocks(jobIds, (block) => deps.operations.getJobContexts(uow, block));
  const byId = new Map(jobs.map((job) => [job.jobId as string, job]));
  // A job's content is its own manager's and the CEO's (D-46).
  const sees = (jobId: string | null) =>
    jobId !== null && seesJobContent(actor, (byId.get(jobId)?.assignedPmId as string | undefined) ?? null);
  const person = await personRefs(
    deps.users,
    uow,
    movements.flatMap((movement) => [
      movement.recordedBy,
      movement.requestedBy,
      sees(movement.jobId) ? movement.workerId : null,
    ]),
  );
  const items = new Map(
    (await deps.items.readByIds(uow, [...new Set(movements.map((movement) => movement.itemId))])).map((item) => [
      item.itemId,
      item,
    ]),
  );
  const places = new Map(
    (await deps.locations.readByIds(uow, [...new Set(movements.map((movement) => movement.locationId))])).map(
      (place) => [place.locationId, place],
    ),
  );
  return movements.map((movement) => {
    const cost = costs.get(movement.movementId);
    const shown = sees(movement.jobId);
    return {
      movementId: movement.movementId,
      kind: movement.kind,
      itemId: movement.itemId,
      itemName: items.get(movement.itemId)!.name,
      unit: items.get(movement.itemId)!.unit,
      locationId: movement.locationId,
      locationName: places.get(movement.locationId)!.name,
      quantity: movement.quantity,
      transferId: movement.transferId,
      note: movement.note,
      recordedBy: person(movement.recordedBy),
      recordedAt: movement.recordedAt,
      unitCost: cost?.unitCost ?? null,
      totalCost: cost === undefined ? null : totalCost(movement.quantity, cost.unitCost),
      jobId: shown ? movement.jobId : null,
      jobTitle: shown ? byId.get(movement.jobId!)!.title : null,
      worker: person(shown ? movement.workerId : null),
      submissionId: shown ? movement.submissionId : null,
      writeOffRequestId: movement.writeOffRequestId,
      requestedBy: person(movement.requestedBy),
    };
  });
}

export async function requestViews(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  requests: readonly WriteOffRequestRecord[],
) {
  const items = new Map(
    (await deps.items.readByIds(uow, requests.map((request) => request.itemId))).map((item) => [item.itemId, item]),
  );
  const locations = new Map(
    (await deps.locations.readByIds(uow, requests.map((request) => request.locationId))).map((location) => [
      location.locationId,
      location,
    ]),
  );
  const movements = await deps.movements.movementsOfRequests(
    uow,
    requests.filter((request) => request.status === "approved").map((request) => request.requestId),
  );
  const person = await personRefs(
    deps.users,
    uow,
    requests.flatMap((request) => [request.requestedBy, request.decidedBy]),
  );
  return requests.map((request) => ({
    requestId: request.requestId,
    itemId: request.itemId,
    itemName: items.get(request.itemId)!.name,
    unit: items.get(request.itemId)!.unit,
    locationId: request.locationId,
    locationName: locations.get(request.locationId)!.name,
    quantity: request.quantity,
    reason: request.reason,
    requestedBy: person(request.requestedBy),
    requestedAt: request.requestedAt,
    status: request.status,
    decidedBy: person(request.decidedBy),
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
    movementId: movements.get(request.requestId) ?? null,
  }));
}
