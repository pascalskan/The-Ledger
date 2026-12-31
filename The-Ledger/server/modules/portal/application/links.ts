import { createHash } from "node:crypto";
import type { UnitOfWork } from "../../../platform";
import { countLinkRequest } from "../../identity";
import type { LinkPurpose } from "../domain/account";
import { EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import type { Dependencies } from "./context";

// Links a CEO asks for (§4.2): counted per address in the portal's own counters, recorded as an
// event and sent by the worker.

export const sha256 = (value: Uint8Array | string): Buffer => createHash("sha256").update(value).digest();

/** One in five minutes and five a day, per address, as Identity's. Over it the unit is refused. */
export async function countInvitation(deps: Dependencies, uow: UnitOfWork, email: string): Promise<void> {
  const retryAfterSeconds = await tryCountInvitation(deps, uow, email);
  if (retryAfterSeconds !== null) throw new RefusedError("TOO_MANY_ATTEMPTS", { retryAfterSeconds });
}

/** The same count, answering the seconds to wait instead of refusing: the unit may still commit. */
export async function tryCountInvitation(deps: Dependencies, uow: UnitOfWork, email: string): Promise<number | null> {
  const hash = sha256(email);
  const current = await deps.counters.lock(uow.tx, hash, "invitation");
  const now = await deps.accounts.readNow(uow);
  const decision = countLinkRequest(current, now);
  if (!decision.allowed) return Math.max(1, Math.ceil((decision.retryAt.getTime() - now.getTime()) / 1000));
  await deps.counters.save(uow.tx, hash, "invitation", decision.counter);
  return null;
}

export async function requestLink(uow: UnitOfWork, accountId: string, purpose: LinkPurpose): Promise<void> {
  await uow.events.record({
    eventType: EVENT_CATALOGUE.passwordLinkRequested.type,
    sourceObjectType: "PortalAccount",
    sourceObjectId: accountId,
    payload: { accountId, purpose },
  });
}
