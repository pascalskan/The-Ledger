// The platform's public surface: the ONLY file modules may import from the platform
// (Phase 0 spec section 4.8, import rule 1). Everything a module needs, and nothing it must
// not have:
//
//   - no Drizzle table objects for T-1, T-2 or T-3, no pool or `db` handle (a module reaches
//     the database only through `uow.tx` inside a unit of work);
//   - no way to make a context or a CompanyId: `createSystemContext`, `toCompanyId` and
//     `runInTransactionAs` live in `server/platform/system/` (rule 11);
//   - no process start-up (`startApi`, `startWorker`), no registry building, no runner
//     install or reset, no outbox-worker step builders: those belong to the two entry points
//     and the test harness;
//   - nothing from `server/platform/testing/` (rule 1a).
//
// `server/platform/index.test.ts` lists this file's exports against an allowlist.

// --- tenant context and actor (4.1) -----------------------------------------
export type {
  Actor,
  Causation,
  CompanyId,
  ExecutionContext,
  PlatformRole,
  TenantContext,
} from "./context/execution-context";
export { isHumanActor } from "./context/execution-context";
export { isScriptRuntimeContext } from "./context/script-brand";

// --- Unit of Work, audit and events (4.4) -----------------------------------
export type {
  DbTransaction,
  RunInTransaction,
  UnitOfWork,
} from "./db/unit-of-work";
export type { AuditEntryInput, AuditWriter } from "./audit/audit-writer";
export type { DomainEventInput, OutboxWriter } from "./events/outbox-writer";
export type { JsonValue } from "./db/json-input";

// --- tenant-scoped data access (4.2) ----------------------------------------
export type { TenantTable } from "./db/tenant-scope";
export { tenantScope, tenantValues, tenantWhere } from "./db/tenant-scope";

// --- the intelligence schema handle (3.1.2) ---------------------------------
// The schema handle only: the Intelligence & Automation module adds its tables to the same
// schema from Phase 7. The platform's own tables are not exported.
export { intelligenceSchema } from "./db/schema/intelligence";

// --- errors a module raises or maps to (4.7, 6.3) ---------------------------
export {
  AppError,
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "./errors/app-error";

// --- file storage (D-11) ----------------------------------------------------
export type { FileContentType, FileStorage, SignedFileUrl, StoredFileInfo } from "./files/types";
export { incomingFileKey, MAX_FILE_BYTES, PORTAL_URL_LIFETIME_SECONDS, storedFileKey } from "./files/keys";
export { UnreadablePictureError } from "./files/pictures";

// --- pagination (PA-01) -----------------------------------------------------
export { buildPage, decodeCursor, encodeCursor, MAX_LIMIT, parsePageQuery } from "./http/pagination";
export type { CursorKey, Page, PageQuery } from "./http/pagination";

// --- events and subscribers (4.5) -------------------------------------------
export type { EventEnvelope, Subscriber } from "./events/subscriber-registry";

// --- module registration and ports (4.8, PS-16) ------------------------------
export type {
  Method,
  ModuleDeps,
  ModuleRegistration,
  PublicRoute,
  TypeRegistration,
} from "./registry/types";
export type { PortBinding, PortToken, Ports } from "./registry/ports";
export type { WorkerTask, WorkerTaskJob } from "./tasks/types";
export { bind, definePort } from "./registry/ports";
export { portalAuthorityPort, tenantStatusPort, userAuthorityPort } from "./registry/platform-ports";
export type {
  PortalAuthority,
  PortalAuthorityPort,
  TenantStatus,
  TenantStatusAndVersion,
  TenantStatusPort,
  UserAuthority,
  UserAuthorityPort,
  UserStatus,
} from "./registry/platform-ports";

// --- capabilities (PA2-01, PA2-05) -------------------------------------------
export { EmailDeliveryError } from "./registry/capabilities";
export type {
  AccessTokenClaims,
  AuthCapability,
  Capability,
  EmailCapability,
  EmailMessage,
  PortalAccessTokenClaims,
  PortalAuthCapability,
  SealedSecret,
  VerifiedPortalAccount,
  VerifiedUser,
} from "./registry/capabilities";

// --- logging ----------------------------------------------------------------
export type { Logger } from "pino";

// Phase 2: the 503 a module answers where the specification gives it one (UC2-06).
export { ServiceBusyError } from "./errors/platform-errors";
export type { Passwords, PasswordTurn } from "./registry/capabilities";

// PA2-04 and PA6a-04: the two refresh cookies, staff and portal (Phase 0 §4.11.4).
export {
  clearPortalRefreshCookie,
  clearRefreshCookie,
  readPortalRefreshCookie,
  readRefreshCookie,
  setPortalRefreshCookie,
  setRefreshCookie,
} from "./http/refresh-cookie";
