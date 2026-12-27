import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import type { DisplayName } from "../domain/display-name";
import type { EmailAddress } from "../domain/email-address";
import { RefusedError } from "../domain/errors";
import { countLinkRequest } from "../domain/link-limits";
import { secondsUntil } from "../domain/time";
import type { DoctrineRole } from "../domain/user";
import { sha256, type CoreDependencies, type IdentityDependencies } from "./context";

// Addresses, new users and invitations, shared by the CEO's use cases and the script's. Every
// refusal here is thrown, so that the rows already written in the unit are rolled back.

/** Always throws: the address is held by someone other than the user it is wanted for. */
async function refuseAddress(deps: CoreDependencies, uow: UnitOfWork, email: EmailAddress): Promise<never> {
  const holder = await deps.users.findAddressHolder(uow, email);
  // Null: held in another company, which is not said.
  if (holder?.archived === true) throw new RefusedError("ADDRESS_ARCHIVED", { userId: holder.userId });
  throw new RefusedError("ADDRESS_IN_USE");
}

const isUniqueViolation = (error: unknown): boolean => {
  for (let current = error; typeof current === "object" && current !== null; current = (current as Error).cause) {
    if ((current as { code?: unknown }).code === "23505") return true;
  }
  return false;
};

/** An UPDATE has no ON CONFLICT clause, so it checks first (§5.2). */
export async function moveAddress(
  deps: CoreDependencies,
  uow: UnitOfWork,
  change: { userId: string; previousEmail: string; newEmail: EmailAddress; changedBy: string | null },
): Promise<void> {
  const holder = await deps.users.findAddressHolder(uow, change.newEmail);
  const elsewhere = holder === null && (await deps.users.findAccountByEmail(uow.tx, change.newEmail)) !== null;
  if ((holder !== null && holder.userId !== change.userId) || elsewhere) {
    await refuseAddress(deps, uow, change.newEmail);
  }
  try {
    await deps.users.changeAddress(uow, change.userId, change.newEmail);
  } catch (error) {
    // Lost a race for the address. The transaction is over: nothing more is sent on it.
    if (isUniqueViolation(error)) throw new RefusedError("ADDRESS_IN_USE");
    throw error;
  }
  await deps.users.insertAddressChange(uow, change);
}

/** One in five minutes and five a day, per address (§5.6). Over it nothing is written. */
export async function countInvitation(deps: CoreDependencies, uow: UnitOfWork, email: string): Promise<void> {
  const hash = sha256(email);
  const current = await deps.attempts.lockLinkCounter(uow.tx, hash, "invitation");
  const now = await deps.users.readNow(uow);
  const decision = countLinkRequest(current, now);
  if (!decision.allowed) {
    throw new RefusedError("INVITATION_LIMIT", { retryAfterSeconds: secondsUntil(decision.retryAt, now) });
  }
  await deps.attempts.saveLinkCounter(uow.tx, hash, "invitation", decision.counter);
}

/** §6.4's line for a refused invitation or account, written once the unit has rolled back. */
export async function noteInvitationLimit<T>(deps: IdentityDependencies, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof RefusedError && (error.code === "INVITATION_LIMIT" || error.code === "ACCOUNT_LIMIT")) {
      deps.limitedLog("link_limit_reached");
    }
    throw error;
  }
}

export async function requestInvitation(uow: UnitOfWork, userId: string): Promise<void> {
  await uow.events.record({
    eventType: EVENT_TYPES.passwordLinkRequested,
    sourceObjectType: "User",
    sourceObjectId: userId,
    payload: { userId, purpose: "invitation" },
  });
}

export type AuditMetadata = NonNullable<Parameters<UnitOfWork["audit"]["append"]>[0]["metadata"]>;

/** UC2-09, UC2-15 and UC2-22. */
export async function insertInvitedUser(
  deps: CoreDependencies,
  uow: UnitOfWork,
  user: {
    displayName: DisplayName;
    email: EmailAddress;
    role: DoctrineRole;
    createdBy: string | null;
  },
  extra: { readonly counted: boolean; readonly metadata?: AuditMetadata },
): Promise<string> {
  const userId = await deps.users.insertUser(uow, { displayName: user.displayName, createdBy: user.createdBy });
  await deps.users.insertRole(uow, userId, user.role);
  if (!(await deps.users.insertAddress(uow, userId, user.email))) await refuseAddress(deps, uow, user.email);
  // The script's creations are not counted (UC2-09).
  if (extra.counted) await countInvitation(deps, uow, user.email.value);
  await uow.audit.append({
    entryType: AUDIT_TYPES.userCreated,
    sourceObjectType: "User",
    sourceObjectId: userId,
    newValue: { role: user.role, status: "invited" },
    ...(extra.metadata === undefined ? {} : { metadata: extra.metadata }),
  });
  await uow.events.record({
    eventType: EVENT_TYPES.userCreated,
    sourceObjectType: "User",
    sourceObjectId: userId,
    payload: { userId, role: user.role },
  });
  await requestInvitation(uow, userId);
  return userId;
}
