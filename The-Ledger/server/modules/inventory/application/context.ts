import {
  ForbiddenError,
  type ExecutionContext,
  type RunInTransaction,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import type { getDisplayNames, getUserContext, getUserContexts } from "../../identity";
import type {
  getJobContexts,
  getLimitLiftedAt,
  getSiteContexts,
  listOpenShifts,
  lockJobForSubmission,
  lockSiteForUse,
} from "../../operational";
import { may, rolesFor, type Act, type ActorRole } from "../domain/access-policy";
import type {
  AssetCostRepository,
  AssetRepository,
  AssetRequestRepository,
  AssignmentRepository,
  MaintenanceRepository,
  UsageRepository,
} from "../domain/asset-repositories";
import { parseId } from "../domain/ids";
import type { LimitWindow } from "../domain/limit";
import type {
  CostRepository,
  ItemRepository,
  LevelRepository,
  LocationRepository,
  MovementRepository,
  WriteOffRequestRepository,
} from "../domain/repositories";

// What every use case of the module shares.

export interface Directory {
  readonly getUserContext: typeof getUserContext;
  readonly getUserContexts: typeof getUserContexts;
  readonly getDisplayNames: typeof getDisplayNames;
}

/** What the module asks of Operational: sites, jobs and the limit lifts. */
export interface Operations {
  readonly lockSiteForUse: typeof lockSiteForUse;
  readonly getSiteContexts: typeof getSiteContexts;
  readonly getJobContexts: typeof getJobContexts;
  readonly getLimitLiftedAt: typeof getLimitLiftedAt;
  readonly lockJobForSubmission: typeof lockJobForSubmission;
  readonly listOpenShifts: typeof listOpenShifts;
}

export interface InventoryDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly users: Directory;
  readonly operations: Operations;
  readonly items: ItemRepository<UnitOfWork>;
  readonly locations: LocationRepository<UnitOfWork>;
  readonly levels: LevelRepository<UnitOfWork>;
  readonly movements: MovementRepository<UnitOfWork>;
  readonly costs: CostRepository<UnitOfWork>;
  readonly writeOffRequests: WriteOffRequestRepository<UnitOfWork>;
  readonly assets: AssetRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
  readonly maintenance: MaintenanceRepository<UnitOfWork>;
  readonly usage: UsageRepository<UnitOfWork>;
  readonly assetCosts: AssetCostRepository<UnitOfWork>;
  readonly assetRequests: AssetRequestRepository<UnitOfWork>;
  /** The `WARN` line of a refusal at a request limit (§4.17). */
  readonly logLimit: (userId: string, windows: readonly LimitWindow[]) => void;
}

export interface Actor {
  readonly userId: string;
  readonly role: ActorRole;
}

/** The signed-in person, or 403 if the act is not theirs: decided before any row is read. */
export function actorFor(context: ExecutionContext, act: Act): Actor {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !may(actor.role, act)) throw new ForbiddenError();
  return { userId: parseId("ids", actor.userId), role: actor.role as ActorRole };
}

/**
 * One command, one unit, its user confirmed first (§5.1). The role is judged, then what was sent is
 * read by `parse`, both before the unit opens.
 */
export async function command<P, T>(
  deps: InventoryDependencies,
  context: ExecutionContext,
  act: Act,
  parse: () => P,
  work: (uow: UnitOfWork, actor: Actor, sent: P) => Promise<T>,
): Promise<T> {
  const actor = actorFor(context, act);
  const sent = parse();
  return deps.run(context, async (uow) => {
    await deps.authority.lockAndConfirm(uow, rolesFor(act));
    return work(uow, actor, sent);
  });
}

/** One query, one unit, no lock and no write (§5.6). Refused and read the same way first. */
export async function query<P, T>(
  deps: InventoryDependencies,
  context: ExecutionContext,
  act: Act,
  parse: () => P,
  work: (uow: UnitOfWork, actor: Actor, sent: P) => Promise<T>,
): Promise<T> {
  const actor = actorFor(context, act);
  const sent = parse();
  return deps.run(context, (uow) => work(uow, actor, sent));
}
