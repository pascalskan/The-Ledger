import { randomUUID } from "node:crypto";
import { buildPage, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { parseUnitCost } from "../domain/decimal";
import { RefusedError } from "../domain/errors";
import { parseId } from "../domain/ids";
import {
  itemDescription,
  itemName,
  itemSku,
  itemUnit,
  ITEM_STATUSES,
  parseCategory,
  parseThreshold,
  requireDescription,
  sameItemFields,
  type ItemFields,
} from "../domain/item";
import type { ItemRecord } from "../domain/repositories";
import { parseCode } from "../domain/text-rule";
import { command, query, type InventoryDependencies } from "./context";
import { costBody, fieldsOf, itemBody, itemChanges, itemQuery, pageOf, pageQuery, timeCursor } from "./inputs";
import { audit } from "./records";
import { costViews, itemViews } from "./views";

// UC4a-01 to 04 and Q4a-01, 02.

const optional = <T>(raw: unknown, parse: (value: unknown) => T): T | null =>
  raw === undefined || raw === null ? null : parse(raw);

async function viewOf(deps: InventoryDependencies, uow: UnitOfWork, itemId: string) {
  const item = await deps.items.find(uow, itemId);
  if (item === null) throw new NotFoundError();
  return (await itemViews(deps, uow, [item]))[0]!;
}

/** `NKU` on the item, then it is read in a new statement. */
async function locked(deps: InventoryDependencies, uow: UnitOfWork, itemId: string): Promise<ItemRecord> {
  if (!(await deps.items.lock(uow, itemId, "no_key_update"))) throw new NotFoundError();
  return (await deps.items.find(uow, itemId))!;
}

const requireActive = (item: ItemRecord) => {
  if (item.status !== "active") throw new RefusedError("ITEM_DISCONTINUED");
};

export async function createStockItem(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(itemBody, input);
    const itemId = parseId("itemId", sent.itemId);
    const category = parseCategory(sent.category);
    const fields = {
      name: itemName(sent.name)!,
      sku: optional(sent.sku, itemSku),
      category,
      description: optional(sent.description, itemDescription),
      reorderThreshold: optional(sent.reorderThreshold, parseThreshold),
    };
    const unit = itemUnit(sent.unit)!;
    const unitCost = parseUnitCost("unitCost", sent.unitCost);
    requireDescription(category, fields.description);
    return { itemId, category, fields, unit, unitCost };
  };
  return command(deps, context, "manageItems", parse, async (uow, actor, { itemId, category, fields, unit, unitCost }) => {
    const repeat = async (found: ItemRecord) => {
      if (found.createdBy !== actor.userId) throw new RefusedError("ID_IN_USE");
      return { item: (await itemViews(deps, uow, [found]))[0]!, created: false };
    };
    const known = await deps.items.find(uow, itemId);
    if (known !== null) return repeat(known);
    if (!(await deps.locations.hasDefault(uow))) throw new RefusedError("NO_DEPOT");
    if (!(await deps.items.insert(uow, { itemId, ...fields, unit, createdBy: actor.userId }))) {
      return repeat((await deps.items.find(uow, itemId))!);
    }
    await deps.costs.insertItemCost(uow, { costId: randomUUID(), itemId, unitCost, setBy: actor.userId });
    await audit(uow, {
      type: "stockItemCreated",
      source: "stock_item",
      id: itemId,
      newValue: { category, unit, reorderThreshold: fields.reorderThreshold, unitCost },
    });
    return { item: await viewOf(deps, uow, itemId), created: true };
  });
}

export async function updateStockItem(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const itemId = parseId("itemId", rawId);
    const sent = fieldsOf(itemChanges, input);
    const changes: Partial<ItemFields> = {
      ...(sent.name !== undefined && { name: itemName(sent.name)! }),
      ...(sent.sku !== undefined && { sku: optional(sent.sku, itemSku) }),
      ...(sent.category !== undefined && { category: parseCategory(sent.category) }),
      ...(sent.description !== undefined && { description: optional(sent.description, itemDescription) }),
      ...(sent.reorderThreshold !== undefined && {
        reorderThreshold: optional(sent.reorderThreshold, parseThreshold),
      }),
    };
    return { itemId, changes };
  };
  return command(deps, context, "manageItems", parse, async (uow, _actor, { itemId, changes }) => {
    const item = await locked(deps, uow, itemId);
    const next: ItemFields = {
      name: item.name,
      sku: item.sku,
      category: item.category,
      description: item.description,
      reorderThreshold: item.reorderThreshold,
      ...changes,
    };
    if (sameItemFields(item, next)) return viewOf(deps, uow, itemId);
    requireActive(item);
    requireDescription(next.category, next.description);
    await deps.items.update(uow, itemId, next);
    const valued = (of: ItemFields) => ({
      name: of.name,
      sku: of.sku,
      reorderThreshold: of.reorderThreshold,
      category: of.category,
    });
    await audit(uow, {
      type: "stockItemUpdated",
      source: "stock_item",
      id: itemId,
      previousValue: valued(item),
      newValue: valued(next),
      // Free text is named as changed, not copied.
      metadata: { changed: next.description === item.description ? [] : ["description"] },
    });
    return viewOf(deps, uow, itemId);
  });
}

export async function setStockItemCost(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => ({
    itemId: parseId("itemId", rawId),
    unitCost: parseUnitCost("unitCost", fieldsOf(costBody, input).unitCost),
  });
  return command(deps, context, "manageItems", parse, async (uow, actor, { itemId, unitCost }) => {
    const item = await locked(deps, uow, itemId);
    const current = (await deps.costs.costsInForce(uow, [itemId])).get(itemId)!;
    if (current.unitCost === unitCost) return viewOf(deps, uow, itemId);
    requireActive(item);
    await deps.costs.insertItemCost(uow, { costId: randomUUID(), itemId, unitCost, setBy: actor.userId });
    await audit(uow, {
      type: "stockItemCostChanged",
      source: "stock_item",
      id: itemId,
      previousValue: { unitCost: current.unitCost },
      newValue: { unitCost },
    });
    return viewOf(deps, uow, itemId);
  });
}

export async function discontinueStockItem(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("itemId", rawId);
  return command(deps, context, "manageItems", parse, async (uow, actor, itemId) => {
    const item = await locked(deps, uow, itemId);
    if (item.status === "discontinued") return viewOf(deps, uow, itemId);
    await deps.items.discontinue(uow, itemId, actor.userId);
    await audit(uow, {
      type: "stockItemDiscontinued",
      source: "stock_item",
      id: itemId,
      previousValue: { status: "active" },
      newValue: { status: "discontinued" },
    });
    return viewOf(deps, uow, itemId);
  });
}

export async function getStockItem(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("itemId", rawId);
  return query(deps, context, "seeStock", parse, (uow, _actor, itemId) => viewOf(deps, uow, itemId));
}

export async function listStockItems(deps: InventoryDependencies, context: ExecutionContext, raw: Record<string, unknown>) {
  const parse = () => {
    const { status } = fieldsOf(itemQuery, raw);
    const filter = { status: status === undefined ? undefined : parseCode("status", status, ITEM_STATUSES) };
    return { filter, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { filter, limit, after }) => {
    const rows = await deps.items.list(uow, filter, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.itemId }));
    return { ...page, data: await itemViews(deps, uow, page.data) };
  });
}

export async function listCostHistory(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const itemId = parseId("itemId", rawId);
    fieldsOf(pageQuery, raw);
    return { itemId, ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "seeStock", parse, async (uow, _actor, { itemId, limit, after }) => {
    if ((await deps.items.find(uow, itemId)) === null) throw new NotFoundError();
    const rows = await deps.costs.history(uow, itemId, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.costId }));
    return { ...page, data: await costViews(deps, uow, page.data) };
  });
}
