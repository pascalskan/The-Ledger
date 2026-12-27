import { DAY_MS, SECOND_MS, after } from "./time";
import type { UserStatus } from "./user";

// §4.6: sessions and their rotating refresh tokens.

export const REVOCATION_REASONS = [
  "logout",
  "revoke_all",
  "password_reset",
  "role_changed",
  "deactivated",
  "reactivated",
  "two_factor_changed",
  "tenant_suspended",
  "tenant_terminated",
  "token_reuse",
  "session_limit",
] as const;
export type RevocationReason = (typeof REVOCATION_REASONS)[number];

export const REFRESH_TOKEN_MS = 7 * DAY_MS;
export const SESSION_MAX_MS = 30 * DAY_MS;
export const REUSE_GRACE_MS = 10 * SECOND_MS;
export const MAX_LIVE_SESSIONS = 20;

export function sessionExpiry(signedInAt: Date): Date {
  return after(signedInAt, SESSION_MAX_MS);
}

/** Seven days from issue, never past the session's end. */
export function refreshTokenExpiry(issuedAt: Date, sessionExpiresAt: Date): Date {
  const idle = after(issuedAt, REFRESH_TOKEN_MS);
  return idle.getTime() < sessionExpiresAt.getTime() ? idle : sessionExpiresAt;
}

/** Not revoked and before its absolute expiry. Idle expiry is not considered. */
export function isSessionLive(
  session: { readonly revokedAt: Date | null; readonly absoluteExpiresAt: Date },
  now: Date,
): boolean {
  return session.revokedAt === null && now.getTime() < session.absoluteExpiresAt.getTime();
}

export interface RefreshFacts {
  readonly sessionRevokedAt: Date | null;
  readonly sessionExpiresAt: Date;
  readonly sessionLifecycleVersion: number;
  readonly tokenRotatedAt: Date | null;
  readonly tokenExpiresAt: Date;
  readonly userStatus: UserStatus;
  readonly tenantStatus: "active" | "suspended" | "terminated";
  readonly companyLifecycleVersion: number;
}

export type RefreshVerdict =
  | "rotate"
  /** A second tab: nothing is issued and nothing revoked. */
  | "superseded"
  /** A rotated token used again: revoke the session. */
  | "reused"
  | "ended"
  | "tenant_suspended"
  | "tenant_terminated";

/** UC2-02's checks, in its order, for a token that exists. */
export function judgeRefresh(facts: RefreshFacts, now: Date): RefreshVerdict {
  const time = now.getTime();
  if (facts.sessionRevokedAt !== null) return "ended";
  if (facts.tokenRotatedAt !== null) {
    return time - facts.tokenRotatedAt.getTime() <= REUSE_GRACE_MS ? "superseded" : "reused";
  }
  if (time >= facts.tokenExpiresAt.getTime() || time >= facts.sessionExpiresAt.getTime()) return "ended";
  if (facts.userStatus !== "active") return "ended";
  if (facts.tenantStatus !== "active") return `tenant_${facts.tenantStatus}`;
  return facts.sessionLifecycleVersion === facts.companyLifecycleVersion ? "rotate" : "ended";
}

/**
 * The session a new one must end: with 20 live, the one least recently refreshed, that is, whose
 * unrotated token was issued longest ago. Null below the cap.
 */
export function sessionEndedByCap(
  live: readonly { readonly sessionId: string; readonly tokenIssuedAt: Date }[],
): string | null {
  if (live.length < MAX_LIVE_SESSIONS) return null;
  return live.reduce((oldest, next) =>
    next.tokenIssuedAt.getTime() < oldest.tokenIssuedAt.getTime() ? next : oldest,
  ).sessionId;
}
