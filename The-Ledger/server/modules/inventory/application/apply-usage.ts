import { randomUUID } from "node:crypto";
import type { Subscriber, UnitOfWork } from "../../../platform";
import { CONSUMED_EVENTS } from "../domain/catalogue";
import { negate } from "../domain/decimal";
import type { ItemRepository, LevelRepository } from "../domain/repositories";
import { isSameEquipmentRecord, isSameMutation, type AppliedUsageRepository } from "../domain/applied-usage";
import { announce } from "./movement-service";
import { parseEquipmentRecord, parseMutation } from "./usage-payloads";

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
  // The worker's role reads no location, so none is taken as closed. Late usage at an archived site's
  // store may alert once (§4.4). Once part 5.4 returns stock to a closed place, one there may hold
  // goods again: §4.4 will accept one alert there too.
  await announce(
    deps,
    uow,
    item,
    { locationId: mutation.locationId, closed: false },
    { movementId, kind: "usage", quantity: negate(mutation.quantity), jobId: mutation.jobId },
  );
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
 * Both are `any`: they finish what a person approved while the company was active, and nothing else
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
  ];
}
