import { bind, userAuthorityPort, type ModuleDeps, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { createCeoReentry } from "./api/ceo-reentry";
import { identityPublicRoutes } from "./api/public-routes";
import { createAuthRouter } from "./api/router";
import type { IdentityDependencies } from "./application/context";
import * as directory from "./application/directory";
import { proofFields } from "./application/inputs";
import { archivedEquipmentPort, archivedWorkPort, ceoReentryPort } from "./application/ports";
import { identitySubscribers } from "./application/subscribers";
import { createUserAuthority } from "./application/user-authority";
import { createCoreDependencies, createIdentityDependencies, createWorkerDependencies } from "./dependencies";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";
import { userRepository } from "./infrastructure/user-repository";

// The identity module's public surface (Phase 2 spec §4.10). `admin.ts` is deliberately not part
// of it.

export { archivedEquipmentPort, archivedWorkPort, ceoReentryPort };
export type { CeoReentry, PreparedReentry, ReentryProof } from "./application/ports";
export type { ApiRequest } from "./application/context";
/** The bounds of the two values `compare` takes, each optional, for the consumer's own schema. */
export const ceoReentryBounds = Object.freeze({
  currentPassword: proofFields.shape.currentPassword,
  code: proofFields.shape.code,
});
export type { ArchivedEquipment, ArchivedEquipmentPort, ArchivedWork, ArchivedWorkPort, PortList } from "./application/ports";
export type { ActiveUserQuery } from "./application/directory";
export type { ActiveUser, NamedUser, UserContextRecord } from "./domain/records";
export type { DoctrineRole, UserStatus } from "./domain/user";
export { InvalidValueError } from "./domain/errors";

// For another module's application code only (Phase 6a §4.1, job I1): plain rules and types that
// the portal shares with staff sign-in. A module's domain/ imports none of this (import rule 3).
export { Password, NO_PASSWORD } from "./domain/password";
export { EmailAddress } from "./domain/email-address";
export { SecretToken } from "./domain/secret-token";
export { Sensitive } from "./domain/sensitive";
export { isLinkLive, linkExpiry } from "./domain/password-link";
export { countLinkRequest, type LinkCounter, type LinkDecision } from "./domain/link-limits";
export { createResetBucket, type ResetBucketGate } from "./application/reset-bucket";
export { ATTEMPT_BLOCK_MS, ATTEMPT_LIMIT, ATTEMPT_WINDOW_MS } from "./domain/attempt-throttle";
export {
  judgeRefresh,
  refreshTokenExpiry,
  sessionEndedByCap,
  sessionExpiry,
  MAX_LIVE_SESSIONS,
  type RefreshFacts,
  type RefreshVerdict,
} from "./domain/session";

const dependencies = { users: userRepository };

// For any module's unit of work. Each answers for the company of the unit's context only.
export const getUserContext = (uow: UnitOfWork, userId: string) =>
  directory.getUserContext(dependencies, uow, userId);
export const getUserContexts = (uow: UnitOfWork, userIds: readonly string[]) =>
  directory.getUserContexts(dependencies, uow, userIds);
export const getDisplayNames = (uow: UnitOfWork, userIds: readonly string[]) =>
  directory.getDisplayNames(dependencies, uow, userIds);
/** For a human actor only. */
export const listActiveUsers = (uow: UnitOfWork, query: directory.ActiveUserQuery) =>
  directory.listActiveUsers(dependencies, uow, query);

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

export interface IdentityModuleOptions {
  /** Set from Phase 3: start-up then fails without a provider of `identity.archivedWork`. */
  readonly requireArchivedWork?: boolean;
  /** Set from Phase 4a, for `identity.archivedEquipment`. */
  readonly requireArchivedEquipment?: boolean;
  /**
   * Binds `identity.ceoReentry`. Off until a module requires the port: start-up refuses a
   * provided port that no module requires.
   */
  readonly provideCeoReentry?: boolean;
  /**
   * Decides a code's time step and the process limit of UC2-06, and nothing else (§4.13): every
   * expiry is the database's. The server's clock unless a test gives its own.
   */
  readonly clock?: () => Date;
}

export function createIdentityModule(options: IdentityModuleOptions = {}): ModuleRegistration {
  const { requireArchivedWork = false, requireArchivedEquipment = false, provideCeoReentry = false, clock } = options;
  const ports = [
    { token: archivedWorkPort, required: requireArchivedWork },
    { token: archivedEquipmentPort, required: requireArchivedEquipment },
  ];
  // One per process, shared by the router and the public routes: one reset limit, one log limit.
  const built = new WeakMap<ModuleDeps, IdentityDependencies>();
  const apiDependencies = (deps: ModuleDeps): IdentityDependencies => {
    let identity = built.get(deps);
    if (identity === undefined) built.set(deps, (identity = createIdentityDependencies(deps, { clock })));
    return identity;
  };
  return {
    name: "identity",
    auditEntryTypes: registrations(AUDIT_TYPES),
    producesEvents: registrations(EVENT_TYPES),
    capabilities: ["auth", "email"],
    requiresPorts: ports.filter((port) => port.required).map((port) => port.token),
    optionalPorts: ports.filter((port) => !port.required).map((port) => port.token),
    providesPorts: [
      bind(userAuthorityPort, (deps) => createUserAuthority(createCoreDependencies(deps.logger))),
      // Built at call time: while ports are created nothing may be looked up, and the worker,
      // which has no `auth`, creates this binding too and never calls it.
      ...(provideCeoReentry ? [bind(ceoReentryPort, (deps) => createCeoReentry(() => apiDependencies(deps)))] : []),
    ],
    apiRouters: { "/auth": (deps) => createAuthRouter(deps, apiDependencies(deps)) },
    publicRoutes: identityPublicRoutes(apiDependencies),
    subscribers: (deps) => identitySubscribers(createWorkerDependencies(deps)),
  };
}
