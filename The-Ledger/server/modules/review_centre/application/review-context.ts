import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { needsOnlyCeoFacts, type Decider, type OnlyCeoFacts, type SubmissionToDecide } from "../domain/approval-policy";
import type { Viewer } from "../domain/access-policy";
import type { SubmissionHeader } from "../domain/repositories";
import { actorWith, MANAGERS, type Directory } from "./context";
import { blocks } from "./issue-view";

// The reviewer as the rules of §4.3 take one, and the only-CEO facts of §4.16 read by set: for the
// queue, the detail, open and reject alike.

export type ReviewActor = Decider & Viewer;

/** A signed-in CEO or PM, or 403: decided before any row is read. */
export function reviewerOf(context: ExecutionContext): ReviewActor {
  const { userId, role } = actorWith(context, MANAGERS);
  return { kind: "user", causationId: null, userId, role: role as "ceo" | "pm" };
}

export interface ManagedHeader {
  readonly header: SubmissionHeader;
  /** The manager of the header's job now. */
  readonly managerId: string;
}

const toDecide = (
  actor: ReviewActor,
  { header, managerId }: ManagedHeader,
  onlyCeoFacts: OnlyCeoFacts | null,
): SubmissionToDecide => ({
  status: header.status,
  openedAt: header.openedAt,
  submitterId: header.submitterId,
  workOf: header.workOf,
  isDirect: header.isDirect,
  requiresCeo: header.requiresCeo,
  actorManagesJob: actor.userId === managerId,
  onlyCeoFacts,
});

/**
 * Each row as the rules of §4.3 take it. The facts are read once for all of them, and only where a row
 * is a re-entry the acting CEO sent: the active CEOs, and those jobs' managers.
 */
export async function rowsToDecide(
  users: Pick<Directory, "getUserContexts" | "listActiveUsers">,
  uow: UnitOfWork,
  actor: ReviewActor,
  rows: readonly ManagedHeader[],
): Promise<SubmissionToDecide[]> {
  const needing = rows.filter((row) => needsOnlyCeoFacts(actor, toDecide(actor, row, null)));
  if (needing.length === 0) return rows.map((row) => toDecide(actor, row, null));

  const ceos = await users.listActiveUsers(uow, { roles: ["ceo"], limit: 3 });
  const activeCeoIds = ceos.map((ceo) => ceo.userId);
  const managers = new Map<string, Awaited<ReturnType<Directory["getUserContexts"]>>[number]>();
  for (const block of blocks([...new Set(needing.map((row) => row.managerId))])) {
    for (const user of await users.getUserContexts(uow, block)) managers.set(user.userId, user);
  }
  return rows.map((row) => {
    const jobManager = managers.get(row.managerId);
    return toDecide(actor, row, jobManager === undefined ? null : { activeCeoIds, jobManager });
  });
}
