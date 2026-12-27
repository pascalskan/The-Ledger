import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { RefusedError } from "../domain/errors";
import { NO_PASSWORD, Password } from "../domain/password";
import type { SignInFacts } from "../domain/records";
import { areChangesHeld } from "../domain/second-factor";
import { secondsUntil } from "../domain/time";
import { checkAppCode, incorrectCode, warnLimitReached, type CodeRefusal } from "./codes";
import type { ApiRequest, IdentityDependencies } from "./context";
import { dropBody, type ProofFields } from "./inputs";
import { spendRecoveryCode } from "./recovery-codes";

// A password, and a code, given again (§4.12), and the password of the two set-up calls: the
// same queue and the same `reentry` count (§5.3).

export interface ComparedPassword {
  readonly hash: string;
  /** Handed back to take the attempt's count back. */
  readonly window: string;
}

/**
 * Counts the attempt on the user's `reentry` count and compares, with no unit open. Null is a
 * wrong password: its count stays.
 */
export async function compareOwnPassword(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  userId: string,
  raw: unknown,
): Promise<ComparedPassword | null> {
  const password = Password.forCheck(raw);
  dropBody(req);
  const result = await deps.auth.passwords.withTurn(req, async (turn) => {
    const counted = await deps.run(context, async (uow) => {
      const hash = (await deps.users.readSignInFacts(uow, userId))?.passwordHash?.reveal();
      if (hash === undefined) return null;
      return { hash, count: await deps.credentials.countReentry(uow, userId) };
    });
    if (counted === null) return null;
    const { count, hash } = counted;
    if (!count.allowed) return { blockedUntil: count.blockedUntil };
    if (count.newlyBlocked) deps.logger.warn({ companyId: context.companyId, userId }, "reentry_blocked");
    const matched = await turn.compare(password?.reveal() ?? NO_PASSWORD, password === null ? null : hash);
    return matched ? { hash, window: count.window } : null;
  });
  if (result === null || result.blockedUntil === undefined) return result;
  // The clock is read with the turn given back: only this answer needs it.
  const now = await deps.run(context, (uow) => deps.users.readNow(uow));
  throw new RefusedError("TOO_MANY_ATTEMPTS", { retryAfterSeconds: secondsUntil(result.blockedUntil, now) });
}

export async function takeBackPasswordCount(
  deps: IdentityDependencies,
  context: ExecutionContext,
  userId: string,
  compared: ComparedPassword,
): Promise<void> {
  await deps.run(context, (uow) => deps.credentials.takeBackReentry(uow, userId, compared.window));
}

/** What `confirmProof` compares under the use case's locks. */
export interface Proof {
  readonly hash: string;
  /** The authenticator's `confirmed_at`, as read into JavaScript. */
  readonly enrolment: number | null;
}

export const given = (value: unknown): value is string => typeof value === "string" && value !== "";

interface Exemptions {
  /** Refused while a 24-hour hold lasts (§4.13): every action but UC2-31 and UC2-32. */
  readonly held: boolean;
  /** A recovery code is accepted: only at the start of a replacement. */
  readonly recovery: boolean;
}

/** Steps 2 to 4 of §4.12, after what needs no password has been answered. */
export async function proveAgain(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  actor: { readonly userId: string; readonly facts: SignInFacts },
  /** Already checked against the caller's own schema. */
  input: ProofFields,
  rules: Exemptions,
): Promise<Proof> {
  const { userId, facts } = actor;
  if (rules.held && facts.changesHeldUntil !== null) {
    const now = await deps.run(context, (uow) => deps.users.readNow(uow));
    if (areChangesHeld(facts.changesHeldUntil, now)) throw new RefusedError("RECOVERY_WAIT");
  }
  if (!given(input.currentPassword)) throw new RefusedError("PASSWORD_REQUIRED");
  const recovery = rules.recovery && given(input.recoveryCode);
  if (!recovery && !given(input.code)) throw new RefusedError("CODE_REQUIRED");

  const compared = await compareOwnPassword(deps, req, context, userId, input.currentPassword);
  if (compared === null) throw new RefusedError("PASSWORD_INCORRECT");

  // A unit of its own, which commits whatever it answers.
  const checked = await deps.run(context, async (uow): Promise<CodeRefusal | { enrolment: number | null }> => {
    const authenticator = await deps.twoFactor.lockAuthenticator(uow, userId);
    const now = await deps.users.readNow(uow);
    const result = await (async () => {
      if (rules.held && areChangesHeld(authenticator?.changesHeldUntil ?? null, now)) {
        return { refused: new RefusedError("RECOVERY_WAIT"), limitReached: false };
      }
      if (authenticator === null || authenticator.secret === null) return incorrectCode();
      if (recovery) {
        const spent = await spendRecoveryCode(deps, uow, userId, input.recoveryCode, now);
        return spent ? null : incorrectCode();
      }
      const code = await checkAppCode(deps, uow, userId, authenticator, "confirmed", input.code, now);
      return "refused" in code ? code : null;
    })();
    await deps.credentials.takeBackReentry(uow, userId, compared.window);
    return result ?? { enrolment: authenticator?.confirmedAt?.getTime() ?? null };
  });
  if ("refused" in checked) {
    if (checked.limitReached) warnLimitReached(deps, context.companyId, userId);
    throw checked.refused;
  }
  return { hash: compared.hash, enrolment: checked.enrolment };
}

/** Step 5, in the use case's unit and under its locks. Thrown before anything is written. */
export async function confirmProof(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  proof: Proof,
  facts: SignInFacts,
  rules: { readonly held: boolean },
): Promise<void> {
  if (rules.held && facts.changesHeldUntil !== null && areChangesHeld(facts.changesHeldUntil, await deps.users.readNow(uow))) {
    throw new RefusedError("RECOVERY_WAIT");
  }
  if (facts.passwordHash?.reveal() !== proof.hash) throw new RefusedError("PASSWORD_INCORRECT");
  if ((facts.confirmedAt?.getTime() ?? null) !== proof.enrolment) throw new RefusedError("CODE_REQUIRED");
}
