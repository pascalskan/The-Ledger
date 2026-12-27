import { HOUR_MS, MINUTE_MS, after } from "./time";
import type { DoctrineRole, UserStatus } from "./user";

// The second step (§4.13, §4.15), its challenges, and the password and code again (§4.12).
// The role decides which factor applies, not what is stored.

export type ChallengeMethod = "app" | "email";
export type SignInNextStep = "email_code" | "code" | "set_up_by_email";

export const APP_CHALLENGE_MS = 5 * MINUTE_MS;
export const EMAIL_CODE_MS = 10 * MINUTE_MS;
export const RESEND_WINDOW_MS = 30 * MINUTE_MS;
export const RECOVERY_FAILURES_PER_CHALLENGE = 5;
export const REPLACEMENT_RIGHT_MS = 15 * MINUTE_MS;
export const PENDING_SECRET_MS = HOUR_MS;
export const CHANGES_HOLD_MS = 24 * HOUR_MS;

export function usesApp(role: DoctrineRole): boolean {
  return role === "ceo" || role === "pm";
}

export function challengeMethodFor(role: DoctrineRole): ChallengeMethod {
  return usesApp(role) ? "app" : "email";
}

/** What a right password gets. Never a session. */
export function signInNextStep(role: DoctrineRole, enrolled: boolean): SignInNextStep {
  if (!usesApp(role)) return "email_code";
  return enrolled ? "code" : "set_up_by_email";
}

export function needsTwoFactorSetUp(role: DoctrineRole, enrolled: boolean): boolean {
  return usesApp(role) && !enrolled;
}

export function isTwoFactorEnabled(role: DoctrineRole, enrolled: boolean): boolean {
  return usesApp(role) && enrolled;
}

export function challengeExpiry(method: ChallengeMethod, createdAt: Date): Date {
  return after(createdAt, method === "app" ? APP_CHALLENGE_MS : EMAIL_CODE_MS);
}

/** A new code can be asked for until 30 minutes after the password was compared. */
export function mayAskForNewCode(passwordCheckedAt: Date, now: Date): boolean {
  return now.getTime() - passwordCheckedAt.getTime() < RESEND_WINDOW_MS;
}

export interface ChallengeTimes {
  readonly method: ChallengeMethod;
  readonly expiresAt: Date;
  readonly passwordCheckedAt: Date;
}

/** `code_expired` is answered only while a new code can still be asked for. */
export function challengeExpiryState(challenge: ChallengeTimes, now: Date): "live" | "code_expired" | "invalid" {
  if (now.getTime() < challenge.expiresAt.getTime()) return "live";
  return challenge.method === "email" && mayAskForNewCode(challenge.passwordCheckedAt, now)
    ? "code_expired"
    : "invalid";
}

/** What "ending challenges" means: the unended ones that could still be used (§3.4). */
export function couldStillBeUsed(challenge: ChallengeTimes & { readonly endedAt: Date | null }, now: Date): boolean {
  return challenge.endedAt === null && challengeExpiryState(challenge, now) !== "invalid";
}

/** The challenge, and the user and company as read under the lock. */
export interface ChallengeFacts extends ChallengeTimes {
  readonly endedAt: Date | null;
  /** Copied from the credential and, for `app`, the authenticator when the challenge was made. */
  readonly passwordSetAt: Date;
  readonly enrolledAt: Date | null;
  readonly currentPasswordSetAt: Date | null;
  readonly currentConfirmedAt: Date | null;
  readonly role: DoctrineRole;
  readonly userStatus: UserStatus;
  readonly tenantStatus: "active" | "suspended" | "terminated";
}

type ChallengeRefusal = "invalid" | "tenant_suspended" | "tenant_terminated";

function sameTime(a: Date | null, b: Date | null): boolean {
  return a !== null && b !== null && a.getTime() === b.getTime();
}

function challengeRefusal(facts: ChallengeFacts): ChallengeRefusal | null {
  const holds =
    facts.endedAt === null &&
    facts.method === challengeMethodFor(facts.role) &&
    sameTime(facts.passwordSetAt, facts.currentPasswordSetAt) &&
    (facts.method === "email" || sameTime(facts.enrolledAt, facts.currentConfirmedAt)) &&
    facts.userStatus === "active";
  if (!holds) return "invalid";
  return facts.tenantStatus === "active" ? null : `tenant_${facts.tenantStatus}`;
}

/** UC2-28's checks before the code, in its order (INV2-11). */
export function judgeChallenge(facts: ChallengeFacts, now: Date): "live" | "code_expired" | ChallengeRefusal {
  return challengeRefusal(facts) ?? challengeExpiryState(facts, now);
}

/** UC2-37: an `email` challenge, expired or not, within 30 minutes of the password. */
export function judgeResend(facts: ChallengeFacts, now: Date): "resend" | ChallengeRefusal {
  if (facts.method !== "email" || !mayAskForNewCode(facts.passwordCheckedAt, now)) return "invalid";
  return challengeRefusal(facts) ?? "resend";
}

export function endsAfterRecoveryFailures(failures: number): boolean {
  return failures >= RECOVERY_FAILURES_PER_CHALLENGE;
}

/** A session made with a recovery code may replace the authenticator for 15 minutes. */
export function hasReplacementRight(
  session: { readonly mayReplaceAuthenticator: boolean; readonly createdAt: Date },
  now: Date,
): boolean {
  return session.mayReplaceAuthenticator && now.getTime() - session.createdAt.getTime() < REPLACEMENT_RIGHT_MS;
}

export function isPendingSecretUsable(pendingCreatedAt: Date | null, now: Date): boolean {
  return pendingCreatedAt !== null && now.getTime() - pendingCreatedAt.getTime() <= PENDING_SECRET_MS;
}

export function areChangesHeld(heldUntil: Date | null, now: Date): boolean {
  return heldUntil !== null && heldUntil.getTime() > now.getTime();
}

/** `changes_held_until` after a replacement is confirmed. Nothing ever shortens it. */
export function holdAfterReplacement(current: Date | null, fromRecovery: boolean, now: Date): Date | null {
  if (!fromRecovery) return current;
  const next = after(now, CHANGES_HOLD_MS);
  return current !== null && current.getTime() > next.getTime() ? current : next;
}

/** The actions of §4.12, asked only when something would change. */
export type GuardedAction =
  | { readonly kind: "create_user"; readonly role: DoctrineRole }
  | { readonly kind: "change_role" }
  | { readonly kind: "archive"; readonly targetRole: DoctrineRole }
  | { readonly kind: "reactivate" }
  | { readonly kind: "reset_two_factor" };

export function needsPasswordAndCode(action: GuardedAction): boolean {
  switch (action.kind) {
    case "create_user":
      return action.role === "ceo";
    case "archive":
      return action.targetRole === "ceo";
    case "change_role":
    case "reactivate":
    case "reset_two_factor":
      return true;
  }
}
