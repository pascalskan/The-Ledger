import { MAX_LIMIT, type UnitOfWork } from "../../../platform";
import { InvalidValueError } from "../domain/errors";
import type { ActiveUser, NamedUser, UserContextRecord } from "../domain/records";
import type { UserRepository } from "../domain/repositories";
import { parseRole, type DoctrineRole } from "../domain/user";
import { actorOf, type CoreDependencies } from "./context";

// What other modules may ask about users (§4.10), in their own unit and for its company only.
// Names are never logged, or put into an event or an audit entry (INV2-5); no address leaves.

type Directory = Pick<CoreDependencies, "users">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id that is not one is an unknown user: left out, never a failed statement. */
const ids = (userIds: readonly string[]) => userIds.filter((id) => UUID.test(id));

export async function getUserContext(
  deps: Directory,
  uow: UnitOfWork,
  userId: string,
): Promise<UserContextRecord | null> {
  const [found] = await deps.users.readContexts(uow, ids([userId]));
  return found ?? null;
}

export async function getUserContexts(
  deps: Directory,
  uow: UnitOfWork,
  userIds: readonly string[],
): Promise<UserContextRecord[]> {
  if (userIds.length > MAX_LIMIT) {
    throw new InvalidValueError("userIds", "too_long", "Ask for fewer users at a time.");
  }
  return deps.users.readContexts(uow, ids(userIds));
}

/** Whatever their status, so that past work keeps a name. */
export function getDisplayNames(deps: Directory, uow: UnitOfWork, userIds: readonly string[]): Promise<NamedUser[]> {
  return deps.users.readNames(uow, ids(userIds));
}

export interface ActiveUserQuery {
  readonly roles: readonly DoctrineRole[];
  /** Absent for the first page. */
  readonly afterUserId?: string;
  readonly limit: number;
}

/** For choosing a worker or a project manager. A page shorter than the limit applied is the last. */
export async function listActiveUsers(
  deps: Directory,
  uow: UnitOfWork,
  { roles, afterUserId, limit }: ActiveUserQuery,
): Promise<ActiveUser[]> {
  actorOf(uow.context);
  if (roles.length === 0) throw new InvalidValueError("roles", "required", "Choose a role.");
  if (!Number.isInteger(limit) || limit < 1) {
    throw new InvalidValueError("limit", "format", "The limit must be a whole number of at least 1.");
  }
  if (afterUserId !== undefined && !UUID.test(afterUserId)) {
    throw new InvalidValueError("afterUserId", "format", "The user is not valid.");
  }
  return deps.users.listActiveUsers(uow, roles.map(parseRole), afterUserId ?? null, Math.min(limit, MAX_LIMIT));
}
