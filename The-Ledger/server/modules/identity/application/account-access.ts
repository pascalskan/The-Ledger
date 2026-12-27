import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import type { UserRecord } from "../domain/records";
import type { RevocationReason } from "../domain/session";
import type { AuditMetadata } from "./addresses";
import type { CoreDependencies } from "./context";

// What ends a person's way in (§4.14), in the lock order of §5.4: the access rows, then whatever
// the use case does with the address, then the credential. The caller holds the user's lock.

export async function endAccess(
  deps: CoreDependencies,
  uow: UnitOfWork,
  userId: string,
  reason: RevocationReason,
  now: Date,
): Promise<{ readonly revokedSessions: number }> {
  if ((await deps.twoFactor.lockAuthenticator(uow, userId)) !== null) {
    await deps.twoFactor.clearAuthenticator(uow, userId, now);
  }
  const revokedSessions = await deps.sessions.revokeUserSessions(uow, userId, reason, now);
  await deps.links.supersedeLinks(uow, userId, "all", now);
  await deps.twoFactor.endUserChallenges(uow, userId, now);
  await deps.twoFactor.revokeRecoveryCodes(uow, userId, now);
  return { revokedSessions };
}

/** `changes_held_until` stays: it is on the authenticator and is not cleared. */
export async function clearCredential(deps: CoreDependencies, uow: UnitOfWork, userId: string, now: Date): Promise<void> {
  if ((await deps.credentials.lockCredential(uow, userId)) === null) return;
  await deps.credentials.clearPassword(uow, userId);
  await deps.credentials.clearReentry(uow, userId, now);
  await deps.credentials.clearEmailRecords(uow, userId);
}

export async function recordSessionsRevoked(
  uow: UnitOfWork,
  userId: string,
  reason: RevocationReason,
  count: number,
  /** The one session that ended, where it was one in particular. */
  sessionId: string | null = null,
): Promise<void> {
  if (count === 0) return;
  await uow.events.record({
    eventType: EVENT_TYPES.sessionRevoked,
    sourceObjectType: "User",
    sourceObjectId: userId,
    payload: { userId, sessionId, reason, count },
  });
}

/**
 * Archiving (UC2-13, UC2-22, UC2-23): sign-in ends and nothing else changes. The address is freed
 * only for an invitation that was never accepted.
 */
export async function archiveAccount(
  deps: CoreDependencies,
  uow: UnitOfWork,
  target: UserRecord,
  releaseAddress: boolean,
  now: Date,
  metadata: AuditMetadata = {},
): Promise<void> {
  const { userId } = target;
  await deps.users.deactivateUser(uow, userId, now);
  const { revokedSessions } = await endAccess(deps, uow, userId, "deactivated", now);
  if (releaseAddress) await deps.users.releaseAddress(uow, userId, now);
  await clearCredential(deps, uow, userId, now);
  await uow.audit.append({
    entryType: AUDIT_TYPES.userDeactivated,
    sourceObjectType: "User",
    sourceObjectId: userId,
    previousValue: { status: target.status },
    newValue: { status: "deactivated" },
    metadata: { ...metadata, revokedSessions, addressHeld: !releaseAddress },
  });
  await uow.events.record({
    eventType: EVENT_TYPES.userDeactivated,
    sourceObjectType: "User",
    sourceObjectId: userId,
    payload: { userId },
  });
  await recordSessionsRevoked(uow, userId, "deactivated", revokedSessions);
}
