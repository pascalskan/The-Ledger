import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { EventEnvelope, UnitOfWork } from "../../../platform";
import { linkExpiry, SecretToken } from "../../identity";
import { LINK_PURPOSES, linkToSend, type LinkPurpose } from "../domain/account";
import type { WorkerDependencies } from "./context";
import { sha256 } from "./links";

// §4.6, as Identity's delivery: the worker sends a link and only then writes its token, so that no
// row is locked while the e-mail service is slow. A send that fails leaves the event to be retried.
// The worker cannot see the client: a link for an inactive one does nothing when it is used.

const payload = z.object({ accountId: z.string().uuid(), purpose: z.enum(LINK_PURPOSES) });

export async function sendPortalLink(deps: WorkerDependencies, event: EventEnvelope, uow: UnitOfWork): Promise<void> {
  const { accountId, purpose: requested } = payload.parse(event.payload);
  if (!deps.email.isConfigured()) {
    deps.logger.info({ companyId: event.companyId, accountId, purpose: requested }, "password_link_not_sent");
    return;
  }

  const recipient = async (): Promise<{ email: string; kind: LinkPurpose; changed: number } | null> => {
    const account = await deps.accounts.find(uow, accountId);
    if (account === null) return null;
    const kind = linkToSend(requested, account.status);
    return kind === null ? null : { email: account.email, kind, changed: account.updatedAt.getTime() };
  };

  const before = await recipient();
  if (before === null) return;
  const token = SecretToken.fromRandom(event.companyId, randomBytes(32));
  await deps.email.send({
    kind: before.kind === "invitation" ? "portal_invitation" : "portal_reset",
    to: before.email,
    token: token.reveal(),
  });

  // Held from here to the commit, and taken by every command that ends access: none of them falls
  // between the read below and the link it allows. It is never held during a send.
  await deps.links.hold(uow, accountId);
  // New statements: what changed during the send makes the link just sent a dead one. No link is due
  // any more for another address or kind. Else the account was written meanwhile, perhaps only its
  // name: the event is retried, which mails a fresh link.
  const after = await recipient();
  if (after === null || after.kind !== before.kind || after.email !== before.email) return;
  if (after.changed !== before.changed) throw new Error("The portal account was written while its link was being sent");
  await deps.links.supersedeAll(uow, accountId, await deps.accounts.readNow(uow));
  await deps.links.insert(uow, {
    accountId,
    purpose: after.kind,
    tokenHash: sha256(token.randomBytes()),
    addressHash: sha256(after.email),
    lifetimeMs: linkExpiry(after.kind, new Date(0)).getTime(),
  });
}
