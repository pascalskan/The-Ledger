import { MAX_LIMIT, type UnitOfWork } from "../../../platform";
import type { UserContextRecord } from "../../identity";
import type { Directory } from "./context";

// Names and archived status of the people a view names (§6.3): Identity is asked once per page, in
// blocks of at most 200. Names go into responses only, never into audit, events or logs.

export interface PersonRef {
  readonly userId: string;
  readonly displayName: string;
  readonly archived: boolean;
}

/** One call for each block of at most 200 distinct ids. */
export async function inBlocks<T>(
  ids: readonly string[],
  read: (block: readonly string[]) => Promise<readonly T[]>,
): Promise<T[]> {
  const distinct = [...new Set(ids)];
  const found: T[] = [];
  for (let start = 0; start < distinct.length; start += MAX_LIMIT) {
    found.push(...(await read(distinct.slice(start, start + MAX_LIMIT))));
  }
  return found;
}

export async function userContexts(
  users: Directory,
  uow: UnitOfWork,
  userIds: readonly string[],
): Promise<Map<string, UserContextRecord>> {
  const records = await inBlocks(userIds, (block) => users.getUserContexts(uow, block));
  return new Map(records.map((record) => [record.userId, record]));
}

export async function personRefs(
  users: Directory,
  uow: UnitOfWork,
  userIds: readonly (string | null)[],
): Promise<(userId: string | null) => PersonRef | null> {
  const ids = userIds.filter((id): id is string => id !== null);
  const named = await inBlocks(ids, (block) => users.getDisplayNames(uow, block));
  const names = new Map(named.map(({ userId, displayName }) => [userId, displayName]));
  const contexts = await userContexts(users, uow, ids);
  return (userId) => {
    if (userId === null) return null;
    const displayName = names.get(userId);
    // Every user a row names is one of the company's: the composite key says so.
    if (displayName === undefined) throw new Error("A row names a user Identity does not know");
    return { userId, displayName, archived: contexts.get(userId)?.status === "deactivated" };
  };
}
