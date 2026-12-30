import { randomUUID } from "node:crypto";
import { buildPage, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { requestsSeenBy, seesRequestFigures } from "../domain/access-policy";
import { isAtLeast, negate, parseQuantity, totalCost } from "../domain/decimal";
import { RefusedError } from "../domain/errors";
import { parseId } from "../domain/ids";
import { overLimit, REQUEST_LIMITS, WEEK_MS } from "../domain/limit";
import { requireEnough, writeOffReason } from "../domain/movement";
import type { WriteOffRequestRecord } from "../domain/repositories";
import {
  decisionNote,
  parseRequestStatus,
  planDecision,
  requireSameAsk,
  type Decision,
  type WriteOffAsked,
} from "../domain/request";
import { command, query, type Actor, type InventoryDependencies } from "./context";
import { askBody, fieldsOf, noteBody, pageOf, requestQuery, timeCursor } from "./inputs";
import { lockGoods, recordWriteOff, requireOpen } from "./movement-service";
import { personRefs } from "./people";
import { audit } from "./records";
import { requestViews } from "./views";

// UC4a-27 to 29 and Q4a-15: a write-off a manager asks the CEO for (§4.17).

/** How many of the others a decider is shown, and how far back the write-offs go. */
const SHOWN = 20;
const LOOK_BACK_MS = 30 * 86_400_000;

async function viewOf(deps: InventoryDependencies, uow: UnitOfWork, requestId: string) {
  const request = (await deps.writeOffRequests.find(uow, requestId, null))!;
  return (await requestViews(deps, uow, [request]))[0]!;
}

/** A new request only, after every other check: the acting user's row lock keeps two in turn. */
async function requireWithinLimit(deps: InventoryDependencies, uow: UnitOfWork, actor: Actor): Promise<void> {
  const now = await deps.writeOffRequests.readClock(uow);
  const lifted = await deps.operations.getLimitLiftedAt(uow, actor.userId);
  const times = await deps.writeOffRequests.requestTimes(
    uow,
    actor.userId,
    new Date(now.getTime() - WEEK_MS),
    lifted,
  );
  const over = overLimit(times, now, REQUEST_LIMITS);
  if (over === null) return;
  deps.logLimit(actor.userId, over.exceeded);
  throw new RefusedError("REQUEST_LIMIT", { retryAfterSeconds: over.retryAfterSeconds });
}

export async function askForWriteOff(deps: InventoryDependencies, context: ExecutionContext, input: unknown) {
  const parse = () => {
    const sent = fieldsOf(askBody, input);
    return {
      requestId: parseId("requestId", sent.requestId),
      itemId: parseId("itemId", sent.itemId),
      locationId: parseId("locationId", sent.locationId),
      quantity: parseQuantity("quantity", sent.quantity),
      reason: writeOffReason(sent.reason)!,
    };
  };
  return command(deps, context, "askForWriteOff", parse, async (uow, actor, sent) => {
    const asked: WriteOffAsked & { requestId: string } = { ...sent, requestedBy: actor.userId };
    const { requestId, itemId, locationId, quantity, reason } = asked;
    const again = async () => {
      // Company-wide: another requester's id is in use, not unknown.
      const found = await deps.writeOffRequests.find(uow, requestId, null);
      if (found === null) return null;
      requireSameAsk(found, asked);
      return { request: await viewOf(deps, uow, requestId), created: false };
    };
    const before = await again();
    if (before !== null) return before;

    const { places } = await lockGoods(deps, uow, itemId, [locationId], "share");
    requireOpen(actor, places);
    if (await deps.writeOffRequests.hasPending(uow, actor.userId, itemId, locationId)) {
      throw new RefusedError("REQUEST_PENDING");
    }
    requireEnough((await deps.levels.read(uow, itemId, locationId)) ?? "0.000", quantity);
    await requireWithinLimit(deps, uow, actor);
    if (!(await deps.writeOffRequests.insert(uow, asked))) {
      const raced = await again();
      if (raced !== null) return raced;
      throw new RefusedError("REQUEST_PENDING");
    }
    await audit(uow, {
      type: "stockWriteOffRequested",
      source: "write_off_request",
      id: requestId,
      newValue: { stockItemId: itemId, locationId, quantity, reason, status: "pending" },
    });
    return { request: await viewOf(deps, uow, requestId), created: true };
  });
}

export async function approveWriteOffRequest(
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
    // Item and place are read without a lock first: neither ever changes (§4.13).
    const peeked = await deps.writeOffRequests.find(uow, requestId, null);
    if (peeked === null) throw new NotFoundError();
    // The same decision again, before any other check (§4.17). Another on a decided one is refused.
    if (!planDecision(actor.userId, "approved", peeked).changed) return viewOf(deps, uow, requestId);

    const goods = await lockGoods(deps, uow, peeked.itemId, [peeked.locationId], "share");
    const level = (await deps.levels.lock(uow, peeked.itemId, peeked.locationId)) ?? "0.000";
    await deps.writeOffRequests.lock(uow, requestId);
    const request = (await deps.writeOffRequests.find(uow, requestId, null))!;
    if (!planDecision(actor.userId, "approved", request).changed) return viewOf(deps, uow, requestId);
    requireEnough(level, request.quantity);
    await deps.writeOffRequests.decide(uow, requestId, { status: "approved", decidedBy: actor.userId, note });
    const written = await recordWriteOff(deps, uow, actor, goods, {
      movementId: randomUUID(),
      quantity: request.quantity,
      reason: request.reason,
      request: { requestId, requestedBy: request.requestedBy },
    });
    if (!written) throw new Error("A new movement id was taken");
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
    await deps.writeOffRequests.lock(uow, requestId);
    // Scope first: another manager's is not theirs to know of.
    const request = await deps.writeOffRequests.find(uow, requestId, requestsSeenBy(actor));
    if (request === null) throw new NotFoundError();
    if (!planDecision(actor.userId, decision, request).changed) return viewOf(deps, uow, requestId);
    await deps.writeOffRequests.decide(uow, requestId, { status: decision, decidedBy: actor.userId, note: written });
    await audit(uow, {
      type: decision === "declined" ? "stockWriteOffDeclined" : "stockWriteOffWithdrawn",
      source: "write_off_request",
      id: requestId,
      previousValue: { status: "pending" },
      newValue: {
        status: decision,
        stockItemId: request.itemId,
        locationId: request.locationId,
        quantity: request.quantity,
      },
    });
    return viewOf(deps, uow, requestId);
  });
}

export async function declineWriteOffRequest(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
  input: unknown,
) {
  // A decline needs a reason.
  return closeRequest(deps, context, "declined", rawId, () => decisionNote(fieldsOf(noteBody, input).note)!);
}

export async function withdrawWriteOffRequest(
  deps: InventoryDependencies,
  context: ExecutionContext,
  rawId: unknown,
) {
  return closeRequest(deps, context, "withdrawn", rawId, () => null);
}

/** What is in force now, for the decider of a waiting request (§4.17). */
async function figures(deps: InventoryDependencies, uow: UnitOfWork, request: WriteOffRequestRecord) {
  const { itemId, locationId, quantity, requestId } = request;
  const level = (await deps.levels.read(uow, itemId, locationId)) ?? "0.000";
  const cost = (await deps.costs.costsInForce(uow, [itemId])).get(itemId)!;
  const others = await deps.writeOffRequests.otherPending(uow, itemId, locationId, requestId, SHOWN);
  const writeOffs = await deps.movements.recentWriteOffs(
    uow,
    itemId,
    locationId,
    new Date(request.requestedAt.getTime() - LOOK_BACK_MS),
    SHOWN,
  );
  const person = await personRefs(deps.users, uow, [
    ...others.map((other) => other.requestedBy),
    ...writeOffs.flatMap((movement) => [movement.requestedBy, movement.recordedBy]),
  ]);
  return {
    level,
    unitCost: cost.unitCost,
    value: totalCost(quantity, cost.unitCost),
    currency: cost.currency,
    otherWaiting: others.map((other) => ({
      requestId: other.requestId,
      quantity: other.quantity,
      requestedBy: person(other.requestedBy),
      requestedAt: other.requestedAt,
    })),
    recentWriteOffs: writeOffs.map((movement) => ({
      movementId: movement.movementId,
      quantity: isAtLeast(movement.quantity, "0.000") ? movement.quantity : negate(movement.quantity),
      recordedAt: movement.recordedAt,
      requestedBy: person(movement.requestedBy),
      recordedBy: person(movement.recordedBy),
    })),
  };
}

export async function getWriteOffRequest(deps: InventoryDependencies, context: ExecutionContext, rawId: unknown) {
  const parse = () => parseId("requestId", rawId);
  return query(deps, context, "seeRequests", parse, async (uow, actor, requestId) => {
    const request = await deps.writeOffRequests.find(uow, requestId, requestsSeenBy(actor));
    if (request === null) throw new NotFoundError();
    const [view] = await requestViews(deps, uow, [request]);
    if (request.status !== "pending" || !seesRequestFigures(actor)) return view!;
    return { ...view!, current: await figures(deps, uow, request) };
  });
}

export async function listWriteOffRequests(
  deps: InventoryDependencies,
  context: ExecutionContext,
  raw: Record<string, unknown>,
) {
  const parse = () => {
    const { status } = fieldsOf(requestQuery, raw);
    return { status: status === undefined ? undefined : parseRequestStatus(status), ...pageOf(raw, timeCursor) };
  };
  return query(deps, context, "seeRequests", parse, async (uow, actor, { status, limit, after }) => {
    const filter = { status, requestedBy: requestsSeenBy(actor) };
    const rows = await deps.writeOffRequests.list(uow, filter, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ at: row.position, id: row.requestId }));
    return { ...page, data: await requestViews(deps, uow, page.data) };
  });
}
