import { ForbiddenError, type ExecutionContext, type RunInTransaction, type UnitOfWork, type UserAuthorityPort } from "../../../platform";
import type { getDisplayNames, getUserContexts, listActiveUsers } from "../../identity";
import type { UsageCatalogue } from "./usage-catalogue";
import type {
  ExpenseRepository,
  FileRepository,
  IssueRepository,
  ReportRepository,
  ReviewFactsRepository,
  ReviewRepository,
  WarningRepository,
} from "../domain/repositories";

// What every use case of the module shares. A job's use case adds the repositories it needs, and
// their line in `dependencies.ts`.

export interface Directory {
  readonly getDisplayNames: typeof getDisplayNames;
  readonly getUserContexts: typeof getUserContexts;
  readonly listActiveUsers: typeof listActiveUsers;
}

export interface ReviewDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly users: Directory;
  readonly usageCatalogue: UsageCatalogue;
  readonly reviews: ReviewRepository<UnitOfWork>;
  readonly reviewFacts: ReviewFactsRepository<UnitOfWork>;
  readonly reports: ReportRepository<UnitOfWork>;
  readonly expenses: ExpenseRepository<UnitOfWork>;
  readonly issues: IssueRepository<UnitOfWork>;
  readonly files: FileRepository<UnitOfWork>;
  readonly warnings: WarningRepository<UnitOfWork>;
}

export type ActorRole = "ceo" | "pm" | "worker";

export interface Actor {
  /** In lower case, as the database writes it. */
  readonly userId: string;
  readonly role: ActorRole;
}

export const ANYONE: readonly ActorRole[] = ["ceo", "pm", "worker"];
export const MANAGERS: readonly ActorRole[] = ["ceo", "pm"];
export const CEO_ONLY: readonly ActorRole[] = ["ceo"];

/** The signed-in person, or 403 if their role is not listed: decided before any row is read. */
export function actorWith(context: ExecutionContext, roles: readonly ActorRole[]): Actor {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !(roles as readonly string[]).includes(actor.role)) {
    throw new ForbiddenError();
  }
  return { userId: actor.userId.toLowerCase(), role: actor.role as ActorRole };
}

/**
 * One command, one unit, its user confirmed first (§5). The repeat of a command is answered by the
 * use case, after its locks and its scope check (§4.5).
 */
export function command<T>(
  deps: ReviewDependencies,
  context: ExecutionContext,
  roles: readonly ActorRole[],
  work: (uow: UnitOfWork) => Promise<T>,
): Promise<T> {
  return deps.run(context, async (uow) => {
    await deps.authority.lockAndConfirm(uow, roles);
    return work(uow);
  });
}
