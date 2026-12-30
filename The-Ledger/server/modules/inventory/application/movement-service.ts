import { randomUUID } from "node:crypto";
import { buildPage, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { seesJobContent } from "../domain/access-policy";
import {
  isNegative,
  isZeroCost,
  parseQuantity,
  parseUnitCost,
} from "../domain/decimal";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { parseId } from "../domain/ids";
import { checkReceives } from "../domain/location";
import {
  movementNote,
  requireEnough,
  requireSameMovement,
  signedQuantity,
  writeOffReason,
  type MovementFacts,
} from "../domain/movement";
import type { MovementRecord, NewMovement } from "../domain/repositories";
import { command, query, type Actor, type InventoryDependencies } from "./context";
import {
  fieldsOf,
  movementQuery,
  pageOf,
  replenishmentBody,
  timeCursor,
  transferBody,
  writeOffBody,
} from "./inputs";
import { announce, at, levelBefore, lockGoods, recordWriteOff, requireOpen, type Place } from "./goods";
import { audit, publish } from "./records";
import { movementViews } from "./views";

// UC4a-10 to 12 and Q4a-05. A level changes only by a movement, which the database applies (§3.8).

const NOTHING = "0.000";

const factsOf = (movement: MovementRecord, unitCost: string | null): MovementFacts => ({
  kind: movement.kind,
  itemId: movement.itemId,
  locationId: movement.locationId,
  quantity: movement.quantity,
  note: movement.note,
  recordedBy: movement.recordedBy,
  unitCost,
});

const onlyView = async (
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  movement: MovementRecord,
) => (await movementViews(deps, uow, actor, [movement]))[0]!;

/** The movement of this id, if it is the one being sent again (§4.14); `ID_IN_USE` if another. */
async function repeated(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  movementId: string,
  sent: MovementFacts,
) {
  const found = await deps.movements.find(uow, movementId);
  if (found === null) return null;
  const cost = (await deps.costs.movementCosts(uow, [movementId])).get(movementId);
  requireSameMovement(factsOf(found, cost?.unitCost ?? null), sent);
  return { movement: await onlyView(deps, uow, actor, found), created: false };
}

const person = (actor: Actor) => ({ recordedBy: actor.userId, writeOffRequestId: null, requestedBy: null });

export async function replenish(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(replenishmentBody, input);
    const movementId = parseId("movementId", sent.movementId);
    const itemId = parseId("itemId", sent.itemId);
    const locationId = parseId("locationId", sent.locationId);
    const quantity = parseQuantity("quantity", sent.quantity);
    const unitCost = parseUnitCost("unitCost", sent.unitCost);
    const note = sent.note === undefined || sent.note === null ? null : movementNote(sent.note);
    const updateCost = sent.updateCatalogueCost === true;
    return { movementId, itemId, locationId, quantity, unitCost, note, updateCost };
  };
  return command(deps, context, "moveStock", parse, async (uow, actor, sent) => {
    const { movementId, itemId, locationId, quantity, unitCost, note, updateCost } = sent;
    const facts: MovementFacts = {
      kind: "replenishment",
      itemId,
      locationId,
      quantity,
      note,
      recordedBy: actor.userId,
      unitCost,
    };
    const again = () => repeated(deps, uow, actor, movementId, facts);
    const before = await again();
    if (before !== null) return before;

    const { item, places } = await lockGoods(deps, uow, itemId, [locationId], updateCost ? "no_key_update" : "share");
    requireOpen(actor, places);
    const [place] = places as [Place];
    const level = (await deps.levels.lock(uow, itemId, locationId)) ?? NOTHING;
    // One sent at the same time may have been written while this one waited.
    const meanwhile = await again();
    if (meanwhile !== null) return meanwhile;
    checkReceives({
      status: place.location.status,
      siteArchived: place.siteArchived,
      level,
      incoming: quantity,
    });
    if (note === null && (isZeroCost(unitCost) || isNegative(level))) {
      throw new InvalidValueError("note", "required", "Add a note saying why.");
    }
    if (updateCost && item.status !== "active") throw new RefusedError("ITEM_DISCONTINUED");

    const movement: NewMovement = {
      movementId,
      kind: "replenishment",
      itemId,
      locationId,
      quantity,
      transferId: null,
      note,
      ...person(actor),
    };
    if ((await deps.movements.insert(uow, [movement])) === 0) return (await again())!;
    await deps.costs.insertMovementCost(uow, movementId, unitCost);
    if (updateCost) {
      const current = (await deps.costs.costsInForce(uow, [itemId])).get(itemId)!;
      if (current.unitCost !== unitCost) {
        await deps.costs.insertItemCost(uow, { costId: randomUUID(), itemId, unitCost, setBy: actor.userId });
        await audit(uow, {
          type: "stockItemCostChanged",
          source: "stock_item",
          id: itemId,
          previousValue: { unitCost: current.unitCost },
          newValue: { unitCost },
        });
      }
    }
    const after = await announce(deps, uow, item, at(place), movement);
    await audit(uow, {
      type: "stockReplenishmentRecorded",
      source: "stock_movement",
      id: movementId,
      previousValue: { level: levelBefore(after, movement) },
      newValue: { stockItemId: itemId, locationId, quantity, unitCost, level: after },
    });
    await publish(uow, "stockReplenishmentRecorded", movementId, {
      movementId,
      stockItemId: itemId,
      locationId,
      quantity,
    });
    return { movement: await onlyView(deps, uow, actor, (await deps.movements.find(uow, movementId))!), created: true };
  });
}

export async function transfer(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(transferBody, input);
    const transferId = parseId("transferId", sent.transferId);
    const itemId = parseId("itemId", sent.itemId);
    const fromId = parseId("fromLocationId", sent.fromLocationId);
    const toId = parseId("toLocationId", sent.toLocationId);
    const quantity = parseQuantity("quantity", sent.quantity);
    const note = sent.note === undefined || sent.note === null ? null : movementNote(sent.note);
    if (fromId === toId) {
      throw new InvalidValueError("toLocationId", "format", "Choose two different locations.");
    }
    return { transferId, itemId, fromId, toId, quantity, note };
  };
  return command(deps, context, "moveStock", parse, async (uow, actor, sent) => {
    const { transferId, itemId, fromId, toId, quantity, note } = sent;

    const answer = async (rows: readonly MovementRecord[], created: boolean) => ({
      movements: await movementViews(
        deps,
        uow,
        actor,
        [...rows].sort((a, b) => (a.locationId < b.locationId ? -1 : 1)),
      ),
      created,
    });
    const again = async () => {
      const rows = await deps.movements.findTransfer(uow, transferId);
      if (rows.length === 0) return null;
      for (const [kind, locationId] of [
        ["transfer_out", fromId],
        ["transfer_in", toId],
      ] as const) {
        const row = rows.find((found) => found.kind === kind);
        if (row === undefined) throw new Error("A transfer has two rows");
        requireSameMovement(factsOf(row, null), {
          kind,
          itemId,
          locationId,
          quantity: signedQuantity(kind, quantity),
          note,
          recordedBy: actor.userId,
          unitCost: null,
        });
      }
      return answer(rows, false);
    };
    const before = await again();
    if (before !== null) return before;

    // `NKU` on the item: only a transfer touches two levels of it (§4.13).
    const { item, places } = await lockGoods(deps, uow, itemId, [fromId, toId], "no_key_update");
    requireOpen(actor, places);
    const [from, to] = places as [Place, Place];
    const levels = new Map<string, string>();
    for (const locationId of [fromId, toId].sort()) {
      levels.set(locationId, (await deps.levels.lock(uow, itemId, locationId)) ?? NOTHING);
    }
    const meanwhile = await again();
    if (meanwhile !== null) return meanwhile;
    checkReceives({
      status: to.location.status,
      siteArchived: to.siteArchived,
      level: levels.get(toId)!,
      incoming: quantity,
    });
    requireEnough(levels.get(fromId)!, quantity);

    const side = (kind: "transfer_out" | "transfer_in", locationId: string): NewMovement => ({
      movementId: randomUUID(),
      kind,
      itemId,
      locationId,
      quantity: signedQuantity(kind, quantity),
      transferId,
      note,
      ...person(actor),
    });
    const out = side("transfer_out", fromId);
    const into = side("transfer_in", toId);
    // One statement, `out` first: two with one `transferId` meet at the same key, never each holding
    // the row the other wants (§4.13).
    const written = await deps.movements.insert(uow, [out, into]);
    if (written === 0) return (await again())!;
    if (written !== 2) throw new Error("A transfer was half written");
    const fromAfter = await announce(deps, uow, item, at(from), out);
    const toAfter = await announce(deps, uow, item, at(to), into);
    await audit(uow, {
      type: "stockTransferRecorded",
      source: "stock_movement",
      id: out.movementId,
      previousValue: { fromLevel: levelBefore(fromAfter, out), toLevel: levelBefore(toAfter, into) },
      newValue: {
        stockItemId: itemId,
        fromLocationId: fromId,
        toLocationId: toId,
        quantity,
        fromLevel: fromAfter,
        toLevel: toAfter,
      },
      metadata: { transferId, movementIds: [out.movementId, into.movementId] },
    });
    return answer(await deps.movements.findTransfer(uow, transferId), true);
  });
}

export async function writeOff(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(writeOffBody, input);
    const movementId = parseId("movementId", sent.movementId);
    const itemId = parseId("itemId", sent.itemId);
    const locationId = parseId("locationId", sent.locationId);
    const quantity = parseQuantity("quantity", sent.quantity);
    const reason = writeOffReason(sent.reason)!;
    return { movementId, itemId, locationId, quantity, reason };
  };
  return command(deps, context, "writeOff", parse, async (uow, actor, sent) => {
    const { movementId, itemId, locationId, quantity, reason } = sent;
    const again = () =>
      repeated(deps, uow, actor, movementId, {
        kind: "writeoff",
        itemId,
        locationId,
        quantity: signedQuantity("writeoff", quantity),
        note: reason,
        recordedBy: actor.userId,
        unitCost: null,
      });
    const before = await again();
    if (before !== null) return before;

    const goods = await lockGoods(deps, uow, itemId, [locationId], "share");
    requireOpen(actor, goods.places);
    const level = (await deps.levels.lock(uow, itemId, locationId)) ?? NOTHING;
    const meanwhile = await again();
    if (meanwhile !== null) return meanwhile;
    requireEnough(level, quantity);
    const written = await recordWriteOff(deps, uow, actor, goods, { movementId, quantity, reason, request: null });
    if (!written) return (await again())!;
    return { movement: await onlyView(deps, uow, actor, (await deps.movements.find(uow, movementId))!), created: true };
  });
}

export async function listMovements(deps: InventoryDependencies, context: ExecutionContext, raw: Record<string, unknown>) {
  const parse = () => {
    const sent = fieldsOf(movementQuery, raw);
    const filter = {
      itemId: sent.itemId === undefined ? undefined : parseId("itemId", sent.itemId),
      locationId: sent.locationId === undefined ? undefined : parseId("locationId", sent.locationId),
      jobId: sent.jobId === undefined ? undefined : parseId("jobId", sent.jobId),
      people: sent.madeBy === "people",
    };
    return { filter, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, actor, { filter, limit, after }) => {
    if (filter.jobId !== undefined) {
      const [job] = await deps.operations.getJobContexts(uow, [filter.jobId]);
      // Another's job is as unknown to a manager as one that is not there (§6.1).
      if (job === undefined || !seesJobContent(actor, job.assignedPmId as string)) throw new NotFoundError();
    }
    const rows = await deps.movements.list(uow, filter, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.movementId }));
    return { ...page, data: await movementViews(deps, uow, actor, page.data) };
  });
}
