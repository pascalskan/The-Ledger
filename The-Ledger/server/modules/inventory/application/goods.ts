import { NotFoundError, type UnitOfWork } from "../../../platform";
import { isStoreOpenForGoods } from "../domain/access-policy";
import { addQuantities, negate } from "../domain/decimal";
import { RefusedError } from "../domain/errors";
import { alertFor, signedQuantity, type MovementKind } from "../domain/movement";
import type { ItemRecord, LocationRecord, NewMovement, RowLock } from "../domain/repositories";
import type { Actor, InventoryDependencies } from "./context";
import { audit, publish } from "./records";

// The goods of a movement: their locks, what a movement leaves behind, and the write-off. Shared by the
// people's commands, the approval of a request and the usage subscriber.

export interface Place {
  readonly location: LocationRecord;
  readonly sitePmId: string | null;
  readonly siteArchived: boolean;
}

export interface Goods {
  readonly item: ItemRecord;
  /** In the order asked. */
  readonly places: readonly Place[];
}

/**
 * The locks of §4.13 above the level: the site `S` of each site's store, ascending; the item; each
 * location `S`, ascending. What a store is judged by is read after its site's lock (D-45).
 */
export async function lockGoods(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  itemId: string,
  locationIds: readonly string[],
  itemLock: RowLock,
): Promise<Goods> {
  // A location's site never changes, so it may be read before the locks.
  const peeked: LocationRecord[] = [];
  for (const locationId of locationIds) {
    const location = await deps.locations.find(uow, locationId);
    if (location === null) throw new NotFoundError();
    peeked.push(location);
  }
  const siteIds = [...new Set(peeked.flatMap((location) => (location.siteId === null ? [] : [location.siteId])))];
  const sites = new Map<string, { sitePmId: string | null; siteArchived: boolean }>();
  for (const siteId of siteIds.sort()) {
    const site = (await deps.operations.lockSiteForUse(uow, siteId))!;
    sites.set(siteId, { sitePmId: site.assignedPmId as string | null, siteArchived: site.status === "archived" });
  }
  if (!(await deps.items.lock(uow, itemId, itemLock))) throw new NotFoundError();
  for (const locationId of [...locationIds].sort()) {
    if (!(await deps.locations.lock(uow, locationId, "share"))) throw new NotFoundError();
  }
  const places: Place[] = [];
  for (const locationId of locationIds) {
    const location = (await deps.locations.find(uow, locationId))!;
    const site = location.siteId === null ? undefined : sites.get(location.siteId);
    places.push({ location, sitePmId: site?.sitePmId ?? null, siteArchived: site?.siteArchived ?? false });
  }
  return { item: (await deps.items.find(uow, itemId))!, places };
}

export function requireOpen(actor: Actor, places: readonly Place[]): void {
  for (const { location, sitePmId } of places) {
    if (!isStoreOpenForGoods(actor, { type: location.type, sitePmId })) throw new RefusedError("FORBIDDEN");
  }
}

/**
 * What a movement leaves behind: its events, and the one alert it may raise (§4.4). The level is read
 * after it, now locked by the movement's own write. Answers it.
 */
export async function announce(
  deps: Pick<InventoryDependencies, "levels">,
  uow: UnitOfWork,
  item: ItemRecord,
  place: { readonly locationId: string; readonly closed: boolean },
  movement: { readonly movementId: string; readonly kind: MovementKind; readonly quantity: string; readonly jobId?: string },
): Promise<string> {
  const { locationId } = place;
  const { jobId } = movement;
  const level = (await deps.levels.read(uow, item.itemId, locationId))!;
  const named = { movementId: movement.movementId, stockItemId: item.itemId, locationId };
  await publish(uow, "stockLevelUpdated", movement.movementId, { ...named, kind: movement.kind, quantity: movement.quantity, level }, jobId);
  const reason = alertFor({
    kind: movement.kind,
    quantity: movement.quantity,
    level,
    item: { active: item.status === "active", threshold: item.reorderThreshold },
    placeClosed: place.closed,
  });
  if (reason !== null) {
    const threshold = item.reorderThreshold;
    await audit(uow, {
      type: "stockLowAlertTriggered",
      source: "stock_movement",
      id: movement.movementId,
      previousValue: { level: addQuantities(level, negate(movement.quantity)) },
      newValue: { stockItemId: item.itemId, locationId, level },
      metadata: { threshold, reason },
      jobId,
    });
    await publish(uow, "stockLowAlertTriggered", movement.movementId, { ...named, reason, level, threshold }, jobId);
  }
  return level;
}

/** A person's movement's place, as `announce` judges it. */
export const at = ({ location, siteArchived }: Place) => ({
  locationId: location.locationId,
  closed: location.status !== "active" || siteArchived,
});

export const levelBefore = (after: string, movement: NewMovement) => addQuantities(after, negate(movement.quantity));

export interface WriteOff {
  readonly movementId: string;
  readonly quantity: string;
  readonly reason: string;
  /** The request being approved, if it is one. */
  readonly request: { readonly requestId: string; readonly requestedBy: string } | null;
}

/**
 * The write-off itself, the goods locked and the level found to be enough: the same for the CEO's own
 * command and for approving a request (§4.17).
 */
export async function recordWriteOff(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  { item, places }: Goods,
  writeOff: WriteOff,
): Promise<boolean> {
  const [place] = places as [Place];
  const { movementId, quantity, reason, request } = writeOff;
  const movement: NewMovement = {
    movementId,
    kind: "writeoff",
    itemId: item.itemId,
    locationId: place.location.locationId,
    quantity: signedQuantity("writeoff", quantity),
    transferId: null,
    note: reason,
    recordedBy: actor.userId,
    writeOffRequestId: request?.requestId ?? null,
    requestedBy: request?.requestedBy ?? null,
  };
  if ((await deps.movements.insert(uow, [movement])) === 0) return false;
  // The cost in force now, whenever it was asked.
  const { unitCost } = (await deps.costs.costsInForce(uow, [item.itemId])).get(item.itemId)!;
  await deps.costs.insertMovementCost(uow, movementId, unitCost);
  const after = await announce(deps, uow, item, at(place), movement);
  await audit(uow, {
    type: "stockWriteOffApproved",
    source: "stock_movement",
    id: movementId,
    previousValue: { level: levelBefore(after, movement) },
    newValue: {
      stockItemId: item.itemId,
      locationId: place.location.locationId,
      quantity,
      unitCost,
      reason,
      level: after,
    },
    metadata:
      request === null ? undefined : { writeOffRequestId: request.requestId, requestedBy: request.requestedBy },
  });
  await publish(uow, "stockWriteOffApproved", movementId, {
    movementId,
    stockItemId: item.itemId,
    locationId: place.location.locationId,
    // What was written off, as entered: the level event carries the signed figure.
    quantity,
  });
  return true;
}
