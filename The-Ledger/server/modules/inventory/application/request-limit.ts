import type { UnitOfWork } from "../../../platform";
import { RefusedError } from "../domain/errors";
import { overLimit, REQUEST_LIMITS, WEEK_MS } from "../domain/limit";
import type { InventoryDependencies } from "./context";

// The rolling-window limit on new requests (§4.17): one account, both request tables together.

/** A new request only, after every other check: the acting user's row lock keeps two in turn. */
export async function requireWithinLimit(deps: InventoryDependencies, uow: UnitOfWork, userId: string): Promise<void> {
  const now = await deps.writeOffRequests.readClock(uow);
  const lifted = await deps.operations.getLimitLiftedAt(uow, userId);
  const since = new Date(now.getTime() - WEEK_MS);
  const times = [
    ...(await deps.writeOffRequests.requestTimes(uow, userId, since, lifted)),
    ...(await deps.assetRequests.requestTimes(uow, userId, since, lifted)),
  ];
  const over = overLimit(times, now, REQUEST_LIMITS);
  if (over === null) return;
  deps.logLimit(userId, over.exceeded);
  throw new RefusedError("REQUEST_LIMIT", { retryAfterSeconds: over.retryAfterSeconds });
}
