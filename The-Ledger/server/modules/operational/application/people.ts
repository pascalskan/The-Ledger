import { MAX_LIMIT, type UnitOfWork } from "../../../platform";
import type { UserContextRecord } from "../../identity";
import type { Directory } from "./context";

// Names and archived status of the people a view names (§4.12, §5.7): Identity is asked once per
// page, in blocks of at most 200. Names go into responses only, never into audit, events or logs.

export interface PersonRef {
  readonly userId: string;
  readonly displayName: string;
  readonly archived: boolean;
}

function blocks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += MAX_LIMIT) result.push(items.slice(start, start + MAX_LIMIT));
  return result;
}

export async function userContexts(
  users: Directory,
  uow: UnitOfWork,
  userIds: readonly string[],
): Promise<Map<string, UserContextRecord>> {
  const found = new Map<string, UserContextRecord>();
  for (const block of blocks([...new Set(userIds)])) {
    for (const record of await users.getUserContexts(uow, block)) found.set(record.userId, record);
  }
  return found;
}

export async function personRefs(
  users: Directory,
  uow: UnitOfWork,
  userIds: readonly (string | null)[],
  /** Accounts the caller has read already, every one of `userIds` among them. */
  known?: ReadonlyMap<string, UserContextRecord>,
): Promise<(userId: string) => PersonRef> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
  const names = new Map<string, string>();
  for (const block of blocks(ids)) {
    for (const { userId, displayName } of await users.getDisplayNames(uow, block)) names.set(userId, displayName);
  }
  const contexts = known ?? (await userContexts(users, uow, ids));
  return (userId) => {
    const displayName = names.get(userId);
    // Every user a row names is one of the company's: the composite key says so.
    if (displayName === undefined) throw new Error("A row names a user Identity does not know");
    return { userId, displayName, archived: contexts.get(userId)?.status === "deactivated" };
  };
}
