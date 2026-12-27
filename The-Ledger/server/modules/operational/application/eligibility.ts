import { NotFoundError, type UnitOfWork } from "../../../platform";
import { RefusedError } from "../domain/errors";
import type { UserId } from "../domain/ids";
import type { Directory } from "./context";

/**
 * Whether the user may be named as a project manager: a `pm` or `ceo` who is not deactivated. An
 * unknown user, another company's included, is 404. Their row is not locked (§4.10).
 */
export async function assertMayManage(users: Directory, uow: UnitOfWork, userId: UserId): Promise<void> {
  const user = await users.getUserContext(uow, userId);
  if (user === null) throw new NotFoundError();
  if (user.status === "deactivated" || (user.role !== "pm" && user.role !== "ceo")) {
    throw new RefusedError("NOT_ELIGIBLE");
  }
}
