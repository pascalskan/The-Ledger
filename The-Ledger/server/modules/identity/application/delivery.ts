import { z } from "zod";
import type { EventEnvelope, UnitOfWork } from "../../../platform";
import { LINK_PURPOSES, linkToSend, type LinkPurpose } from "../domain/password-link";
import { isUuid } from "../domain/user";
import { newToken, sha256, type WorkerDependencies } from "./context";

// UC2-19: the worker sends a link and only then writes its token (§5.6), so that no row is locked
// while the e-mail service is slow. A send that fails leaves the event to be retried.

const payload = z.object({ userId: z.string().refine(isUuid), purpose: z.enum(LINK_PURPOSES) });

export async function sendPasswordLink(deps: WorkerDependencies, event: EventEnvelope, uow: UnitOfWork): Promise<void> {
  const { userId, purpose: requested } = payload.parse(event.payload);
  if (!deps.email.isConfigured()) {
    deps.logger.info({ companyId: event.companyId, userId, purpose: requested }, "password_link_not_sent");
    return;
  }

  const recipient = async (): Promise<{ email: string; kind: LinkPurpose } | null> => {
    const user = await deps.users.readRecipient(uow, userId);
    if (user === null) return null;
    const kind = linkToSend(requested, user.status, user.role);
    return kind === null ? null : { email: user.email, kind };
  };

  const before = await recipient();
  if (before === null) return;
  const { token, hash } = newToken(event.companyId);
  await deps.email.send({ kind: before.kind, to: before.email, token: token.reveal() });

  // New statements: what changed during the send makes the link just sent a dead one.
  const after = await recipient();
  if (after === null || after.kind !== before.kind || after.email !== before.email) return;
  if (after.kind !== "two_factor") {
    await deps.links.supersedeLinks(uow, userId, "password", await deps.users.readNow(uow));
  }
  await deps.links.insertLinkToken(uow, {
    userId,
    purpose: after.kind,
    tokenHash: hash,
    addressHash: sha256(after.email),
  });
}
