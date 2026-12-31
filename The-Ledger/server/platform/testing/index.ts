import type pg from "pg";
import type { Logger } from "pino";
import {
  assertTestDatabase,
  readTestDatabaseInputs,
  type GuardedTestDatabase,
  type TestDatabaseInputs,
} from "../config";
import { createOwnerPool, createRuntimePool, withTransaction, type DbPool } from "../db/client";
import { createLogger } from "../logging/logger";

// The test-only surface (import rule 1a, spec §9.1). Test files may import this; no
// non-test file may, and it is never bundled. It reads configuration only through
// server/platform/config/ (rule 13). Commit 8 adds the worker factory with the
// test-only hooks.

export {
  assertTestDatabase,
  readTestDatabaseInputs,
  TestDatabaseGuardError,
  loadApiConfig,
  loadWorkerConfig,
  type GuardedTestDatabase,
  type TestDatabaseInputs,
} from "../config";
export { createOwnerPool, createRuntimePool, RuntimeRoleError, type DbPool } from "../db/client";
export { runMigrations, MIGRATIONS_FOLDER } from "../db/migrate";
export { seedCompanies } from "./companies";
export { clearOutbox } from "./outbox-rows";
export {
  adoptUnit,
  createUnitOfWorkRunner,
  type DbTransaction,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../db/unit-of-work";
export { installDefaultRunner } from "../db/default-runner";
export { resetDefaultRunnerForTests } from "./default-runner";
export { tenantScope, tenantValues, tenantWhere } from "../db/tenant-scope";
export { buildTypeCatalogue, CatalogueError, type TypeCatalogue } from "../audit/catalogue";
export {
  createExecutionContext,
  expireContext,
  type Actor,
  type ExecutionContext,
} from "../context/execution-context";
export { createSystemContext, runInTransactionAs, toCompanyId } from "../system";
export { createApiApp, type CreateApiAppOptions } from "../http/app";
export { importAuthKeys, type AuthKeys } from "../auth/keys";
export {
  signPlatformToken,
  signPortalToken,
  TokenExpiredError,
  TokenInvalidError,
  verifyPlatformToken,
  verifyPortalToken,
  type PlatformTokenClaims,
  type PortalTokenClaims,
} from "../auth/jwt";
export { contextOf } from "../context/request-store";
export {
  buildRegistries,
  type BuildRegistriesOptions,
  type ProcessKind,
  type Registries,
} from "../registry/build-registries";
export { bind, definePort, type PortBinding, type PortToken, type Ports } from "../registry/ports";
export { RegistryError } from "../registry/registry-error";
export {
  portalAuthorityPort,
  userAuthorityPort,
  type PortalAuthority,
  type PortalAuthorityPort,
  type TenantStatusAndVersion,
  type UserAuthority,
  type UserAuthorityPort,
  type UserStatus,
} from "../registry/platform-ports";
export {
  EmailDeliveryError,
  type AccessTokenClaims,
  type AuthCapability,
  type Capability,
  type EmailCapability,
  type EmailMessage,
  type PortalAccessTokenClaims,
  type PortalAuthCapability,
  type SealedSecret,
  type VerifiedPortalAccount,
  type VerifiedUser,
} from "../registry/capabilities";
export type {
  Method,
  ModuleDeps,
  ModuleRegistration,
  PublicRoute,
} from "../registry/types";
export {
  createSubscriberRegistry,
  type EventEnvelope,
  type Subscriber,
  type SubscriberRegistry,
} from "../events/subscriber-registry";
export { createLogger } from "../logging/logger";
export { createOutboxWorker, type OutboxWorkerHooks } from "./outbox-worker";
export {
  createOutboxSteps,
  createOutboxWorkerFromSteps,
  type OutboxRow,
  type OutboxSteps,
  type OutboxWorker,
  type OutboxWorkerDeps,
} from "../events/outbox-worker";
export {
  createTaskLoop,
  TASK_LOCK_TIMEOUT_MS,
  TASK_STOP_TIMEOUT_MS,
  type TaskLoop,
  type TaskLoopDeps,
  type TaskPass,
} from "../tasks/task-loop";
export type { RegisteredWorkerTask, WorkerTask, WorkerTaskJob } from "../tasks/types";
export { startApi, type RunningApi, type StartApiOptions } from "../process/start-api";
export { startWorker, type RunningWorker, type StartWorkerOptions } from "../process/start-worker";
export {
  dropLeftoverGateRoles,
  GATE_ROLE_LABEL,
  listSchemasToDrop,
  rebuildTestDatabase,
  type OwnerClientLike,
} from "./rebuild";

/** The guarded settings of the test database, read from the environment (and the app folder's .env). */
export function testDatabase(
  inputs: TestDatabaseInputs = readTestDatabaseInputs(),
): GuardedTestDatabase {
  return assertTestDatabase(inputs);
}

export interface OwnerTestPool extends DbPool {
  /** `withClient` in one transaction: commits when `work` returns, rolls back and rethrows when it throws. */
  inTransaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T>;
}

function withTransactions(pool: DbPool): OwnerTestPool {
  return {
    ...pool,
    inTransaction: (work) => pool.withClient((client) => withTransaction(client, () => work(client))),
  };
}

export interface TestPools {
  /** The owner (migration) role: for setup and for proving database-level guarantees only. */
  readonly owner: OwnerTestPool;
  /** `ledger_app`, with the runtime role self-check. */
  readonly app: DbPool;
  /** `ledger_worker`, with the runtime role self-check. */
  readonly worker: DbPool;
  end(): Promise<void>;
}

/**
 * Per-role clients for the test database, each built from the explicit settings parsed
 * out of the guarded `_TEST` URLs. Call `end()` when done.
 */
export function createTestPools(
  options: { logger?: Logger; inputs?: TestDatabaseInputs } = {},
): TestPools {
  const guarded = testDatabase(options.inputs);
  const logger = options.logger ?? createLogger({ service: "api", level: "warn" });
  const owner = withTransactions(createOwnerPool({ settings: guarded.migration, logger, max: 2 }));
  const app = createRuntimePool({
    settings: guarded.app,
    logger,
    expectedRole: "ledger_app",
    max: 4,
  });
  const worker = createRuntimePool({
    settings: guarded.worker,
    logger,
    expectedRole: "ledger_worker",
    max: 4,
  });
  return {
    owner,
    app,
    worker,
    async end() {
      await Promise.all([owner.end(), app.end(), worker.end()]);
    },
  };
}

// File storage for a test: the local-disk adapter over a folder and clock of the test's own.
export { createTestFileStorage } from "./file-storage";
export type { FileContentType, FileStorage, PlatformFileStorage, SignedFileUrl, StoredFileInfo } from "../files/types";

// What a test needs to stand in for the e-mail service (Phase 0 §4.11.3).
export { EmailRefused, noProviderEmailTransport, type EmailTransport, type OutgoingEmail } from "../email/transport";

// The password engine seam, and the two errors a test may meet (Phase 0 §4.11.3(g)).
export type { PasswordEngine } from "../auth/passwords";
export { ClientGoneError, ServiceBusyError } from "../errors/platform-errors";
export type { Passwords, PasswordTurn } from "../registry/capabilities";
