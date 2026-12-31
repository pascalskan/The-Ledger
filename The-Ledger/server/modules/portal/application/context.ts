import {
  ForbiddenError,
  NotFoundError,
  type DbTransaction,
  type EmailCapability,
  type ExecutionContext,
  type Logger,
  type RunInTransaction,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import { may, rolesFor, type Act } from "../domain/access-policy";
import type {
  AccountRepository,
  CredentialRepository,
  LinkCounterRepository,
  LinkRepository,
  SessionRepository,
} from "../domain/repositories";

// What the use cases of the module share, and all the API layer takes from below it.

export { may, type Act };

/** Operational's clients and sites, as far as an account command needs them. */
export interface Clients {
  /** Null for an unknown id or another company's. No lock. */
  read(
    uow: UnitOfWork,
    clientId: string,
  ): Promise<{ readonly status: "active" | "inactive"; readonly switchOffs: number } | null>;
  /** True if every id is a site of that client. */
  ownsSites(uow: UnitOfWork, clientId: string, siteIds: readonly string[]): Promise<boolean>;
}

/** What the worker's subscribers need: it may read accounts and write links and nothing else. */
export interface WorkerDependencies {
  readonly logger: Logger;
  readonly email: EmailCapability;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly sessions: SessionRepository<UnitOfWork>;
  readonly links: LinkRepository<UnitOfWork>;
}

export interface Dependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly clients: Clients;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly credentials: CredentialRepository<UnitOfWork>;
  readonly sessions: SessionRepository<UnitOfWork>;
  readonly links: LinkRepository<UnitOfWork>;
  readonly counters: LinkCounterRepository<DbTransaction>;
}

/** The signed-in person's id, or 403 if the act is not theirs: decided before any input is read. */
export function actorFor(context: ExecutionContext, act: Act): string {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !may(actor.role, act)) throw new ForbiddenError();
  return actor.userId.toLowerCase();
}

/** A unit in which the acting user's row is locked and confirmed before anything else. */
export function runAs<T>(
  deps: Pick<Dependencies, "run" | "authority">,
  context: ExecutionContext,
  act: Act,
  work: (uow: UnitOfWork) => Promise<T>,
): Promise<T> {
  return deps.run(context, async (uow) => {
    await deps.authority.lockAndConfirm(uow, rolesFor(act));
    return work(uow);
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id as a caller sent it: anything that is not one is an unknown thing. */
export function idOf(raw: unknown): string {
  if (typeof raw !== "string" || !UUID.test(raw)) throw new NotFoundError();
  return raw.toLowerCase();
}
