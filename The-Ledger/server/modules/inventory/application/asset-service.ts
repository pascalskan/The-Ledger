import { randomUUID } from "node:crypto";
import { NotFoundError, type ExecutionContext, type JsonValue, type UnitOfWork } from "../../../platform";
import {
  assetDescription,
  assetName,
  parseAssetType,
  parseCostModel,
  parsePurchaseDate,
  requireAssetDescription,
  sameAssetFields,
  serialNumber,
  type AssetFields,
  type CostModel,
} from "../domain/asset";
import type { AssetRecord } from "../domain/asset-repositories";
import { parseAmount } from "../domain/decimal";
import { RefusedError } from "../domain/errors";
import { parseId } from "../domain/ids";
import type { RowLock } from "../domain/repositories";
import { assetViews } from "./asset-views";
import { command, type Actor, type InventoryDependencies } from "./context";
import { assetBody, assetChanges, fieldsOf, purchaseCostBody, rateBody } from "./inputs";
import { audit, publishAsset } from "./records";

// UC4a-13 to 16 and 21. The writes of a creation, a rate and a purchase cost are one code each, run by
// the CEO's own command and by the approval of a request (§4.17).

const optional = <T>(raw: unknown, parse: (value: unknown) => T): T | null =>
  raw === undefined || raw === null ? null : parse(raw);

export async function viewOfAsset(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  assetId: string,
  shiftWasOpen = false,
) {
  const asset = await deps.assets.find(uow, assetId);
  if (asset === null) throw new NotFoundError();
  return (await assetViews(deps, uow, [asset], shiftWasOpen))[0]!;
}

/** The asset lock, then the asset as it is now. */
export async function lockedAsset(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  assetId: string,
  strength: RowLock = "no_key_update",
): Promise<AssetRecord> {
  if (!(await deps.assets.lock(uow, assetId, strength))) throw new NotFoundError();
  return (await deps.assets.find(uow, assetId))!;
}

export function requireNotRetired(asset: AssetRecord): void {
  if (asset.status === "retired") throw new RefusedError("ASSET_RETIRED");
}

/** A place equipment is kept is an active location of the company. */
export async function requirePlace(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  locationId: string | null,
): Promise<void> {
  if (locationId === null) return;
  const location = await deps.locations.find(uow, locationId);
  if (location?.status !== "active") throw new RefusedError("LOCATION_NOT_AVAILABLE");
}

/** The request an approval is made for, named in the entries of what it writes. */
export interface FromRequest {
  readonly requestId: string;
  readonly requestedBy: string;
}

const requestMetadata = (request: FromRequest | null): Record<string, JsonValue> | undefined =>
  request === null ? undefined : { assetRequestId: request.requestId, requestedBy: request.requestedBy };

export interface NewAssetWrite extends AssetFields {
  readonly assetId: string;
  readonly costModel: CostModel;
  readonly costRate: string;
  readonly purchaseCost: string | null;
  readonly request: FromRequest | null;
}

/** The asset with its rate and purchase cost. Null when the id is taken. */
export async function recordAsset(deps: InventoryDependencies, uow: UnitOfWork, actor: Actor, asset: NewAssetWrite) {
  const { assetId, costModel, costRate, purchaseCost, request } = asset;
  if (!(await deps.assets.insert(uow, { ...asset, createdBy: actor.userId }))) return null;
  const rateId = randomUUID();
  await deps.assetCosts.insertRate(uow, { rateId, assetId, costModel, costRate, setBy: actor.userId });
  const purchaseCostId = purchaseCost === null ? null : randomUUID();
  if (purchaseCost !== null) {
    await deps.assetCosts.insertPurchaseCost(uow, {
      purchaseCostId: purchaseCostId!,
      assetId,
      purchaseCost,
      setBy: actor.userId,
    });
  }
  await audit(uow, {
    type: "assetCreated",
    source: "asset",
    id: assetId,
    newValue: { type: asset.type, status: "available", costModel, costRate, purchaseCost },
    metadata: requestMetadata(request),
  });
  await publishAsset(uow, "assetCreated", assetId, { assetId, assetType: asset.type });
  return { rateId, purchaseCostId };
}

export async function recordRate(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  assetId: string,
  rate: { readonly costModel: CostModel; readonly costRate: string; readonly request: FromRequest | null },
): Promise<string> {
  const { costModel, costRate, request } = rate;
  const current = (await deps.assetCosts.ratesInForce(uow, [assetId])).get(assetId)!;
  const rateId = randomUUID();
  await deps.assetCosts.insertRate(uow, { rateId, assetId, costModel, costRate, setBy: actor.userId });
  await audit(uow, {
    type: "assetCostChanged",
    source: "asset",
    id: assetId,
    previousValue: { costModel: current.costModel, costRate: current.costRate },
    newValue: { costModel, costRate },
    metadata: requestMetadata(request),
  });
  return rateId;
}

export async function recordPurchaseCost(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  assetId: string,
  cost: { readonly purchaseCost: string; readonly request: FromRequest | null },
): Promise<string> {
  const { purchaseCost, request } = cost;
  const current = (await deps.assetCosts.purchaseCostsInForce(uow, [assetId])).get(assetId);
  const purchaseCostId = randomUUID();
  await deps.assetCosts.insertPurchaseCost(uow, { purchaseCostId, assetId, purchaseCost, setBy: actor.userId });
  await audit(uow, {
    type: "assetCostChanged",
    source: "asset",
    id: assetId,
    previousValue: { purchaseCost: current?.purchaseCost ?? null },
    newValue: { purchaseCost },
    metadata: requestMetadata(request),
  });
  return purchaseCostId;
}

/** The fields of a new asset as sent, for a creation or an ask. */
export function assetFieldsOf(sent: {
  readonly name?: unknown;
  readonly type?: unknown;
  readonly description?: unknown;
  readonly serialNumber?: unknown;
  readonly purchaseDate?: unknown;
  readonly locationId?: unknown;
}): AssetFields {
  const fields: AssetFields = {
    name: assetName(sent.name),
    type: parseAssetType(sent.type),
    description: optional(sent.description, assetDescription),
    serialNumber: optional(sent.serialNumber, serialNumber),
    purchaseDate: optional(sent.purchaseDate, parsePurchaseDate),
    locationId: optional(sent.locationId, (raw) => parseId("locationId", raw)),
  };
  requireAssetDescription(fields.type, fields.description);
  return fields;
}

export async function createAsset(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(assetBody, input);
    return {
      assetId: parseId("assetId", sent.assetId),
      ...assetFieldsOf(sent),
      costModel: parseCostModel(sent.costModel),
      costRate: parseAmount("costRate", sent.costRate),
      purchaseCost: optional(sent.purchaseCost, (raw) => parseAmount("purchaseCost", raw)),
    };
  };
  return command(deps, context, "changeAssets", parse, async (uow, actor, sent) => {
    const repeat = async (found: AssetRecord) => {
      if (found.createdBy !== actor.userId) throw new RefusedError("ID_IN_USE");
      return { asset: await viewOfAsset(deps, uow, found.assetId), created: false };
    };
    const known = await deps.assets.find(uow, sent.assetId);
    if (known !== null) return repeat(known);
    await requirePlace(deps, uow, sent.locationId);
    if ((await recordAsset(deps, uow, actor, { ...sent, request: null })) === null) {
      return repeat((await deps.assets.find(uow, sent.assetId))!);
    }
    return { asset: await viewOfAsset(deps, uow, sent.assetId), created: true };
  });
}

export async function updateAsset(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const assetId = parseId("assetId", rawId);
    const sent = fieldsOf(assetChanges, input);
    const changes: Partial<AssetFields> = {
      ...(sent.name !== undefined && { name: assetName(sent.name) }),
      ...(sent.type !== undefined && { type: parseAssetType(sent.type) }),
      ...(sent.description !== undefined && { description: optional(sent.description, assetDescription) }),
      ...(sent.serialNumber !== undefined && { serialNumber: optional(sent.serialNumber, serialNumber) }),
      ...(sent.purchaseDate !== undefined && { purchaseDate: optional(sent.purchaseDate, parsePurchaseDate) }),
      ...(sent.locationId !== undefined && {
        locationId: optional(sent.locationId, (raw) => parseId("locationId", raw)),
      }),
    };
    return { assetId, changes };
  };
  return command(deps, context, "changeAssets", parse, async (uow, _actor, { assetId, changes }) => {
    const asset = await lockedAsset(deps, uow, assetId);
    const next: AssetFields = {
      name: asset.name,
      type: asset.type,
      description: asset.description,
      serialNumber: asset.serialNumber,
      purchaseDate: asset.purchaseDate,
      locationId: asset.locationId,
      ...changes,
    };
    if (sameAssetFields(asset, next)) return viewOfAsset(deps, uow, assetId);
    requireNotRetired(asset);
    requireAssetDescription(next.type, next.description);
    if (next.locationId !== asset.locationId) await requirePlace(deps, uow, next.locationId);
    await deps.assets.update(uow, assetId, next);
    const valued = (of: AssetFields) => ({
      locationId: of.locationId,
      name: of.name,
      serialNumber: of.serialNumber,
      purchaseDate: of.purchaseDate,
    });
    await audit(uow, {
      type: "assetUpdated",
      source: "asset",
      id: assetId,
      previousValue: valued(asset),
      newValue: valued(next),
      // The other fields are named as changed, not copied.
      metadata: { changed: (["type", "description"] as const).filter((field) => next[field] !== asset[field]) },
    });
    return viewOfAsset(deps, uow, assetId);
  });
}

export async function setAssetRate(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const sent = fieldsOf(rateBody, input);
    return {
      assetId: parseId("assetId", rawId),
      costModel: parseCostModel(sent.costModel),
      costRate: parseAmount("costRate", sent.costRate),
    };
  };
  return command(deps, context, "changeAssets", parse, async (uow, actor, { assetId, costModel, costRate }) => {
    const asset = await lockedAsset(deps, uow, assetId);
    const current = (await deps.assetCosts.ratesInForce(uow, [assetId])).get(assetId)!;
    if (current.costModel === costModel && current.costRate === costRate) return viewOfAsset(deps, uow, assetId);
    requireNotRetired(asset);
    await recordRate(deps, uow, actor, assetId, { costModel, costRate, request: null });
    return viewOfAsset(deps, uow, assetId);
  });
}

export async function setPurchaseCost(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => ({
    assetId: parseId("assetId", rawId),
    purchaseCost: parseAmount("purchaseCost", fieldsOf(purchaseCostBody, input).purchaseCost),
  });
  return command(deps, context, "changeAssets", parse, async (uow, actor, { assetId, purchaseCost }) => {
    const asset = await lockedAsset(deps, uow, assetId);
    const current = (await deps.assetCosts.purchaseCostsInForce(uow, [assetId])).get(assetId);
    if (current?.purchaseCost === purchaseCost) return viewOfAsset(deps, uow, assetId);
    requireNotRetired(asset);
    await recordPurchaseCost(deps, uow, actor, assetId, { purchaseCost, request: null });
    return viewOfAsset(deps, uow, assetId);
  });
}

export async function retireAsset(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("assetId", rawId);
  return command(deps, context, "changeAssets", parse, async (uow, actor, assetId) => {
    const asset = await lockedAsset(deps, uow, assetId);
    if (asset.status === "retired") return viewOfAsset(deps, uow, assetId);
    if ((await deps.assignments.openOf(uow, [assetId])).has(assetId)) throw new RefusedError("ASSIGNMENT_OPEN");
    const record = (await deps.maintenance.openOf(uow, [assetId])).get(assetId);
    if (record !== undefined) {
      const { maintenanceId } = record;
      await deps.maintenance.complete(uow, maintenanceId, actor.userId, null);
      await audit(uow, {
        type: "assetMaintenanceCompleted",
        source: "asset",
        id: assetId,
        newValue: { maintenanceId },
      });
      await publishAsset(uow, "assetMaintenanceCompleted", assetId, { assetId, maintenanceId });
    }
    await deps.assets.retire(uow, assetId, actor.userId);
    const change = { previousValue: { status: asset.status }, newValue: { status: "retired" } };
    await audit(uow, { type: "assetRetired", source: "asset", id: assetId, ...change });
    await audit(uow, { type: "assetStatusChanged", source: "asset", id: assetId, ...change });
    await publishAsset(uow, "assetRetired", assetId, { assetId });
    return viewOfAsset(deps, uow, assetId);
  });
}
