import type { PlatformRole } from "../context/execution-context";
import type { UnitOfWork } from "../db/unit-of-work";
import { definePort } from "./ports";

// The ports the PLATFORM itself requires (Phase 1 section 5.6, OQ1-08). The platform defines the
// token and may not import a module (rule 8): the module that owns the data binds it, and the platform
// reaches the implementation through `Registries.platformPorts`, never through a module's Ports.get.

export type TenantStatus = "active" | "suspended" | "terminated";

export interface TenantStatusPort {
  /** The status of the unit's company, or null when there is no such company (UC-08). */
  getStatus(uow: UnitOfWork): Promise<TenantStatus | null>;
  /**
   * The status and lifecycle version of the unit's company, from one row, or null when there is no
   * such company (Phase 0 §4.11.5). The API's status lookup calls this one; the worker's subscriber
   * status policy keeps `getStatus`.
   */
  getStatusAndVersion(uow: UnitOfWork): Promise<TenantStatusAndVersion | null>;
}

export interface TenantStatusAndVersion {
  readonly status: TenantStatus;
  readonly lifecycleVersion: number;
}

export const tenantStatusPort = definePort<TenantStatusPort>("platform.tenantStatus");

export type UserStatus = "invited" | "active" | "deactivated";

/** What `check` read, in one statement, about a user and the session a token names. */
export interface UserAuthority {
  readonly status: UserStatus;
  readonly role: PlatformRole;
  /**
   * The named session, or null when it is unknown: no such session, or not this user's in the
   * unit's company. `live` is false for a revoked or expired one.
   */
  readonly session: { readonly live: boolean; readonly tenantLifecycleVersion: number } | null;
}

/**
 * Who a signed-in user is now (Phase 0 §4.11.5). Identity implements it. Not `humanOnly`: `check`
 * runs for the platform, before the request is admitted.
 */
export interface UserAuthorityPort {
  /** Null when the unit's company has no such user. No lock, no cache. */
  check(uow: UnitOfWork, userId: string, sessionId: string): Promise<UserAuthority | null>;
  /**
   * Inside a caller's unit: locks the ACTING user's row, then confirms the user is active,
   * holds one of `roles` and still holds the role of the unit's context, the request's. Otherwise it throws the platform's ForbiddenError, as it does for an
   * actor that is not a user and for a context with causation.
   */
  lockAndConfirm(uow: UnitOfWork, roles: readonly PlatformRole[]): Promise<void>;
}

/** Required by the platform in the api and worker. */
export const userAuthorityPort = definePort<UserAuthorityPort>("platform.userAuthority");

/** What `check` read about a portal account and the session a token names. */
export interface PortalAuthority {
  /** The account's client. The platform compares it with the token's. */
  readonly clientId: string;
  /**
   * The named session, or null when it is unknown: no such session, or not this account's in the
   * unit's company. `live` is true only for a session that may still be used: neither revoked nor
   * expired, its account active, its client active and not switched off since the session began.
   */
  readonly session: { readonly live: boolean; readonly tenantLifecycleVersion: number } | null;
}

/**
 * Who a signed-in portal account is now (PA6a-03). The portal implements it. Not `humanOnly`:
 * `check` runs for the platform, under a system context, before the request is admitted.
 */
export interface PortalAuthorityPort {
  /** Null when the unit's company has no such account. No lock, no cache. */
  check(uow: UnitOfWork, accountId: string, sessionId: string): Promise<PortalAuthority | null>;
}

/** Required of an API that has portal routers. */
export const portalAuthorityPort = definePort<PortalAuthorityPort>("platform.portalAuthority");

/** How the platform is named when it is recorded as a port's requirer. */
export const PLATFORM_REQUIRER = "platform";
