import { RefusedError } from "../domain/errors";
import { codeLimitState, recordCodeFailure } from "../domain/code-limits";
import { SixDigitCode } from "../domain/one-time-code";
import type { ChallengeRecord, SignInFacts } from "../domain/records";
import { SecretToken } from "../domain/secret-token";
import { endsAfterRecoveryFailures, judgeChallenge, judgeResend, type ChallengeFacts } from "../domain/second-factor";
import { secondsUntil } from "../domain/time";
import type { UnitOfWork, VerifiedUser } from "../../../platform";
import { checkAppCode, incorrectCode, recordLimitReached, warnLimitReached, type CodeRefusal } from "./codes";
import { asVerifiedUser, boxAad, sha256, type ApiRequest, type IdentityDependencies } from "./context";
import { spendRecoveryCode } from "./recovery-codes";
import { lockSessionTheCapEnds, makeSession, sessionAnswer, type SessionAnswer, type SessionMade } from "./sessions";
import { codeNotSent, makeCodeChallenge, sendCode, type CodeRefused, type CodeToSend } from "./sign-in-code";

// The second step: UC2-28 and UC2-37.

const invalid = () => new RefusedError("INVALID_CHALLENGE");

interface Proven {
  readonly user: VerifiedUser;
  readonly tokenHash: Buffer;
  readonly method: ChallengeRecord["method"];
}

/** Finds the unended challenge in its company, and whose it is. */
async function findChallenger(deps: IdentityDependencies, req: ApiRequest, raw: unknown): Promise<Proven> {
  const token = SecretToken.parse(raw);
  if (token === null) throw invalid();
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());
  const found = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const challenge = await deps.twoFactor.findChallenge(uow, tokenHash);
    if (challenge === null || challenge.endedAt !== null) return null;
    const facts = await deps.users.readSignInFacts(uow, challenge.userId);
    return facts === null ? null : { userId: challenge.userId, role: facts.role, method: challenge.method };
  });
  if (found === null) throw invalid();
  const { userId, role, method } = found;
  return { user: { companyId, userId, role }, tokenHash, method };
}

function factsOf(
  challenge: ChallengeRecord,
  facts: SignInFacts,
  tenantStatus: ChallengeFacts["tenantStatus"],
): ChallengeFacts {
  return {
    method: challenge.method,
    expiresAt: challenge.expiresAt,
    passwordCheckedAt: challenge.passwordCheckedAt,
    endedAt: challenge.endedAt,
    passwordSetAt: challenge.passwordSetAt,
    enrolledAt: challenge.enrolledAt,
    currentPasswordSetAt: facts.passwordSetAt,
    currentConfirmedAt: facts.confirmedAt,
    role: facts.role,
    userStatus: facts.status,
    tenantStatus,
  };
}

const refusalOf = (verdict: "invalid" | "tenant_suspended" | "tenant_terminated" | "code_expired") =>
  verdict === "invalid"
    ? invalid()
    : new RefusedError(
        verdict === "code_expired"
          ? "CODE_EXPIRED"
          : verdict === "tenant_suspended"
            ? "TENANT_SUSPENDED"
            : "TENANT_TERMINATED",
      );

/** The e-mailed code, with the credential row locked. */
async function checkEmailCode(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  challenge: ChallengeRecord,
  input: { readonly code: unknown; readonly recoveryCode: unknown },
): Promise<CodeRefusal | null> {
  const { userId, challengeId } = challenge;
  const record = await deps.credentials.lockCredential(uow, userId);
  if (record === null || challenge.code === null) throw new Error("An e-mail challenge without its code records");
  const now = await deps.users.readNow(uow);
  const emailed = (refusal: CodeRefusal): CodeRefusal => ({
    ...refusal,
    refused: new RefusedError(refusal.refused.code, { emailCode: true }),
  });
  const limit = codeLimitState(record.failures, now);
  if (limit.retryAt !== null) {
    const retryAfterSeconds = secondsUntil(limit.retryAt, now);
    return { refused: new RefusedError("TOO_MANY_ATTEMPTS", { retryAfterSeconds, emailCode: true }), limitReached: false };
  }
  const given = input.recoveryCode === undefined ? SixDigitCode.parse(input.code) : null;
  if (given === null) return emailed(incorrectCode());
  const sent = SixDigitCode.parse(deps.auth.open(challenge.code, boxAad(userId, challengeId)).toString("utf8"));
  if (sent?.matches(given)) return null;
  await deps.credentials.addEmailFailure(uow, userId, now);
  const { newlyReached } = recordCodeFailure(record.failures, now);
  return emailed(incorrectCode(await recordLimitReached(uow, userId, newlyReached)));
}

/** UC2-28. */
export async function submitSecondFactor(
  deps: IdentityDependencies,
  req: ApiRequest,
  input: { readonly challenge: unknown; readonly code?: unknown; readonly recoveryCode?: unknown },
): Promise<SessionAnswer> {
  const { user, tokenHash, method } = await findChallenger(deps, req, input.challenge);
  const { userId, companyId } = user;

  type Outcome = RefusedError | CodeRefusal | { readonly made: SessionMade };
  const outcome = await asVerifiedUser<Outcome>(deps, req, user, async (uow, facts) => {
    // The order of §5.4: authenticator, the session the cap ends, challenge, recovery code, credential.
    const authenticator = method === "app" ? await deps.twoFactor.lockAuthenticator(uow, userId) : null;
    const endedSessionId = await lockSessionTheCapEnds(deps, uow, userId);
    const found = await deps.twoFactor.findChallenge(uow, tokenHash);
    const challenge = found === null ? null : await deps.twoFactor.lockChallenge(uow, found.challengeId);
    if (challenge === null || facts === null) return invalid();
    const { status } = await deps.tenant(uow);
    const now = await deps.users.readNow(uow);
    const verdict = judgeChallenge(factsOf(challenge, facts, status), now);
    if (verdict !== "live") return refusalOf(verdict);

    let signedInBy: "code" | "recovery_code" | "email_code";
    if (challenge.method === "email") {
      const refusal = await checkEmailCode(deps, uow, challenge, {
        code: input.code,
        recoveryCode: input.recoveryCode,
      });
      if (refusal !== null) return refusal;
      signedInBy = "email_code";
    } else if (input.recoveryCode !== undefined) {
      if (!(await spendRecoveryCode(deps, uow, userId, input.recoveryCode, now))) {
        if (endsAfterRecoveryFailures(await deps.twoFactor.addRecoveryFailure(uow, challenge.challengeId))) {
          await deps.twoFactor.endChallenge(uow, challenge.challengeId, now);
        }
        return incorrectCode();
      }
      signedInBy = "recovery_code";
    } else {
      if (authenticator?.secret == null) return invalid();
      const checked = await checkAppCode(deps, uow, userId, authenticator, "confirmed", input.code, now);
      if ("refused" in checked) return checked;
      // Sealed again if the current key is a newer one.
      const current = deps.auth.seal(deps.auth.open(authenticator.secret, boxAad(userId)), boxAad(userId));
      if (current.keyId !== authenticator.secret.keyId) {
        await deps.twoFactor.resealSecret(uow, userId, current, now);
      }
      signedInBy = "code";
    }
    // Nothing else can end it while the user is locked; if something did, no session survives.
    if (!(await deps.twoFactor.endChallenge(uow, challenge.challengeId, now))) throw invalid();
    const made = await makeSession(deps, uow, {
      userId,
      method: signedInBy,
      mayReplaceAuthenticator: signedInBy === "recovery_code",
      endedSessionId,
    });
    return { made };
  });

  if (outcome instanceof RefusedError) throw outcome;
  if ("refused" in outcome) {
    if (outcome.limitReached) warnLimitReached(deps, companyId, userId);
    throw outcome.refused;
  }
  return sessionAnswer(deps, outcome.made);
}

/** UC2-37. The challenge it replaces ends only once the new code has been sent. */
export async function resendSignInCode(
  deps: IdentityDependencies,
  req: ApiRequest,
  input: { readonly challenge: unknown },
): Promise<{ readonly next: "email_code"; readonly challenge: SecretToken }> {
  const { user, tokenHash } = await findChallenger(deps, req, input.challenge);
  const { userId, companyId } = user;

  type Outcome = RefusedError | CodeRefused | { readonly send: CodeToSend; readonly replaced: string };
  const outcome = await asVerifiedUser<Outcome>(deps, req, user, async (uow, facts) => {
    const found = await deps.twoFactor.findChallenge(uow, tokenHash);
    const challenge = found === null ? null : await deps.twoFactor.lockChallenge(uow, found.challengeId);
    if (challenge === null || facts === null) return invalid();
    const { status } = await deps.tenant(uow);
    const verdict = judgeResend(factsOf(challenge, facts, status), await deps.users.readNow(uow));
    if (verdict !== "resend") return refusalOf(verdict);
    const made = await makeCodeChallenge(deps, uow, userId, challenge.passwordCheckedAt);
    return "refused" in made ? made : { send: made, replaced: challenge.challengeId };
  });
  if (outcome instanceof RefusedError) throw outcome;
  if ("refused" in outcome) {
    codeNotSent(deps, companyId, userId, outcome.reason);
    throw outcome.refused;
  }

  const { send, replaced } = outcome;
  return sendCode(deps, req, send, async (context) => {
    const stillWanted = await deps.run(context, async (uow) => {
      await deps.users.lockUsers(uow, [userId]);
      for (const id of [replaced, send.challengeId].sort()) await deps.twoFactor.lockChallenge(uow, id);
      const now = await deps.users.readNow(uow);
      if (await deps.twoFactor.endChallenge(uow, replaced, now)) return true;
      // Used or revoked while the send was out: the new one goes too, and that commits.
      await deps.twoFactor.endChallenge(uow, send.challengeId, now);
      return false;
    });
    if (!stillWanted) throw invalid();
    return { next: "email_code", challenge: send.token } as const;
  });
}
