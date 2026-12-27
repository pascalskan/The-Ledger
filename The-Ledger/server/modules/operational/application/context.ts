import {
  ForbiddenError,
  type ExecutionContext,
  type RunInTransaction,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import type { getDisplayNames, getUserContext, getUserContexts, listActiveUsers } from "../../identity";
import { scopeOf, type ActorRole, type Scope } from "../domain/access-policy";
import type { AssignmentRepository } from "../domain/assignment-repositories";
import { parseUserId, type UserId } from "../domain/ids";
import type { JobRepository } from "../domain/job-repositories";
import type { CancellationRequestRepository } from "../domain/request-repositories";
import type { HeldShiftRepository, ShiftRepository } from "../domain/shift-repositories";
import type {
  ClientRepository,
  PmProfileRepository,
  PreviousAddressRepository,
  SiteContactRepository,
  SiteRepository,
  WorkerProfileRepository,
} from "../domain/repositories";
import type { JobItemRepository } from "../domain/job-items";
import type { PendingSubmissions } from "./ports";

// What every use case of the module shares. The pay rates are not here: their repository is handed
// only to the files of §4.4.

export interface Directory {
  readonly getUserContext: typeof getUserContext;
  readonly getUserContexts: typeof getUserContexts;
  readonly getDisplayNames: typeof getDisplayNames;
  readonly listActiveUsers: typeof listActiveUsers;
}

export interface OperationalDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly users: Directory;
  readonly clients: ClientRepository<UnitOfWork>;
  readonly sites: SiteRepository<UnitOfWork>;
  readonly contacts: SiteContactRepository<UnitOfWork>;
  readonly previousAddresses: PreviousAddressRepository<UnitOfWork>;
  readonly workers: WorkerProfileRepository<UnitOfWork>;
  readonly pmProfiles: PmProfileRepository<UnitOfWork>;
  readonly jobs: JobRepository<UnitOfWork>;
  readonly milestones: JobItemRepository<UnitOfWork, "milestone">;
  readonly deliverables: JobItemRepository<UnitOfWork, "deliverable">;
  readonly assignments: AssignmentRepository<UnitOfWork>;
  readonly cancellationRequests: CancellationRequestRepository<UnitOfWork>;
  readonly shifts: ShiftRepository<UnitOfWork>;
  readonly heldShifts: HeldShiftRepository<UnitOfWork>;
  readonly pendingSubmissions: PendingSubmissions;
}

export interface Actor {
  readonly userId: UserId;
  readonly role: ActorRole;
  readonly scope: Scope;
}

/** The signed-in person, or 403 if their role is not listed: decided before any row is read. */
export function actorWith(context: ExecutionContext, roles: readonly ActorRole[]): Actor {
  const { actor, causation, companyId } = context;
  if (actor.kind !== "user" || causation !== null || !(roles as readonly string[]).includes(actor.role)) {
    throw new ForbiddenError();
  }
  const userId = parseUserId("userId", actor.userId);
  const role = actor.role as ActorRole;
  return { userId, role, scope: scopeOf({ role, userId, companyId }) };
}

export const MANAGERS = ["ceo", "pm"] as const;
export const CEO_ONLY = ["ceo"] as const;
export const WORKERS = ["worker"] as const;

/** One command, one unit, its user confirmed first (§4, §5). */
export function command<T>(
  deps: OperationalDependencies,
  context: ExecutionContext,
  roles: readonly ActorRole[],
  work: (uow: UnitOfWork) => Promise<T>,
): Promise<T> {
  return deps.run(context, async (uow) => {
    await deps.authority.lockAndConfirm(uow, roles);
    return work(uow);
  });
}
