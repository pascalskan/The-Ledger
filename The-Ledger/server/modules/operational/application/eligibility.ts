import { NotFoundError, type UnitOfWork } from "../../../platform";
import { RefusedError } from "../domain/errors";
import type { UserId } from "../domain/ids";
import { isEligibleManager } from "../domain/job";
import type { Directory } from "./context";
import { userContexts } from "./people";

/**
 * Whether the user may be named as a project manager: a `pm` or `ceo` who is not deactivated. An
 * unknown user, another company's included, is 404. Their row is not locked (§4.10).
 */
export async function assertMayManage(users: Directory, uow: UnitOfWork, userId: UserId): Promise<void> {
  const user = await users.getUserContext(uow, userId);
  if (user === null) throw new NotFoundError();
  if (!isEligibleManager(user)) {
    throw new RefusedError("NOT_ELIGIBLE");
  }
}

/** §5.7: those of the named PMs who are not active, or are no longer a PM or CEO. */
export async function unavailableManagers(users: Directory, uow: UnitOfWork, named: readonly UserId[]): Promise<UserId[]> {
  const contexts = await userContexts(users, uow, named);
  return named.filter((userId) => {
    const user = contexts.get(userId);
    return user === undefined || user.status !== "active" || (user.role !== "pm" && user.role !== "ceo");
  });
}
