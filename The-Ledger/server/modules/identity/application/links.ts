import { ServiceBusyError, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { EmailAddress } from "../domain/email-address";
import { RefusedError } from "../domain/errors";
import { countLinkRequest } from "../domain/link-limits";
import { Password } from "../domain/password";
import { isLinkLive } from "../domain/password-link";
import type { SignInFacts } from "../domain/records";
import { needsTwoFactorSetUp } from "../domain/second-factor";
import { SecretToken } from "../domain/secret-token";
import { Sensitive } from "../domain/sensitive";
import { recordSessionsRevoked } from "./account-access";
import { asVerifiedUser, newToken, sha256, type ApiRequest, type IdentityDependencies } from "./context";
import { dropBody, fieldsOf, resetRequestFields, setPasswordFields } from "./inputs";

// UC2-06 and UC2-07: asking for a reset, and setting a password with a link.

/**
 * UC2-06. It answers the same whatever it finds, and sends nothing itself: the worker does, so
 * that its timing says as little as possible.
 */
export async function requestPasswordReset(deps: IdentityDependencies, req: ApiRequest, body: unknown): Promise<void> {
  const email = new EmailAddress(fieldsOf(resetRequestFields, body).email);
  if (!deps.resetBucket.take(deps.clock())) {
    deps.limitedLog("reset_rate_exhausted");
    throw new ServiceBusyError();
  }
  const hash = sha256(email.value);
  // One unit with no company: the attempt row, and whose the address is.
  const found = await deps.auth.runWithoutCompany(async (tx) => {
    const current = await deps.attempts.lockLinkCounter(tx, hash, "reset");
    const decision = countLinkRequest(current, await deps.attempts.readNow(tx));
    if (!decision.allowed) return "limited" as const;
    await deps.attempts.saveLinkCounter(tx, hash, "reset", decision.counter);
    return deps.users.findAccountByEmail(tx, email);
  });
  if (found === "limited") {
    deps.limitedLog("link_limit_reached");
    return;
  }
  if (found === null) return;
  const { companyId, userId } = found;
  await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const user = await deps.users.readRecipient(uow, userId);
    if (user === null || user.status === "deactivated") return;
    if ((await deps.tenant(uow)).status !== "active") return;
    await uow.events.record({
      eventType: EVENT_TYPES.passwordLinkRequested,
      sourceObjectType: "User",
      sourceObjectId: userId,
      payload: { userId, purpose: "reset" },
    });
  });
}

export type PasswordSet =
  | { readonly next: null }
  /** The role uses the app and none is set up: the token goes to the caller and nowhere else. */
  | { readonly next: "two_factor_setup"; readonly setupToken: SecretToken };

const badLink = () => new RefusedError("INVALID_LINK");

/** A live link that sets a password, or null. */
async function findPasswordLink(deps: IdentityDependencies, uow: UnitOfWork, tokenHash: Buffer) {
  const link = await deps.links.findLinkToken(uow, tokenHash);
  if (link === null || link.purpose === "two_factor") return null;
  return isLinkLive(link, await deps.users.readNow(uow)) ? link : null;
}

/** The writes of UC2-07, under the user's lock, in the order of §5.4. */
async function writePassword(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  facts: SignInFacts | null,
  tokenHash: Buffer,
  passwordHash: Sensitive,
): Promise<PasswordSet> {
  // Read again: what was found before the lock may be old.
  const link = await findPasswordLink(deps, uow, tokenHash);
  if (link === null || facts === null || facts.status === "deactivated") throw badLink();
  // A delivery that read `invited` just before the password was set can leave a second invitation.
  if (link.purpose === "invitation" && facts.status !== "invited") throw badLink();
  const user = await deps.users.readRecipient(uow, userId);
  if (user === null || !sha256(user.email).equals(link.addressHash)) throw badLink();
  const { status } = await deps.tenant(uow);
  if (status === "suspended") throw new RefusedError("TENANT_SUSPENDED");
  if (status === "terminated") throw new RefusedError("TENANT_TERMINATED");

  const now = await deps.users.readNow(uow);
  await deps.users.activateUser(uow, userId, now);
  const revokedSessions = await deps.sessions.revokeUserSessions(uow, userId, "password_reset", now);
  // No row: a newer link superseded this one since the read, and everything above rolls back.
  if (!(await deps.links.markLinkUsed(uow, link.tokenId, now))) throw badLink();
  await deps.links.supersedeLinks(uow, userId, "two_factor", now);

  let answer: PasswordSet = { next: null };
  if (needsTwoFactorSetUp(facts.role, facts.confirmedAt !== null)) {
    const { token, hash } = newToken(uow.context.companyId);
    await deps.links.insertLinkToken(uow, { userId, purpose: "two_factor", tokenHash: hash, addressHash: link.addressHash });
    answer = { next: "two_factor_setup", setupToken: token };
  }
  // They are dead by `password_set_at`; ended too, so that nothing counts them as live.
  await deps.twoFactor.endUserChallenges(uow, userId, now);

  await deps.attempts.clearCounters(uow.tx, link.addressHash, ["sign_in"], now);
  await deps.credentials.savePassword(uow, userId, passwordHash, now);
  await deps.credentials.clearReentry(uow, userId, now);
  await deps.credentials.clearEmailRecords(uow, userId);

  await uow.audit.append(
    facts.status === "invited"
      ? {
          entryType: AUDIT_TYPES.passwordSet,
          sourceObjectType: "User",
          sourceObjectId: userId,
          previousValue: { status: "invited" },
          newValue: { status: "active" },
        }
      : {
          entryType: AUDIT_TYPES.passwordResetCompleted,
          sourceObjectType: "User",
          sourceObjectId: userId,
          metadata: { revokedSessions },
        },
  );
  await recordSessionsRevoked(uow, userId, "password_reset", revokedSessions);
  return answer;
}

/** UC2-07. It does not sign the person in and changes nothing about an authenticator. */
export async function setPasswordByLink(
  deps: IdentityDependencies,
  req: ApiRequest,
  body: unknown,
): Promise<PasswordSet> {
  const input = fieldsOf(setPasswordFields, body);
  const password = Password.forSetting(input.password);
  const token = SecretToken.parse(input.token);
  if (token === null) throw badLink();
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());

  const found = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const link = await findPasswordLink(deps, uow, tokenHash);
    const facts = link === null ? null : await deps.users.readSignInFacts(uow, link.userId);
    return link === null || facts === null ? null : { userId: link.userId, role: facts.role };
  });
  if (found === null) throw badLink();

  dropBody(req);
  // Only the hashing is inside the turn: a turn that times out loses nothing that was written.
  const hash = await deps.auth.passwords.withTurn(req, (turn) => turn.hash(password.reveal()));
  return asVerifiedUser(deps, req, { companyId, ...found }, (uow, facts) =>
    writePassword(deps, uow, found.userId, facts, tokenHash, new Sensitive(hash)),
  );
}
