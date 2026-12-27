import { createHmac } from "node:crypto";
import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { codeLimitState, recordCodeFailure, type CodeLimitWindow } from "../domain/code-limits";
import { RefusedError } from "../domain/errors";
import { SixDigitCode } from "../domain/one-time-code";
import type { AuthenticatorRecord, SealedValue } from "../domain/records";
import { secondsUntil } from "../domain/time";
import { TotpSecret, checkTotpCode, type HmacSha1 } from "../domain/totp";
import { boxAad, type IdentityDependencies } from "./context";

// Checking an authenticator code under the authenticator's lock (§4.13), and what is written
// when a code limit is first reached (§4.13, §4.15).

export type TwoFactorChange =
  | "enabled"
  | "replaced"
  | "reset"
  | "recovery_codes_regenerated"
  | "recovery_code_used"
  | "locked";

export async function recordTwoFactorChange(uow: UnitOfWork, userId: string, change: TwoFactorChange): Promise<void> {
  await uow.events.record({
    eventType: EVENT_TYPES.twoFactorChanged,
    sourceObjectType: "User",
    sourceObjectId: userId,
    payload: { userId, change },
  });
}

/** Answers whether this failure reached a limit, for the line written after the commit. */
export async function recordLimitReached(
  uow: UnitOfWork,
  userId: string,
  reached: readonly CodeLimitWindow[],
): Promise<boolean> {
  if (reached.length === 0) return false;
  await uow.audit.append({
    entryType: AUDIT_TYPES.twoFactorLocked,
    sourceObjectType: "User",
    sourceObjectId: userId,
    metadata: { window: reached.includes("month") ? "month" : "short" },
  });
  await recordTwoFactorChange(uow, userId, "locked");
  return true;
}

export function warnLimitReached(deps: IdentityDependencies, companyId: string, userId: string): void {
  deps.logger.warn({ companyId, userId }, "two_factor_limit_reached");
}

const hmac: HmacSha1 = (key, message) => createHmac("sha1", key).update(message).digest();

/** Returned, not thrown: what was counted must commit. */
export interface CodeRefusal {
  readonly refused: RefusedError;
  readonly limitReached: boolean;
}

export const incorrectCode = (limitReached = false): CodeRefusal => ({
  refused: new RefusedError("CODE_INCORRECT"),
  limitReached,
});

/**
 * One check of a code, with the authenticator's row locked. A right code against the confirmed
 * secret is used up; one against the pending secret is left to `confirmSecret`.
 */
export async function checkAppCode(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  authenticator: AuthenticatorRecord,
  against: "confirmed" | "pending",
  raw: unknown,
  now: Date,
): Promise<{ readonly step: number } | CodeRefusal> {
  const limit = codeLimitState(authenticator.failures, now);
  if (limit.retryAt !== null) {
    const retryAfterSeconds = secondsUntil(limit.retryAt, now);
    return { refused: new RefusedError("TWO_FACTOR_LOCKED", { retryAfterSeconds }), limitReached: false };
  }
  const sealed: SealedValue | null = against === "confirmed" ? authenticator.secret : authenticator.pending;
  const code = SixDigitCode.parse(raw);
  if (code === null || sealed === null) return incorrectCode();
  const result = checkTotpCode({
    secret: new TotpSecret(deps.auth.open(sealed, boxAad(userId))),
    code,
    // Reuse is judged by the conditional update, in the database.
    lastUsedStep: null,
    now: deps.clock(),
    hmac,
  });
  if (result.outcome !== "accepted") {
    await deps.twoFactor.addCodeFailure(uow, userId, now);
    const { newlyReached } = recordCodeFailure(authenticator.failures, now);
    return incorrectCode(await recordLimitReached(uow, userId, newlyReached));
  }
  if (against === "confirmed") {
    if (!(await deps.twoFactor.acceptStep(uow, userId, result.step))) return incorrectCode();
    // Sealed again if the current key is a newer one (§5.11).
    const current = deps.auth.seal(deps.auth.open(sealed, boxAad(userId)), boxAad(userId));
    if (current.keyId !== sealed.keyId) await deps.twoFactor.resealSecret(uow, userId, current, now);
  }
  return { step: result.step };
}
