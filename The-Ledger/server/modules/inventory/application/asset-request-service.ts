import { randomUUID } from "node:crypto";
import { buildPage, NotFoundError, type ExecutionContext, type JsonValue, type UnitOfWork } from "../../../platform";
import { mayWithdraw, requestsSeenBy, seesRequestFigures } from "../domain/access-policy";
import { parseCostModel } from "../domain/asset";
import { ASSET_REQUEST_KINDS, requireSameAssetAsk, type AssetAsked } from "../domain/asset-request";
import type { AssetRecord, AssetRequestRecord, Approved } from "../domain/asset-repositories";
import { parseAmount } from "../domain/decimal";
import { RefusedError, type RefusalSentence } from "../domain/errors";
import { parseId } from "../domain/ids";
import { decisionNote, isQueue, parseRequestStatus, planDecision, type Decision } from "../domain/request";
import { parseCode } from "../domain/text-rule";
import {
  assetFieldsOf,
  lockedAsset,
  recordAsset,
  recordPurchaseCost,
  recordRate,
  requireNotRetired,
  requirePlace,
} from "./asset-service";
import { assetRequestViews, assetViews } from "./asset-views";
import { command, query, type Actor, type InventoryDependencies } from "./context";
import {
  askKind,
  askNewAssetBody,
  askPurchaseCostBody,
  askRateBody,
  fieldsOf,
  noteBody,
  pageOf,
  requestQuery,
  requestCursor,
} from "./inputs";
import { audit } from "./records";
import { requireWithinLimit } from "./request-limit";

// UC4a-24 to 26 and Q4a-14: what a manager asks the CEO for about equipment (D-43, §4.17). Asking
// makes nothing; approval runs the CEO's own command code.

const NOT_ASKED = {
  assetId: null,
  name: null,
  type: null,
  description: null,
  serialNumber: null,
  purchaseDate: null,
  locationId: null,
  costModel: null,
  costRate: null,
  purchaseCost: null,
  againstRateId: null,
  againstPurchaseCostId: null,
} as const;

async function viewOf(deps: InventoryDependencies, uow: UnitOfWork, requestId: string) {
  const request = (await deps.assetRequests.find(uow, requestId, null))!;
  return (await assetRequestViews(deps, uow, [request]))[0]!;
}

/** What was asked, without the free text and the fields the kind has not. */
function askedValues(asked: AssetAsked): Record<string, JsonValue> {
  const values: Record<string, JsonValue> = {};
  for (const field of ["assetId", "name", "type", "serialNumber", "purchaseDate", "locationId", "costModel", "costRate", "purchaseCost"] as const) {
    const value = asked[field];
    if (value !== null) values[field] = value;
  }
  return values;
}

function parseAsk(input: unknown, requestedBy: string): AssetAsked & { requestId: string } {
  const kind = parseCode("kind", fieldsOf(askKind, input).kind, ASSET_REQUEST_KINDS);
  if (kind === "new_asset") {
    const sent = fieldsOf(askNewAssetBody, input);
    const requestId = parseId("requestId", sent.requestId);
    return {
      ...NOT_ASKED,
      requestId,
      requestedBy,
      kind,
      ...assetFieldsOf(sent),
      costModel: parseCostModel(sent.costModel),
      costRate: parseAmount("costRate", sent.costRate),
      purchaseCost:
        sent.purchaseCost === undefined || sent.purchaseCost === null
          ? null
          : parseAmount("purchaseCost", sent.purchaseCost),
    };
  }
  if (kind === "rate") {
    const sent = fieldsOf(askRateBody, input);
    return {
      ...NOT_ASKED,
      requestId: parseId("requestId", sent.requestId),
      requestedBy,
      kind,
      assetId: parseId("assetId", sent.assetId),
      costModel: parseCostModel(sent.costModel),
      costRate: parseAmount("costRate", sent.costRate),
      againstRateId: parseId("againstRateId", sent.againstRateId),
    };
  }
  const sent = fieldsOf(askPurchaseCostBody, input);
  // Required, and `null` for an asset that has none: a key left out is not the same as that.
  if (sent.againstPurchaseCostId === undefined) parseId("againstPurchaseCostId", undefined);
  return {
    ...NOT_ASKED,
    requestId: parseId("requestId", sent.requestId),
    requestedBy,
    kind,
    assetId: parseId("assetId", sent.assetId),
    purchaseCost: parseAmount("purchaseCost", sent.purchaseCost),
    againstPurchaseCostId:
      sent.againstPurchaseCostId === null ? null : parseId("againstPurchaseCostId", sent.againstPurchaseCostId),
  };
}

// What a change of an asset's money needs, when asked and again when approved (§4.17). Each answers
// with the row in force.

async function requireRateStill(deps: InventoryDependencies, uow: UnitOfWork, asset: AssetRecord, asked: AssetAsked, outdated?: RefusalSentence) {
  requireNotRetired(asset);
  const current = (await deps.assetCosts.ratesInForce(uow, [asset.assetId])).get(asset.assetId)!;
  if (current.rateId !== asked.againstRateId) throw new RefusedError("RATE_CHANGED", undefined, outdated);
  return current;
}

async function requirePurchaseCostStill(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  asset: AssetRecord,
  asked: AssetAsked,
  outdated?: RefusalSentence,
) {
  requireNotRetired(asset);
  const current = (await deps.assetCosts.purchaseCostsInForce(uow, [asset.assetId])).get(asset.assetId);
  if ((current?.purchaseCostId ?? null) !== asked.againstPurchaseCostId) throw new RefusedError("RATE_CHANGED", undefined, outdated);
  return current;
}

export async function askForAsset(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  // The requester is put in once the actor is known.
  const parse = () => parseAsk(input, "");
  return command(deps, context, "askForAsset", parse, async (uow, actor, sent) => {
    const asked = { ...sent, requestedBy: actor.userId };
    const { requestId, kind } = asked;
    const again = async () => {
      // Company-wide: another requester's id is in use, not unknown.
      const found = await deps.assetRequests.find(uow, requestId, null);
      if (found === null) return null;
      requireSameAssetAsk(found, asked);
      return { request: await viewOf(deps, uow, requestId), created: false };
    };
    const before = await again();
    if (before !== null) return before;

    if (kind === "new_asset") {
      await requirePlace(deps, uow, asked.locationId);
    } else {
      const assetId = asked.assetId!;
      const asset = await lockedAsset(deps, uow, assetId, "share");
      if (kind === "rate") {
        const current = await requireRateStill(deps, uow, asset, asked);
        if (current.costModel === asked.costModel && current.costRate === asked.costRate) {
          throw new RefusedError("REQUEST_NOT_NEEDED");
        }
      } else {
        const current = await requirePurchaseCostStill(deps, uow, asset, asked);
        if (current?.purchaseCost === asked.purchaseCost) throw new RefusedError("REQUEST_NOT_NEEDED");
      }
      if (await deps.assetRequests.hasPending(uow, actor.userId, assetId, kind)) {
        throw new RefusedError("REQUEST_PENDING");
      }
    }
    await requireWithinLimit(deps, uow, actor.userId);
    const newAssetId = kind === "new_asset" ? randomUUID() : null;
    if (!(await deps.assetRequests.insert(uow, { ...asked, newAssetId }))) {
      const raced = await again();
      if (raced !== null) return raced;
      throw new RefusedError("REQUEST_PENDING");
    }
    await audit(uow, {
      type: "assetRequested",
      source: "asset_request",
      id: requestId,
      newValue: { kind, status: "pending", ...askedValues(asked) },
      metadata: { changed: asked.description === null ? [] : ["description"] },
    });
    return { request: await viewOf(deps, uow, requestId), created: true };
  });
}

/** What the CEO's own command would write, from the request (§4.17). */
async function carryOut(
  deps: InventoryDependencies,
  uow: UnitOfWork,
  actor: Actor,
  request: AssetRequestRecord,
  asset: AssetRecord | null,
): Promise<Approved> {
  const from = { requestId: request.requestId, requestedBy: request.requestedBy };
  if (request.kind === "new_asset") {
    await requirePlace(deps, uow, request.locationId);
    const assetId = request.newAssetId!;
    const written = await recordAsset(deps, uow, actor, {
      assetId,
      name: request.name!,
      type: request.type!,
      description: request.description,
      serialNumber: request.serialNumber,
      purchaseDate: request.purchaseDate,
      locationId: request.locationId,
      costModel: request.costModel!,
      costRate: request.costRate!,
      purchaseCost: request.purchaseCost,
      request: from,
    });
    if (written === null) throw new RefusedError("ID_IN_USE");
    return { assetId, ...written };
  }
  const { assetId } = asset!;
  if (request.kind === "rate") {
    const current = await requireRateStill(deps, uow, asset!, request, "declineOutdated");
    const rate = { costModel: request.costModel!, costRate: request.costRate!, request: from };
    return { assetId, rateId: await recordRate(deps, uow, actor, assetId, current, rate), purchaseCostId: null };
  }
  const current = await requirePurchaseCostStill(deps, uow, asset!, request, "declineOutdated");
  const cost = { purchaseCost: request.purchaseCost!, request: from };
  return { assetId, rateId: null, purchaseCostId: await recordPurchaseCost(deps, uow, actor, assetId, current, cost) };
}

export async function approveAssetRequest(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  const parse = () => {
    const requestId = parseId("requestId", rawId);
    const sent = fieldsOf(noteBody, input ?? {});
    return { requestId, note: sent.note === undefined || sent.note === null ? null : decisionNote(sent.note) };
  };
  return command(deps, context, "decideRequests", parse, async (uow, actor, { requestId, note }) => {
    // Kind and asset are read without a lock first: neither changes while it waits (§4.13).
    const peeked = await deps.assetRequests.find(uow, requestId, null);
    if (peeked === null) throw new NotFoundError();
    if (!planDecision(actor.userId, "approved", peeked).changed) return viewOf(deps, uow, requestId);
    const asset = peeked.kind === "new_asset" ? null : await lockedAsset(deps, uow, peeked.assetId!);
    await deps.assetRequests.lock(uow, requestId);
    const request = (await deps.assetRequests.find(uow, requestId, null))!;
    if (!planDecision(actor.userId, "approved", request).changed) return viewOf(deps, uow, requestId);

    const approved = await carryOut(deps, uow, actor, request, asset);
    await deps.assetRequests.decide(uow, requestId, { status: "approved", decidedBy: actor.userId, note, approved });
    await audit(uow, {
      type: "assetRequestApproved",
      source: "asset_request",
      id: requestId,
      previousValue: { status: "pending" },
      newValue: {
        status: "approved",
        kind: request.kind,
        assetId: approved.assetId,
        costModel: request.costModel,
        costRate: request.costRate,
        purchaseCost: request.purchaseCost,
      },
      metadata: { requestedBy: request.requestedBy },
    });
    return viewOf(deps, uow, requestId);
  });
}

function closeRequest(
  deps: InventoryDependencies,
  context: ExecutionContext,
  decision: Exclude<Decision, "approved">,
  rawId: unknown,
  note: () => string | null,
) {
  const act = decision === "declined" ? "decideRequests" : "withdrawRequests";
  const parse = () => ({ requestId: parseId("requestId", rawId), written: note() });
  return command(deps, context, act, parse, async (uow, actor, { requestId, written }) => {
    await deps.assetRequests.lock(uow, requestId);
    const request = await deps.assetRequests.find(uow, requestId, null);
    // Whose it is comes first: another manager's is not theirs to know of.
    if (request === null || (decision === "withdrawn" && !mayWithdraw(actor, request))) throw new NotFoundError();
    if (!planDecision(actor.userId, decision, request).changed) return viewOf(deps, uow, requestId);
    await deps.assetRequests.decide(uow, requestId, {
      status: decision,
      decidedBy: actor.userId,
      note: written,
      approved: null,
    });
    await audit(uow, {
      type: decision === "declined" ? "assetRequestDeclined" : "assetRequestWithdrawn",
      source: "asset_request",
      id: requestId,
      previousValue: { status: "pending" },
      newValue: {
        status: decision,
        kind: request.kind,
        assetId: request.assetId,
        costModel: request.costModel,
        costRate: request.costRate,
        purchaseCost: request.purchaseCost,
      },
    });
    return viewOf(deps, uow, requestId);
  });
}

export async function declineAssetRequest(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  // A decline needs a reason.
  return closeRequest(deps, context, "declined", rawId, () => decisionNote(fieldsOf(noteBody, input).note)!);
}

export async function withdrawAssetRequest(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  return closeRequest(deps, context, "withdrawn", rawId, () => null);
}

export async function getAssetRequest(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("requestId", rawId);
  return query(deps, context, "seeRequests", parse, async (uow, actor, requestId) => {
    const request = await deps.assetRequests.find(uow, requestId, requestsSeenBy(actor));
    if (request === null) throw new NotFoundError();
    const [view] = await assetRequestViews(deps, uow, [request]);
    if (request.status !== "pending" || !seesRequestFigures(actor)) return view!;
    if (request.kind === "new_asset") return { ...view!, current: null };
    // What is in force now, for the decider (§4.17).
    const [asset] = await deps.assets.readByIds(uow, [request.assetId!]);
    const [now] = await assetViews(deps, uow, [asset!]);
    return { ...view!, current: { assetStatus: now!.status, rate: now!.rate, purchaseCost: now!.purchaseCost } };
  });
}

export async function listAssetRequests(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const { status } = fieldsOf(requestQuery, raw);
    const wanted = status === undefined ? undefined : parseRequestStatus(status);
    return { status: wanted, ...pageOf(raw, requestCursor(isQueue(wanted))) };
  };
  return query(deps, context, "seeRequests", parse, async (uow, actor, { status, limit, after }) => {
    const filter = { status, requestedBy: requestsSeenBy(actor) };
    const rows = await deps.assetRequests.list(uow, filter, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.requestId, queue: isQueue(status) }));
    return { ...page, data: await assetRequestViews(deps, uow, page.data) };
  });
}
