import { randomUUID } from "node:crypto";
import type { Subscriber, UnitOfWork } from "../../../platform";
import { CONSUMED_EVENTS } from "../domain/catalogue";
import { negate } from "../domain/decimal";
import type { ItemRepository, LevelRepository } from "../domain/repositories";
import { isSameCorrection, isSameEquipmentRecord, isSameMutation, type AppliedUsageRepository } from "../domain/applied-usage";
import { announce } from "./goods";
import { parseCorrection, parseEquipmentRecord, parseMutation } from "./usage-payloads";

// UC4a-22 and 23 (§4.7). Stock leaves the count here and by no person's request. The handlers refuse
// nothing for a business reason: a discontinued item, a closed place or job and a negative level all
// apply. An event sent again changes nothing; the same id with other content throws, to be seen.

export interface UsageDependencies {
  readonly applied: AppliedUsageRepository<UnitOfWork>;
  readonly items: ItemRepository<UnitOfWork>;
  readonly levels: LevelRepository<UnitOfWork>;
}

async function applyStock(deps: UsageDependencies, uow: UnitOfWork, payload: unknown): Promise<void> {
  const mutation = parseMutation(payload);
  const movementId = randomUUID();
  if (!(await deps.applied.insertMovement(uow, { movementId, mutation }))) {
    const [found] = await deps.applied.mutations(uow, [mutation.mutationId]);
    if (found === undefined || !isSameMutation(found, mutation)) {
      throw new Error("This mutation was applied with other content");
    }
    return;
  }
  const item = (await deps.items.find(uow, mutation.stockItemId))!;
  await announceUnread(deps, uow, item, mutation.locationId, {
    movementId,
    kind: "usage",
    quantity: negate(mutation.quantity),
    jobId: mutation.jobId,
  });
}

/**
 * The worker's role reads no location, so none is taken as closed. Late usage at an archived site's
 * store may alert once, and so may usage or a correction at a closed place to which a correction has
 * returned goods (§4.4).
 */
async function announceUnread(
  deps: UsageDependencies,
  uow: UnitOfWork,
  item: Parameters<typeof announce>[2],
  locationId: string,
  movement: Parameters<typeof announce>[4],
): Promise<void> {
  await announce(deps, uow, item, { locationId, closed: false }, movement);
}

/** §4.16. It refuses nothing for a business reason, and a correction that changed no stock does nothing. */
async function applyCorrection(deps: UsageDependencies, uow: UnitOfWork, payload: unknown): Promise<void> {
  const correction = parseCorrection(payload);
  if (correction.stock === null) return;
  const movementId = randomUUID();
  if (!(await deps.applied.insertCorrection(uow, { movementId, correction }))) {
    const [found] = await deps.applied.corrections(uow, [correction.correctionId]);
    if (found === undefined || !isSameCorrection(found, correction)) {
      throw new Error("This correction was applied with other content");
    }
    return;
  }
  const { stockItemId, locationId, quantity } = correction.stock;
  const item = (await deps.items.find(uow, stockItemId))!;
  await announceUnread(deps, uow, item, locationId, { movementId, kind: "correction", quantity, jobId: correction.jobId });
}

async function applyEquipment(deps: UsageDependencies, uow: UnitOfWork, payload: unknown): Promise<void> {
  const record = parseEquipmentRecord(payload);
  if (await deps.applied.insertEquipment(uow, record)) return;
  const [found] = await deps.applied.equipmentRecords(uow, [record.equipmentRecordId]);
  if (found === undefined || !isSameEquipmentRecord(found, record)) {
    throw new Error("This equipment record was applied with other content");
  }
}

/**
 * All are `any`: they finish what a person approved while the company was active, and nothing else
 * would deliver it again (§4.7).
 */
export function usageSubscribers(deps: UsageDependencies): readonly Subscriber[] {
  return [
    {
      name: "inventory.applyStockUsage",
      eventTypes: [CONSUMED_EVENTS.stockUsed],
      tenantStatusPolicy: "any",
      handle: (event, uow) => applyStock(deps, uow, event.payload),
    },
    {
      name: "inventory.applyAssetUsage",
      eventTypes: [CONSUMED_EVENTS.equipmentUsed],
      tenantStatusPolicy: "any",
      handle: (event, uow) => applyEquipment(deps, uow, event.payload),
    },
    {
      name: "inventory.applyStockCorrection",
      eventTypes: [CONSUMED_EVENTS.voided, CONSUMED_EVENTS.adjusted],
      tenantStatusPolicy: "any",
      handle: (event, uow) => applyCorrection(deps, uow, event.payload),
    },
  ];
}
