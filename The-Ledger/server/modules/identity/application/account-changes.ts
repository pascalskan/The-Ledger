import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { EmailAddress } from "../domain/email-address";
import { RefusedError } from "../domain/errors";
import type { SignInFacts, UserRecord } from "../domain/records";
import { needsPasswordAndCode } from "../domain/second-factor";
import { parseRole, planArchive, planRoleChange, statusAfterReactivation } from "../domain/user";
import { archiveAccount, clearCredential, endAccess, recordSessionsRevoked } from "./account-access";
import { countInvitation, moveAddress, noteInvitationLimit, requestInvitation } from "./addresses";
import { activeCeo, ceoOf } from "./ceo";
import { userIdOf, type ApiRequest, type IdentityDependencies } from "./context";
import { changeRoleFields, fieldsOf, proofFields, reactivateFields, type ProofFields } from "./inputs";
import { confirmProof, proveAgain, type Proof } from "./password-again";
import type { ArchivedEquipment, ArchivedWork, PortList } from "./ports";
import { view, type UserView } from "./users";

// Each change answers with the user as it left them, read in the same unit: a CEO may change their
// own account, after which they could not read it.
// UC2-12, UC2-13, UC2-26 and UC2-27: what a CEO changes about an existing account. None of them
// touches anyone's jobs, assignments or rates: archiving ends sign-in only (§4.14).

const theTarget = async (deps: IdentityDependencies, uow: UnitOfWork, userId: string): Promise<UserRecord> => {
  const target = await deps.users.findUser(uow, userId);
  if (target === null) throw new NotFoundError();
  return target;
};

/** §4.12 step 1: the answers that need no password, and the actor's facts, with no lock. */
function prepare<T>(
  deps: IdentityDependencies,
  context: ExecutionContext,
  userId: string,
  decide: (uow: UnitOfWork, target: UserRecord) => Promise<T>,
): Promise<{ readonly facts: SignInFacts; readonly value: T }> {
  const actor = ceoOf(context);
  return deps.run(context, async (uow) => {
    const facts = activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    return { facts, value: await decide(uow, await theTarget(deps, uow, userId)) };
  });
}

const prove = (
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  facts: SignInFacts,
  input: ProofFields,
) =>
  proveAgain(deps, req, context, { userId: ceoOf(context).userId, facts }, input, { held: true, recovery: false });

/** The use case's unit: the guard, both user rows in one statement, then the actor and the target read again. */
function locked<T>(
  deps: IdentityDependencies,
  context: ExecutionContext,
  userId: string,
  work: (uow: UnitOfWork, own: SignInFacts, target: UserRecord) => Promise<T>,
): Promise<T> {
  const actor = ceoOf(context);
  return deps.run(context, async (uow) => {
    await deps.users.lockGuard(uow);
    await deps.users.lockUsers(uow, [actor.userId, userId]);
    const own = activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    return work(uow, own, await theTarget(deps, uow, userId));
  });
}

type Changed = { readonly changed: boolean; readonly user: UserView };

/** UC2-12. */
export async function changeRole(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  userId: unknown,
  body: unknown,
): Promise<Changed> {
  ceoOf(context);
  const id = userIdOf(userId);
  const input = fieldsOf(changeRoleFields, body);
  const role = parseRole(input.role);
  const planned = async (uow: UnitOfWork, target: UserRecord) =>
    planRoleChange(target, role, await deps.users.countOtherActiveCeos(uow, id));

  const before = await prepare(deps, context, id, async (uow, target) => ({
    plan: await planned(uow, target),
    user: view(target),
  }));
  if (!before.value.plan.changed) return { changed: false, user: before.value.user };
  const proof = await prove(deps, req, context, before.facts, {
    currentPassword: input.currentPassword,
    code: input.code,
  });
  return locked(deps, context, id, async (uow, own, target) => {
    if (!(await planned(uow, target)).changed) return { changed: false, user: view(target) };
    await confirmProof(deps, uow, proof, own, { held: true });
    await deps.users.saveRole(uow, id, role);
    const now = await deps.users.readNow(uow);
    // The authenticator is kept whatever the new role (§4.13).
    const revokedSessions = await deps.sessions.revokeUserSessions(uow, id, "role_changed", now);
    await deps.twoFactor.endUserChallenges(uow, id, now);
    await uow.audit.append({
      entryType: AUDIT_TYPES.userRoleChanged,
      sourceObjectType: "User",
      sourceObjectId: id,
      previousValue: { role: target.role },
      newValue: { role },
      metadata: { revokedSessions },
    });
    await uow.events.record({
      eventType: EVENT_TYPES.userRoleChanged,
      sourceObjectType: "User",
      sourceObjectId: id,
      payload: { userId: id, previousRole: target.role, newRole: role },
    });
    await recordSessionsRevoked(uow, id, "role_changed", revokedSessions);
    return { changed: true, user: view(await theTarget(deps, uow, id)) };
  });
}

/** UC2-13. The body is needed only for a CEO target. */
export async function deactivateUser(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  userId: unknown,
  body: unknown,
): Promise<Changed> {
  ceoOf(context);
  const id = userIdOf(userId);
  const input = fieldsOf(proofFields.omit({ recoveryCode: true }), body ?? {});
  const planned = async (uow: UnitOfWork, target: UserRecord) => ({
    ...planArchive(target, await deps.users.countOtherActiveCeos(uow, id)),
    needsProof: needsPasswordAndCode({ kind: "archive", targetRole: target.role }),
  });

  const before = await prepare(deps, context, id, async (uow, target) => ({
    plan: await planned(uow, target),
    user: view(target),
  }));
  if (!before.value.plan.changed) return { changed: false, user: before.value.user };
  const proof: Proof | null = before.value.plan.needsProof
    ? await prove(deps, req, context, before.facts, input)
    : null;
  return locked(deps, context, id, async (uow, own, target) => {
    const plan = await planned(uow, target);
    if (!plan.changed) return { changed: false, user: view(target) };
    // The target may have become a CEO since step 1: then nothing is done without the proof.
    if (proof !== null) await confirmProof(deps, uow, proof, own, { held: true });
    else if (plan.needsProof) throw new RefusedError("PASSWORD_REQUIRED");
    await archiveAccount(deps, uow, target, plan.releaseAddress, await deps.users.readNow(uow));
    return { changed: true, user: view(await theTarget(deps, uow, id)) };
  });
}

/** UC2-26. The account becomes `invited`: nothing from before the archive works again. */
export async function reactivateUser(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  userId: unknown,
  body: unknown,
): Promise<UserView> {
  const actor = ceoOf(context);
  const id = userIdOf(userId);
  const input = fieldsOf(reactivateFields, body);
  const role = parseRole(input.role);
  const email = input.email === undefined ? null : new EmailAddress(input.email);

  const before = await prepare(deps, context, id, async (_uow, target) => statusAfterReactivation(target));
  const proof = await prove(deps, req, context, before.facts, {
    currentPassword: input.currentPassword,
    code: input.code,
  });
  const reactivated = locked(deps, context, id, async (uow, own, target) => {
    const status = statusAfterReactivation(target);
    await confirmProof(deps, uow, proof, own, { held: true });
    await deps.users.reactivateUser(uow, id);
    if (target.role !== role) await deps.users.saveRole(uow, id, role);
    const now = await deps.users.readNow(uow);
    await endAccess(deps, uow, id, "reactivated", now);
    const addressChanged = email !== null && email.value !== target.email;
    if (addressChanged) {
      await moveAddress(deps, uow, { userId: id, previousEmail: target.email, newEmail: email, changedBy: actor.userId });
    }
    await countInvitation(deps, uow, addressChanged ? email.value : target.email);
    await clearCredential(deps, uow, id, now);
    await uow.audit.append({
      entryType: AUDIT_TYPES.userReactivated,
      sourceObjectType: "User",
      sourceObjectId: id,
      previousValue: { role: target.role, status: target.status },
      newValue: { role, status },
      metadata: { addressChanged },
    });
    await uow.events.record({
      eventType: EVENT_TYPES.userReactivated,
      sourceObjectType: "User",
      sourceObjectId: id,
      payload: { userId: id, role },
    });
    await requestInvitation(uow, id);
    return view(await theTarget(deps, uow, id));
  });
  return noteInvitationLimit(deps, reactivated);
}

const PORT_LIST_MAX = 200;

/** Each entry is rebuilt from the fields named, so a provider cannot add one to the answer. */
function capped<T, R>(list: PortList<T>, pick: (item: T) => R) {
  return {
    items: list.items.slice(0, PORT_LIST_MAX).map(pick),
    truncated: list.truncated || list.items.length > PORT_LIST_MAX,
  };
}

const workAnswer = ({ profile, assignments, managedJobs, managedSites, openShift }: ArchivedWork) => ({
  available: true as const,
  profile:
    profile === null
      ? null
      : { type: profile.type, classification: profile.classification, baseRate: profile.baseRate },
  assignments: capped(assignments, (a) => ({
    assignmentId: a.assignmentId,
    jobId: a.jobId,
    jobName: a.jobName,
    jobStatus: a.jobStatus,
    overrideRate: a.overrideRate,
  })),
  managedJobs: capped(managedJobs, (job) => ({ jobId: job.jobId, name: job.name, status: job.status })),
  managedSites: capped(managedSites, (site) => ({ siteId: site.siteId, name: site.name })),
  openShift: openShift === null ? null : { shiftId: openShift.shiftId, startedAt: openShift.startedAt },
});

const equipmentAnswer = ({ assetAssignments, vans }: ArchivedEquipment) => ({
  available: true as const,
  assetAssignments: capped(assetAssignments, (a) => ({
    assignmentId: a.assignmentId,
    assetId: a.assetId,
    name: a.name,
  })),
  vans: capped(vans, (van) => ({ locationId: van.locationId, name: van.name })),
});

/** UC2-27. No write and no audit entry: the answer can hold pay rates. */
export async function getReactivationCheck(deps: IdentityDependencies, context: ExecutionContext, userId: unknown) {
  ceoOf(context);
  const id = userIdOf(userId);
  const { value } = await prepare(deps, context, id, async (uow, target) => {
    statusAfterReactivation(target);
    const work = await deps.archivedWork?.describe(uow, id);
    const equipment = await deps.archivedEquipment?.describe(uow, id);
    return {
      role: target.role,
      email: target.email,
      work: work === undefined ? { available: false as const } : workAnswer(work),
      equipment: equipment === undefined ? { available: false as const } : equipmentAnswer(equipment),
    };
  });
  return value;
}
