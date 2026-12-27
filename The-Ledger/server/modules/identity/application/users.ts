import { z } from "zod";
import { buildPage, decodeCursor, NotFoundError, parsePageQuery, type ExecutionContext, type Page, type UnitOfWork } from "../../../platform";
import { ACCOUNT_WINDOW_MS, ACCOUNTS_A_WINDOW } from "../domain/account-limit";
import { AUDIT_TYPES } from "../domain/catalogue";
import { DisplayName } from "../domain/display-name";
import { EmailAddress } from "../domain/email-address";
import { RefusedError } from "../domain/errors";
import type { UserPosition, UserRecord } from "../domain/records";
import { isTwoFactorEnabled, needsPasswordAndCode } from "../domain/second-factor";
import { secondsUntil } from "../domain/time";
import { assertAwaitingInvitation, canReactivate, parseRole, type DoctrineRole, type UserStatus } from "../domain/user";
import { countInvitation, insertInvitedUser, requestInvitation } from "./addresses";
import { activeCeo, ceoOf, noteInvitationLimit } from "./ceo";
import { actorOf, userIdOf, type ApiRequest, type IdentityDependencies } from "./context";
import { createUserFields, fieldsOf } from "./inputs";
import { confirmProof, proveAgain, type Proof } from "./password-again";

// UC2-08 to UC2-11 and UC2-14: the company's users as their CEO sees them, and a new one.

export interface UserView {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: DoctrineRole;
  readonly status: UserStatus;
  readonly createdAt: Date;
  readonly activatedAt: Date | null;
  readonly deactivatedAt: Date | null;
  readonly twoFactorEnabled: boolean;
  readonly canReactivate: boolean;
}

export const view = (user: UserRecord): UserView => ({
  userId: user.userId,
  displayName: user.displayName,
  email: user.email,
  role: user.role,
  status: user.status,
  createdAt: user.createdAt,
  activatedAt: user.activatedAt,
  deactivatedAt: user.deactivatedAt,
  twoFactorEnabled: isTwoFactorEnabled(user.role, user.confirmedAt !== null),
  canReactivate: canReactivate(user),
});

/** A unit in which the acting user has been read and is still an active CEO. */
function asCeo<T>(
  deps: IdentityDependencies,
  context: ExecutionContext,
  work: (uow: UnitOfWork) => Promise<T>,
): Promise<T> {
  const actor = ceoOf(context);
  return deps.run(context, async (uow) => {
    activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    return work(uow);
  });
}

export async function getUser(deps: IdentityDependencies, context: ExecutionContext, userId: unknown) {
  ceoOf(context);
  const id = userIdOf(userId);
  return asCeo(deps, context, async (uow) => {
    const user = await deps.users.findUser(uow, id);
    if (user === null) throw new NotFoundError();
    const addressHistory = await deps.users.listAddressChanges(uow, id);
    return { ...view(user), addressHistory };
  });
}

// The position is the database's own text of `created_at`, microseconds and offset kept. It is
// checked to be a real time before it is cast.
const TIME = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(\.\d{1,6})?[+-](0\d|1[0-4])(:[0-5]\d)?$/;

function isDatabaseTime(value: string): boolean {
  const match = TIME.exec(value);
  if (match === null) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    year >= 1970 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

const cursorSchema = z.strictObject({
  createdAt: z.string().max(40).refine(isDatabaseTime),
  userId: z.string().uuid(),
});

export async function listUsers(
  deps: IdentityDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<UserView>> {
  ceoOf(context);
  const { limit, cursor } = parsePageQuery(query);
  let after: UserPosition | null = null;
  if (cursor !== undefined) {
    const key = decodeCursor(cursor, cursorSchema);
    after = { position: key.createdAt, userId: key.userId };
  }
  const rows = await asCeo(deps, context, (uow) => deps.users.listUsers(uow, after, limit + 1));
  const page = buildPage(rows, limit, (row) => ({ createdAt: row.position, userId: row.userId }));
  return { data: page.data.map(view), pagination: page.pagination };
}

export async function getOwnContext(deps: IdentityDependencies, context: ExecutionContext) {
  const actor = actorOf(context);
  return deps.run(context, async (uow) => {
    const user = await deps.users.findUser(uow, actor.userId);
    // Archived between the platform's check and this read.
    if (user === null || user.status !== "active") throw new RefusedError("UNAUTHENTICATED");
    return {
      userId: user.userId,
      companyId: context.companyId as string,
      role: user.role,
      displayName: user.displayName,
      twoFactorEnabled: isTwoFactorEnabled(user.role, user.confirmedAt !== null),
    };
  });
}

/** Two CEOs at the same moment may pass it by one or two, which §5.7 accepts: no lock is taken. */
async function assertAccountLimit(deps: IdentityDependencies, uow: UnitOfWork): Promise<void> {
  const now = await deps.users.readNow(uow);
  const since = new Date(now.getTime() - ACCOUNT_WINDOW_MS);
  const oldest = await deps.users.readNthNewestCreation(uow, since, ACCOUNTS_A_WINDOW);
  if (oldest === null) return;
  const retryAt = new Date(oldest.getTime() + ACCOUNT_WINDOW_MS);
  throw new RefusedError("ACCOUNT_LIMIT", { retryAfterSeconds: secondsUntil(retryAt, now) });
}

/** UC2-09. A new CEO needs the acting CEO's password and code (§4.12). */
export async function createUser(
  deps: IdentityDependencies,
  req: ApiRequest,
  context: ExecutionContext,
  body: unknown,
): Promise<UserView> {
  const actor = ceoOf(context);
  const input = fieldsOf(createUserFields, body);
  const user = {
    displayName: new DisplayName(input.displayName),
    email: new EmailAddress(input.email),
    role: parseRole(input.role),
    createdBy: actor.userId,
  };
  let proof: Proof | null = null;
  if (needsPasswordAndCode({ kind: "create_user", role: user.role })) {
    const facts = await asCeo(deps, context, async (uow) =>
      activeCeo(await deps.users.readSignInFacts(uow, actor.userId)),
    );
    const given = { currentPassword: input.currentPassword, code: input.code };
    proof = await proveAgain(deps, req, context, { userId: actor.userId, facts }, given, {
      held: true,
      recovery: false,
    });
  }
  return noteInvitationLimit(
    deps,
    deps.run(context, async (uow) => {
      await deps.users.lockUsers(uow, [actor.userId]);
      const own = activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
      if (proof !== null) await confirmProof(deps, uow, proof, own, { held: true });
      await assertAccountLimit(deps, uow);
      const userId = await insertInvitedUser(deps, uow, user, { counted: true });
      const made = await deps.users.findUser(uow, userId);
      if (made === null) throw new Error("A user just made cannot be read");
      return view(made);
    }),
  );
}

/** UC2-14. */
export async function resendInvitation(
  deps: IdentityDependencies,
  context: ExecutionContext,
  userId: unknown,
): Promise<void> {
  const actor = ceoOf(context);
  const id = userIdOf(userId);
  const resent = deps.run(context, async (uow) => {
    await deps.users.lockUsers(uow, [actor.userId, id]);
    activeCeo(await deps.users.readSignInFacts(uow, actor.userId));
    const target = await deps.users.findUser(uow, id);
    if (target === null) throw new NotFoundError();
    assertAwaitingInvitation(target);
    await countInvitation(deps, uow, target.email);
    await requestInvitation(uow, id);
    await uow.audit.append({ entryType: AUDIT_TYPES.userInvitationRequested, sourceObjectType: "User", sourceObjectId: id });
  });
  await noteInvitationLimit(deps, resent);
}
