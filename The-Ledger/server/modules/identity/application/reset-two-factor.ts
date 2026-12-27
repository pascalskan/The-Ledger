import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { OperatorOnlyError, UserDeactivatedError } from "../domain/errors";
import type { SignInFacts } from "../domain/records";
import { recordTwoFactorChange } from "./codes";
import { activeCeo, ceoOf } from "./ceo";
import type { AuditMetadata } from "./addresses";
import { sha256, userIdOf, type ApiRequest, type CoreDependencies, type IdentityDependencies } from "./context";
import { fieldsOf, proofFields } from "./inputs";
import { confirmProof, proveAgain } from "./password-again";

// UC2-34, a CEO's reset of another person's two-factor sign-in, with §4.12.

/** The answers that need no password. */
function resettable(facts: SignInFacts | null): SignInFacts {
  if (facts === null) throw new NotFoundError();
  if (facts.role === "ceo") throw new OperatorOnlyError();
  if (facts.status === "deactivated") throw new UserDeactivatedError();
  return facts;
}

/**
 * What a reset clears and ends, under the locks of §5.4, in their order (UC2-34 and the
 * operator's UC2-35). False when there was nothing to clear or end.
 */
export async function clearTwoFactor(
  deps: CoreDependencies,
  uow: UnitOfWork,
  userId: string,
  worker: boolean,
  metadata: AuditMetadata = {},
): Promise<boolean> {
  const recipient = await deps.users.readRecipient(uow, userId);
  if (recipient === null) throw new NotFoundError();
  const authenticator = await deps.twoFactor.lockAuthenticator(uow, userId);
  const now = await deps.users.readNow(uow);
  const enrolment =
    authenticator !== null &&
    (authenticator.secret !== null || authenticator.pending !== null || authenticator.failures.length > 0);
  // A worker's sessions and challenges end every time; the others' only with something to clear.
  const ending = worker || enrolment;
  const sessions = ending ? await deps.sessions.revokeUserSessions(uow, userId, "two_factor_changed", now) : 0;
  // Every time (UC2-34): a set-up token left from before a secret was stored would still enrol an app.
  await deps.links.supersedeLinks(uow, userId, "two_factor", now);
  const challenges = ending ? await deps.twoFactor.endUserChallenges(uow, userId, now) : 0;
  if (ending) await deps.twoFactor.revokeRecoveryCodes(uow, userId, now);
  await deps.attempts.clearCounters(uow.tx, sha256(recipient.email), ["two_factor"], now);
  const record = await deps.credentials.lockCredential(uow, userId);
  const emailed =
    record !== null &&
    (record.sends.length > 0 || record.failures.length > 0 || record.refunds.length > 0 || record.lastSendAt !== null);
  if (record !== null) await deps.credentials.clearEmailRecords(uow, userId);

  if (!enrolment && !(worker && (emailed || sessions > 0 || challenges > 0))) return false;
  if (authenticator !== null) await deps.twoFactor.clearAuthenticator(uow, userId, now);
  await uow.audit.append({
    entryType: AUDIT_TYPES.twoFactorReset,
    sourceObjectType: "User",
    sourceObjectId: userId,
    metadata: { ...metadata, revokedSessions: sessions },
  });
  await recordTwoFactorChange(uow, userId, "reset");
  if (sessions > 0) {
    await uow.events.record({
      eventType: EVENT_TYPES.sessionRevoked,
      sourceObjectType: "User",
      sourceObjectId: userId,
      payload: { userId, sessionId: null, reason: "two_factor_changed", count: sessions },
    });
  }
  return true;
}

export async function resetUserTwoFactor(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  rawUserId: unknown,
  body: unknown,
): Promise<void> {
  const actor = ceoOf(context);
  const userId = userIdOf(rawUserId);
  const input = fieldsOf(proofFields, body);
  const facts = await deps.run(context, async (uow) => {
    const own = activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    resettable(await deps.users.readSignInFacts(uow, userId));
    return own;
  });
  const proof = await proveAgain(deps, req, context, { userId: actor.userId, facts }, input, {
    held: true,
    recovery: false,
  });
  await deps.run(context, async (uow) => {
    await deps.users.lockUsers(uow, [actor.userId, userId]);
    const own = activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    const target = resettable(await deps.users.readSignInFacts(uow, userId));
    await confirmProof(deps, uow, proof, own, { held: true });
    await clearTwoFactor(deps, uow, userId, target.role === "worker");
  });
}
