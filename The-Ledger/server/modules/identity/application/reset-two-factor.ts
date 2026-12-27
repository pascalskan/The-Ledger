import { ForbiddenError, NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { OperatorOnlyError, UserDeactivatedError } from "../domain/errors";
import type { SignInFacts } from "../domain/records";
import { recordTwoFactorChange } from "./codes";
import { actorOf, sha256, type ApiRequest, type IdentityDependencies } from "./context";
import { fieldsOf, proofFields } from "./inputs";
import { confirmProof, proveAgain } from "./password-again";

// UC2-34, a CEO's reset of another person's two-factor sign-in, with §4.12.

function activeCeo(facts: SignInFacts | null): SignInFacts {
  if (facts === null || facts.status !== "active" || facts.role !== "ceo") throw new ForbiddenError();
  return facts;
}

/** The answers that need no password. */
function resettable(facts: SignInFacts | null): SignInFacts {
  if (facts === null) throw new NotFoundError();
  if (facts.role === "ceo") throw new OperatorOnlyError();
  if (facts.status === "deactivated") throw new UserDeactivatedError();
  return facts;
}

/** What is cleared and ended, under the locks of §5.4, in their order. */
async function clear(deps: IdentityDependencies, uow: UnitOfWork, userId: string, worker: boolean): Promise<void> {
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
  if (ending) await deps.links.supersedeLinks(uow, userId, "two_factor", now);
  const challenges = ending ? await deps.twoFactor.endUserChallenges(uow, userId, now) : 0;
  if (ending) await deps.twoFactor.revokeRecoveryCodes(uow, userId, now);
  await deps.attempts.clearCounters(uow.tx, sha256(recipient.email), ["two_factor"], now);
  const record = await deps.credentials.lockCredential(uow, userId);
  const emailed =
    record !== null &&
    (record.sends.length > 0 || record.failures.length > 0 || record.refunds.length > 0 || record.lastSendAt !== null);
  if (record !== null) await deps.credentials.clearEmailRecords(uow, userId);

  if (!enrolment && !(worker && (emailed || sessions > 0 || challenges > 0))) return;
  if (authenticator !== null) await deps.twoFactor.clearAuthenticator(uow, userId, now);
  await uow.audit.append({
    entryType: AUDIT_TYPES.twoFactorReset,
    sourceObjectType: "User",
    sourceObjectId: userId,
    metadata: { revokedSessions: sessions },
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
}

export async function resetUserTwoFactor(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  userId: string,
  body: unknown,
): Promise<void> {
  const actor = actorOf(context);
  if (actor.role !== "ceo") throw new ForbiddenError();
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
    await clear(deps, uow, userId, target.role === "worker");
  });
}
