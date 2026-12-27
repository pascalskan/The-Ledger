import { randomInt, randomUUID } from "node:crypto";
import { EmailDeliveryError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { codeLimitState } from "../domain/code-limits";
import { RefusedError } from "../domain/errors";
import { mayRefundSend, nextSendAllowedAt } from "../domain/email-code-sends";
import { SixDigitCode } from "../domain/one-time-code";
import type { SecretToken } from "../domain/secret-token";
import { secondsUntil } from "../domain/time";
import { boxAad, newToken, type ApiRequest, type IdentityDependencies } from "./context";

// The site worker's e-mailed code (§4.15): made in the unit of a sign-in or a resend, sent after
// the commit with no transaction open.

export interface CodeToSend {
  readonly userId: string;
  readonly companyId: string;
  readonly challengeId: string;
  readonly token: SecretToken;
  readonly code: SixDigitCode;
  readonly to: string;
}

const RESEND_AFTER_SECONDS = 60;

/** A challenge the unit did not make. The caller writes the line once the unit has committed. */
export interface CodeRefused {
  readonly refused: RefusedError;
  readonly reason: "not_set_up" | "limit";
}

export function codeNotSent(
  deps: IdentityDependencies,
  companyId: string,
  userId: string,
  reason: CodeRefused["reason"] | "refused" | "unknown",
): void {
  deps.limitedLog("sign_in_code_not_sent", { companyId, userId, reason }, `sign_in_code_not_sent:${reason}`);
}

/**
 * With the user's row locked: the refusals of §4.15, else a new challenge and the send recorded.
 * A refusal is returned, not thrown, so that what the unit counted back is committed.
 */
export async function makeCodeChallenge(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  passwordCheckedAt: Date | null,
): Promise<CodeToSend | CodeRefused> {
  const { companyId } = uow.context;
  if (!deps.email.isConfigured()) {
    return { refused: new RefusedError("EMAIL_NOT_SET_UP"), reason: "not_set_up" };
  }
  const record = await deps.credentials.lockCredential(uow, userId);
  if (record === null) throw new Error("A user who proved a password has no credential row");
  const now = await deps.users.readNow(uow);
  const guesses = codeLimitState(record.failures, now);
  if (guesses.retryAt !== null) {
    const retryAfterSeconds = secondsUntil(guesses.retryAt, now);
    return { refused: new RefusedError("TOO_MANY_ATTEMPTS", { retryAfterSeconds, emailCode: true }), reason: "limit" };
  }
  const allowedAt = nextSendAllowedAt(record, now);
  if (allowedAt !== null) {
    const retryAfterSeconds = secondsUntil(allowedAt, now);
    return { refused: new RefusedError("EMAIL_CODE_WAIT", { retryAfterSeconds }), reason: "limit" };
  }
  const recipient = await deps.users.readRecipient(uow, userId);
  if (recipient === null) throw new Error("A user who proved a password has no address");
  const challengeId = randomUUID();
  const code = SixDigitCode.fromNumber(randomInt(0, 1_000_000));
  const { token, hash } = newToken(companyId);
  await deps.twoFactor.insertChallenge(uow, {
    challengeId,
    userId,
    tokenHash: hash,
    method: "email",
    passwordCheckedAt: passwordCheckedAt ?? now,
    code: deps.auth.seal(Buffer.from(code.reveal()), boxAad(userId, challengeId)),
  });
  await deps.credentials.recordEmailSend(uow, userId, now);
  return { userId, companyId, challengeId, token, code, to: recipient.email };
}

/**
 * Sends the code and does what follows in the send's own context, which does not end with the
 * response (§4.15). A failed send ends the new challenge, and a definite refusal is given back.
 */
export function sendCode<T>(
  deps: IdentityDependencies,
  req: ApiRequest,
  send: CodeToSend,
  sent: (context: ExecutionContext) => Promise<T>,
): Promise<T> {
  const { userId, companyId, challengeId } = send;
  return deps.auth.runForSend(req, { companyId, userId, role: "worker" }, async (context) => {
    try {
      await deps.email.send({ kind: "sign_in_code", to: send.to, code: send.code.reveal() });
    } catch (error) {
      if (!(error instanceof EmailDeliveryError)) throw error;
      await deps.run(context, async (uow) => {
        await deps.users.lockUsers(uow, [userId]);
        const now = await deps.users.readNow(uow);
        await deps.twoFactor.endChallenge(uow, challengeId, now);
        const record = await deps.credentials.lockCredential(uow, userId);
        if (error.refused && record !== null && mayRefundSend(record.refunds, now)) {
          await deps.credentials.refundEmailSend(uow, userId, challengeId, now);
        }
      });
      codeNotSent(deps, companyId, userId, error.refused ? "refused" : "unknown");
      throw new RefusedError("EMAIL_UNAVAILABLE", { retryAfterSeconds: RESEND_AFTER_SECONDS });
    }
    return sent(context);
  });
}
