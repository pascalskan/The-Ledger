import { randomBytes } from "node:crypto";
import { ForbiddenError, type ExecutionContext, type UnitOfWork, type VerifiedUser } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { isLinkLive } from "../domain/password-link";
import type { AuthenticatorRecord, SignInFacts } from "../domain/records";
import { SecretToken } from "../domain/secret-token";
import {
  hasReplacementRight,
  holdAfterReplacement,
  isPendingSecretUsable,
  usesApp,
} from "../domain/second-factor";
import { TOTP_SECRET_BYTES, TotpSecret } from "../domain/totp";
import { checkAppCode, incorrectCode, recordTwoFactorChange, warnLimitReached, type CodeRefusal } from "./codes";
import { actorOf, asVerifiedUser, boxAad, sha256, type ApiRequest, type IdentityDependencies } from "./context";
import {
  compareOwnPassword,
  confirmProof,
  given,
  proveAgain,
  takeBackPasswordCount,
  type Proof,
} from "./password-again";
import { fieldsOf, proofFields, setupConfirmFields, setupFields } from "./inputs";
import { makeRecoveryCodes } from "./recovery-codes";
import { lockSessionTheCapEnds, makeSession, sessionAnswer, type SessionAnswer, type SessionMade } from "./sessions";

// Two-factor sign-in: UC2-29 to UC2-33.

export interface NewSecret {
  readonly secret: string;
  readonly otpauthUri: string;
}

const badLink = () => new RefusedError("INVALID_LINK");

/** Asked after the session's lock: one revoked while the request waited changes nothing. */
async function assertSessionLive(deps: IdentityDependencies, uow: UnitOfWork, userId: string, sessionId: string) {
  if ((await deps.sessions.readAuthority(uow, userId, sessionId))?.sessionLive !== true) {
    throw new RefusedError("UNAUTHENTICATED");
  }
}

async function newPendingSecret(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  fromRecovery: boolean,
): Promise<NewSecret> {
  const user = await deps.users.findUser(uow, userId);
  if (user === null) throw new Error("A user setting up two-factor sign-in was not found");
  const secret = new TotpSecret(randomBytes(TOTP_SECRET_BYTES));
  const sealed = deps.auth.seal(Buffer.from(secret.reveal()), boxAad(userId));
  await deps.twoFactor.savePendingSecret(uow, userId, sealed, fromRecovery, await deps.users.readNow(uow));
  const { legalName } = await deps.tenant(uow);
  return { secret: secret.base32(), otpauthUri: secret.otpauthUri(user.email, legalName) };
}

// ---- Set-up, by the holder of a set-up token who knows the password -------------------------

/** The live `two_factor` token sent to the user's current address, or null. */
async function findSetupToken(deps: IdentityDependencies, uow: UnitOfWork, tokenHash: Buffer) {
  const token = await deps.links.findLinkToken(uow, tokenHash);
  if (token === null || token.purpose !== "two_factor") return null;
  if (!isLinkLive(token, await deps.users.readNow(uow))) return null;
  const recipient = await deps.users.readRecipient(uow, token.userId);
  return recipient !== null && sha256(recipient.email).equals(token.addressHash) ? token : null;
}

/** The token and password checks of UC2-29 and UC2-30. The right password's count is taken back. */
async function proveSetup(
  deps: IdentityDependencies,
  req: ApiRequest,
  input: { readonly setupToken: string; readonly password: string },
): Promise<{ user: VerifiedUser; tokenHash: Buffer; hash: string }> {
  const token = SecretToken.parse(input.setupToken);
  if (token === null) throw badLink();
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());
  const context = deps.auth.systemContext(req, companyId);
  const found = await deps.run(context, async (uow) => {
    const link = await findSetupToken(deps, uow, tokenHash);
    const facts = link === null ? null : await deps.users.readSignInFacts(uow, link.userId);
    return link === null || facts?.passwordHash == null ? null : { userId: link.userId, role: facts.role };
  });
  if (found === null) throw badLink();
  const compared = await compareOwnPassword(deps, req, context, found.userId, input.password);
  if (compared === null) throw new RefusedError("INVALID_CREDENTIALS");
  await takeBackPasswordCount(deps, context, found.userId, compared);
  return { user: { companyId, ...found }, tokenHash, hash: compared.hash };
}

/** Under the user's lock: everything set-up still needs, the role read again. */
async function lockForSetup(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  proven: { user: VerifiedUser; tokenHash: Buffer; hash: string },
  facts: SignInFacts | null,
) {
  const { userId } = proven.user;
  const authenticator = await deps.twoFactor.lockAuthenticator(uow, userId);
  const link = await findSetupToken(deps, uow, proven.tokenHash);
  const { status, lifecycleVersion } = await deps.tenant(uow);
  if (link === null || facts === null || facts.status !== "active" || status !== "active") return null;
  if (!usesApp(facts.role) || facts.confirmedAt !== null) return null;
  if (facts.passwordHash?.reveal() !== proven.hash) return null;
  return { link, authenticator, lifecycleVersion };
}

/** UC2-29. */
export async function startTwoFactorSetup(
  deps: IdentityDependencies,
  req: ApiRequest,
  body: unknown,
): Promise<NewSecret> {
  const proven = await proveSetup(deps, req, fieldsOf(setupFields, body));
  return asVerifiedUser(deps, req, proven.user, async (uow, facts) => {
    if ((await lockForSetup(deps, uow, proven, facts)) === null) throw badLink();
    return newPendingSecret(deps, uow, proven.user.userId, false);
  });
}

/** The pending secret while it can still be confirmed (§4.13). */
function usablePending(authenticator: AuthenticatorRecord | null, now: Date): AuthenticatorRecord | null {
  return authenticator?.pending != null && isPendingSecretUsable(authenticator.pendingCreatedAt, now)
    ? authenticator
    : null;
}

/** UC2-30. Enrols the device and signs the person in. */
export async function confirmTwoFactorSetup(
  deps: IdentityDependencies,
  req: ApiRequest,
  body: unknown,
): Promise<SessionAnswer & { readonly recoveryCodes: readonly string[] }> {
  const input = fieldsOf(setupConfirmFields, body);
  const proven = await proveSetup(deps, req, input);
  const { userId, companyId } = proven.user;

  type Outcome = CodeRefusal | { readonly made: SessionMade; readonly recoveryCodes: string[] };
  const outcome = await asVerifiedUser<Outcome>(deps, req, proven.user, async (uow, facts) => {
    const held = await lockForSetup(deps, uow, proven, facts);
    if (held === null) throw badLink();
    const now = await deps.users.readNow(uow);
    const pending = usablePending(held.authenticator, now);
    if (pending === null) return incorrectCode();
    const checked = await checkAppCode(deps, uow, userId, pending, "pending", input.code, now);
    if ("refused" in checked) return checked;

    const endedSessionId = await lockSessionTheCapEnds(deps, uow, userId);
    await deps.twoFactor.confirmSecret(uow, userId, { step: checked.step, holdUntil: null, now });
    const made = await makeSession(deps, uow, {
      userId,
      method: "setup",
      mayReplaceAuthenticator: false,
      endedSessionId,
      lifecycleVersion: held.lifecycleVersion,
    });
    // Superseded by a newer link since the read: everything above rolls back.
    if (!(await deps.links.markLinkUsed(uow, held.link.tokenId, now))) throw badLink();
    await deps.links.supersedeLinks(uow, userId, "two_factor", now);
    await deps.twoFactor.endUserChallenges(uow, userId, now);
    const codes = await makeRecoveryCodes(deps, uow, userId, now);
    await uow.audit.append({ entryType: AUDIT_TYPES.twoFactorEnabled, sourceObjectType: "User", sourceObjectId: userId });
    await recordTwoFactorChange(uow, userId, "enabled");
    return { made, recoveryCodes: codes.map((code) => code.grouped()) };
  });

  if ("refused" in outcome) {
    if (outcome.limitReached) warnLimitReached(deps, companyId, userId);
    throw outcome.refused;
  }
  return { ...(await sessionAnswer(deps, outcome.made)), recoveryCodes: outcome.recoveryCodes };
}

// ---- The signed-in user's own authenticator --------------------------------------------------

/** Active, of a role that uses the app, and enrolled: else 403, before any password work. */
function enrolled(facts: SignInFacts | null): SignInFacts {
  if (facts === null || facts.status !== "active" || !usesApp(facts.role) || facts.confirmedAt === null) {
    throw new ForbiddenError();
  }
  return facts;
}

async function ownFacts(deps: IdentityDependencies, context: ExecutionContext) {
  const actor = actorOf(context);
  if (!usesApp(actor.role)) throw new ForbiddenError();
  const facts = enrolled(await deps.run(context, (uow) => deps.users.readSignInFacts(uow, actor.userId)));
  return { userId: actor.userId, facts };
}

async function lockSelf(deps: IdentityDependencies, uow: UnitOfWork, userId: string): Promise<SignInFacts> {
  await deps.users.lockUsers(uow, [userId]);
  return enrolled(await deps.users.readSignInFacts(uow, userId));
}

/** UC2-31, first call. `sessionId` is the request's own, which the platform checked. */
export async function startReplacement(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  sessionId: string,
  body: unknown,
): Promise<NewSecret> {
  const input = fieldsOf(proofFields, body);
  const actor = await ownFacts(deps, context);
  const { userId } = actor;
  const byCode = given(input.recoveryCode) ? "recovery_code" : given(input.code) ? "code" : null;

  let proof: Proof;
  if (byCode !== null) {
    proof = await proveAgain(deps, req, context, actor, input, { held: false, recovery: true });
  } else {
    // By the right of a session made with a recovery code, read under the lock below.
    if (!given(input.currentPassword)) throw new RefusedError("PASSWORD_REQUIRED");
    const compared = await compareOwnPassword(deps, req, context, userId, input.currentPassword);
    if (compared === null) throw new RefusedError("PASSWORD_INCORRECT");
    await takeBackPasswordCount(deps, context, userId, compared);
    proof = { hash: compared.hash, enrolment: actor.facts.confirmedAt?.getTime() ?? null };
  }

  return deps.run(context, async (uow) => {
    const facts = await lockSelf(deps, uow, userId);
    await confirmProof(deps, uow, proof, facts, { held: false });
    await deps.twoFactor.lockAuthenticator(uow, userId);
    await deps.sessions.lockSession(uow, sessionId);
    await assertSessionLive(deps, uow, userId, sessionId);
    if (byCode === null) {
      const session = await deps.sessions.readSession(uow, userId, sessionId);
      if (session === null || !hasReplacementRight(session, await deps.users.readNow(uow))) {
        throw new RefusedError("CODE_REQUIRED");
      }
    }
    return newPendingSecret(deps, uow, userId, byCode !== "code");
  });
}

/** UC2-31, second call: a code from the new secret. */
export async function confirmReplacement(
  deps: IdentityDependencies,
  context: ExecutionContext,
  sessionId: string,
  input: { readonly code: unknown },
): Promise<{ readonly recoveryCodes: readonly string[] }> {
  const { userId } = await ownFacts(deps, context);
  const outcome = await deps.run(context, async (uow): Promise<CodeRefusal | { recoveryCodes: string[] }> => {
    await lockSelf(deps, uow, userId);
    const authenticator = await deps.twoFactor.lockAuthenticator(uow, userId);
    const now = await deps.users.readNow(uow);
    // Every session this writes, the request's own included, locked in id order first (§5.4).
    const live = await deps.sessions.listLiveSessions(uow, userId, now);
    const written = new Set([...live.map((session) => session.sessionId), sessionId.toLowerCase()]);
    for (const id of [...written].sort()) await deps.sessions.lockSession(uow, id);
    await assertSessionLive(deps, uow, userId, sessionId);
    const pending = usablePending(authenticator, now);
    if (pending === null) return incorrectCode();
    const checked = await checkAppCode(deps, uow, userId, pending, "pending", input.code, now);
    if ("refused" in checked) return checked;

    const fromRecovery = pending.pendingFromRecovery === true;
    // confirmSecret keeps the later of this and a hold already there.
    const holdUntil = holdAfterReplacement(null, fromRecovery, now);
    await deps.twoFactor.confirmSecret(uow, userId, { step: checked.step, holdUntil, now });
    const revoked = await deps.sessions.revokeUserSessions(uow, userId, "two_factor_changed", now, sessionId);
    await deps.sessions.withdrawReplacementRight(uow, sessionId);
    await deps.twoFactor.endUserChallenges(uow, userId, now);
    const codes = await makeRecoveryCodes(deps, uow, userId, now);
    await uow.audit.append({
      entryType: AUDIT_TYPES.twoFactorReplaced,
      sourceObjectType: "User",
      sourceObjectId: userId,
      metadata: { method: fromRecovery ? "recovery_code" : "code", revokedSessions: revoked },
    });
    await recordTwoFactorChange(uow, userId, "replaced");
    if (revoked > 0) {
      await uow.events.record({
        eventType: EVENT_TYPES.sessionRevoked,
        sourceObjectType: "User",
        sourceObjectId: userId,
        payload: { userId, sessionId: null, reason: "two_factor_changed", count: revoked },
      });
    }
    return { recoveryCodes: codes.map((code) => code.grouped()) };
  });
  if ("refused" in outcome) {
    if (outcome.limitReached) warnLimitReached(deps, context.companyId, userId);
    throw outcome.refused;
  }
  return outcome;
}

/** UC2-32. */
export async function regenerateRecoveryCodes(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  body: unknown,
): Promise<{ readonly recoveryCodes: readonly string[] }> {
  if (!usesApp(actorOf(context).role)) throw new ForbiddenError();
  const input = fieldsOf(proofFields, body);
  const actor = await ownFacts(deps, context);
  const { userId } = actor;
  const proof = await proveAgain(deps, req, context, actor, input, { held: false, recovery: false });
  return deps.run(context, async (uow) => {
    const facts = await lockSelf(deps, uow, userId);
    await confirmProof(deps, uow, proof, facts, { held: false });
    await deps.twoFactor.lockAuthenticator(uow, userId);
    const codes = await makeRecoveryCodes(deps, uow, userId, await deps.users.readNow(uow));
    await uow.audit.append({
      entryType: AUDIT_TYPES.recoveryCodesRegenerated,
      sourceObjectType: "User",
      sourceObjectId: userId,
    });
    await recordTwoFactorChange(uow, userId, "recovery_codes_regenerated");
    return { recoveryCodes: codes.map((code) => code.grouped()) };
  });
}

/** UC2-33. */
export async function getOwnTwoFactor(
  deps: IdentityDependencies,
  context: ExecutionContext,
): Promise<{ readonly enabled: boolean; readonly required: boolean; readonly recoveryCodesLeft: number }> {
  const { userId } = actorOf(context);
  return deps.run(context, async (uow) => {
    const facts = await deps.users.readSignInFacts(uow, userId);
    if (facts === null) throw new ForbiddenError();
    const required = usesApp(facts.role);
    const enabled = required && facts.confirmedAt !== null;
    const recoveryCodesLeft = enabled ? await deps.twoFactor.countRecoveryCodes(uow, userId) : 0;
    return { enabled, required, recoveryCodesLeft };
  });
}
