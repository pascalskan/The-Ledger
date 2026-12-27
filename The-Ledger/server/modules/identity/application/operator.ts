import { ForbiddenError, isScriptRuntimeContext, NotFoundError, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES } from "../domain/catalogue";
import { DisplayName } from "../domain/display-name";
import { EmailAddress } from "../domain/email-address";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { hostAccountName, operatorName, operatorReason } from "../domain/operator-text";
import type { UserRecord } from "../domain/records";
import {
  assertAwaitingInvitation,
  assertNotDeactivated,
  assertUnarchivedCeo,
  planArchive,
  planReplacement,
} from "../domain/user";
import { archiveAccount } from "./account-access";
import { countInvitation, insertInvitedUser, moveAddress, requestInvitation } from "./addresses";
import { sha256, userIdOf, type CoreDependencies } from "./context";
import { clearTwoFactor } from "./reset-two-factor";

// The system operator's use cases (§5.8). Each runs in the script's own unit, so every refusal
// is thrown and nothing of it is kept.

/** Who ran the script. It goes into the audit metadata only. */
export interface PlatformAdminRecord {
  readonly operator: string;
  readonly hostAccount: string;
  readonly scriptRunId: string;
  readonly command: string;
  readonly reason?: string;
}

/** Only a script runtime's own context: the brand cannot be imitated. */
export function assertOperatorContext(uow: UnitOfWork): void {
  const { actor, causation } = uow.context;
  if (actor.kind !== "system" || causation !== null || !isScriptRuntimeContext(uow.context)) throw new ForbiddenError();
}

/** The authority, then the metadata, rebuilt field by field: no writing command without it. */
function operatorMetadata(uow: UnitOfWork, record: PlatformAdminRecord) {
  assertOperatorContext(uow);
  const needed = (value: unknown): string => {
    if (typeof value !== "string" || value === "") {
      throw new InvalidValueError("platformAdmin", "required", "Say who is running this command.");
    }
    return value;
  };
  const { operator, reason } = checkOperatorInput({ operator: needed(record?.operator), reason: record?.reason });
  return {
    platformAdmin: {
      operator,
      hostAccount: hostAccountName(record.hostAccount),
      scriptRunId: needed(record.scriptRunId),
      command: needed(record.command),
      ...(reason === undefined ? {} : { reason }),
    },
  };
}

/** Refuses a bad operator name or reason before the script asks for anything. */
export function checkOperatorInput(input: { readonly operator: unknown; readonly reason?: unknown }) {
  return {
    operator: operatorName(input.operator),
    reason: input.reason === undefined ? undefined : operatorReason(input.reason),
  };
}

/** The same for an address on its own. */
export function checkAddress(email: string): void {
  new EmailAddress(email);
}

export class CompanyNotFoundError extends NotFoundError {
  constructor() {
    super("The company was not found.");
  }
}

const USER_NOT_FOUND = "The user was not found.";

/** The tenant module does not export its error, so it is known by its name. */
async function findCompany(deps: CoreDependencies, uow: UnitOfWork) {
  try {
    return await deps.tenant(uow);
  } catch (error) {
    if (error instanceof Error && error.name === "TenantNotFoundError") throw new CompanyNotFoundError();
    throw error;
  }
}

async function assertActiveCompany(deps: CoreDependencies, uow: UnitOfWork): Promise<void> {
  const { status } = await findCompany(deps, uow);
  if (status === "suspended") throw new RefusedError("TENANT_SUSPENDED");
  if (status === "terminated") throw new RefusedError("TENANT_TERMINATED");
}

async function lockedUser(deps: CoreDependencies, uow: UnitOfWork, userId: string): Promise<UserRecord> {
  await deps.users.lockUsers(uow, [userId]);
  const user = await deps.users.findUser(uow, userId);
  if (user === null) throw new NotFoundError(USER_NOT_FOUND);
  return user;
}

export interface NewCeoInput {
  readonly name: string;
  readonly email: string;
  readonly platformAdmin: PlatformAdminRecord;
}

/** Refuses bad input before the script opens anything. */
export function checkFirstCeoInput(input: { readonly name: string; readonly email: string }) {
  return { displayName: new DisplayName(input.name), email: new EmailAddress(input.email) };
}

/** UC2-15. */
export async function createInitialCeo(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: NewCeoInput,
): Promise<{ readonly userId: string }> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  const values = checkFirstCeoInput(input);
  await assertActiveCompany(deps, uow);
  await deps.users.lockGuard(uow);
  if ((await deps.users.listCeos(uow)).some((ceo) => ceo.status !== "deactivated")) {
    throw new RefusedError("CEO_EXISTS");
  }
  const userId = await insertInvitedUser(deps, uow, { ...values, role: "ceo", createdBy: null }, { counted: false, metadata });
  return { userId };
}

/**
 * UC2-22. With `replaceUserId`, that CEO is archived first, the last active one included: the new
 * CEO is made in the same transaction, which is the one case the database allows.
 */
export async function createRecoveryCeo(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: NewCeoInput & { readonly replaceUserId?: string },
): Promise<{ readonly userId: string; readonly replacedUserId?: string }> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  const values = checkFirstCeoInput(input);
  await assertActiveCompany(deps, uow);
  const replaced = input.replaceUserId === undefined ? null : userIdOf(input.replaceUserId, USER_NOT_FOUND);
  await deps.users.lockGuard(uow);
  if (replaced !== null) {
    const target = await lockedUser(deps, uow, replaced);
    const { releaseAddress } = planReplacement(target);
    // The address stays with an account that was used. Left to the insert, the refusal would be
    // "reactivate that account", of an account this unit only archived and now rolls back.
    if (!releaseAddress && values.email.value === target.email) throw new RefusedError("ADDRESS_IN_USE");
    await archiveAccount(deps, uow, target, releaseAddress, await deps.users.readNow(uow), metadata);
  }
  const userId = await insertInvitedUser(deps, uow, { ...values, role: "ceo", createdBy: null }, {
    counted: false,
    metadata: replaced === null ? metadata : { ...metadata, replacedUserId: replaced },
  });
  return { userId, ...(replaced === null ? {} : { replacedUserId: replaced }) };
}

export interface OperatorTarget {
  readonly userId: string;
  readonly platformAdmin: PlatformAdminRecord;
}

/** UC2-23. Any company status; the last active CEO stays. */
export async function deactivateUserByOperator(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: OperatorTarget,
): Promise<{ readonly changed: boolean }> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  await findCompany(deps, uow);
  const id = userIdOf(input.userId, USER_NOT_FOUND);
  // Read first: the guard's row is made on first use.
  if ((await deps.users.findUser(uow, id)) === null) throw new NotFoundError(USER_NOT_FOUND);
  await deps.users.lockGuard(uow);
  const target = await lockedUser(deps, uow, id);
  const plan = planArchive(target, await deps.users.countOtherActiveCeos(uow, id));
  if (!plan.changed) return { changed: false };
  await archiveAccount(deps, uow, target, plan.releaseAddress, await deps.users.readNow(uow), metadata);
  return { changed: true };
}

/** UC2-16. A corrected address gets a new invitation, and the old links die. */
export async function correctInvitedAddress(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: OperatorTarget & { readonly email: string },
): Promise<void> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  const email = new EmailAddress(input.email);
  await assertActiveCompany(deps, uow);
  const id = userIdOf(input.userId, USER_NOT_FOUND);
  const target = await lockedUser(deps, uow, id);
  assertAwaitingInvitation(target);
  await deps.links.supersedeLinks(uow, id, "all", await deps.users.readNow(uow));
  if (email.value !== target.email) {
    await moveAddress(deps, uow, { userId: id, previousEmail: target.email, newEmail: email, changedBy: null });
  }
  await requestInvitation(uow, id);
  await uow.audit.append({
    entryType: AUDIT_TYPES.userAddressCorrected,
    sourceObjectType: "User",
    sourceObjectId: id,
    metadata,
  });
}

/** `resend-invitation`: counted in the same row as a CEO's resend. */
export async function resendInvitationByOperator(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: OperatorTarget,
): Promise<void> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  await assertActiveCompany(deps, uow);
  const id = userIdOf(input.userId, USER_NOT_FOUND);
  const target = await lockedUser(deps, uow, id);
  assertAwaitingInvitation(target);
  await countInvitation(deps, uow, target.email);
  await requestInvitation(uow, id);
  await uow.audit.append({
    entryType: AUDIT_TYPES.userInvitationRequested,
    sourceObjectType: "User",
    sourceObjectId: id,
    metadata,
  });
}

/** UC2-17. */
export async function listCeos(deps: CoreDependencies, uow: UnitOfWork) {
  assertOperatorContext(uow);
  await findCompany(deps, uow);
  return deps.users.listCeos(uow);
}

/** UC2-18. */
export async function clearSignInBlock(deps: CoreDependencies, uow: UnitOfWork, input: OperatorTarget): Promise<void> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  await findCompany(deps, uow);
  const id = userIdOf(input.userId, USER_NOT_FOUND);
  const target = await lockedUser(deps, uow, id);
  assertNotDeactivated(target);
  const now = await deps.users.readNow(uow);
  await deps.attempts.clearCounters(uow.tx, sha256(target.email), ["sign_in", "reset", "invitation", "two_factor"], now);
  if ((await deps.credentials.lockCredential(uow, id)) !== null) {
    await deps.credentials.clearReentry(uow, id, now);
    await deps.credentials.clearEmailRecords(uow, id);
  }
  await uow.audit.append({ entryType: AUDIT_TYPES.signInBlockCleared, sourceObjectType: "User", sourceObjectId: id, metadata });
}

/** UC2-35. A CEO's own reset is the operator's: any company status. */
export async function resetTwoFactorByOperator(
  deps: CoreDependencies,
  uow: UnitOfWork,
  input: OperatorTarget,
): Promise<{ readonly changed: boolean }> {
  const metadata = operatorMetadata(uow, input.platformAdmin);
  await findCompany(deps, uow);
  const id = userIdOf(input.userId, USER_NOT_FOUND);
  const target = await lockedUser(deps, uow, id);
  assertUnarchivedCeo(target);
  return { changed: await clearTwoFactor(deps, uow, id, false, metadata) };
}

/** UC2-36. Ids only, for replacing the key (§5.11). */
export async function countTwoFactorKeys(deps: CoreDependencies, uow: UnitOfWork) {
  assertOperatorContext(uow);
  await findCompany(deps, uow);
  const users = new Map<string, Set<string>>();
  for (const { userId, keyId } of await deps.twoFactor.listKeyUses(uow)) {
    users.set(keyId, (users.get(keyId) ?? new Set()).add(userId));
  }
  return {
    keys: [...users]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([keyId, ids]) => ({ keyId, users: ids.size, userIds: [...ids].sort() })),
  };
}
