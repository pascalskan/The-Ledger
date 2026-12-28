import { MAX_LIMIT, type UnitOfWork } from "../../../platform";
import type { Directory } from "./context";

// Names and archived status of the people an answer names (§6.3): Identity is asked once, in blocks of
// at most 200. Names go into responses only, never into audit, events or logs.

export interface PersonRef {
  readonly userId: string;
  readonly displayName: string;
  /** Status `deactivated`: a reviewer sees before rejecting that the author cannot correct. */
  readonly archived: boolean;
}

export async function personRefs(
  users: Pick<Directory, "getDisplayNames" | "getUserContexts">,
  uow: UnitOfWork,
  userIds: readonly (string | null)[],
): Promise<(userId: string) => PersonRef> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
  const names = new Map<string, string>();
  const archived = new Set<string>();
  for (let start = 0; start < ids.length; start += MAX_LIMIT) {
    const block = ids.slice(start, start + MAX_LIMIT);
    for (const { userId, displayName } of await users.getDisplayNames(uow, block)) names.set(userId, displayName);
    for (const { userId, status } of await users.getUserContexts(uow, block)) {
      if (status === "deactivated") archived.add(userId);
    }
  }
  return (userId) => {
    const displayName = names.get(userId);
    // Every user a row names is one of the company's: the composite key says so.
    if (displayName === undefined) throw new Error("A row names a user Identity does not know");
    return { userId, displayName, archived: archived.has(userId) };
  };
}
