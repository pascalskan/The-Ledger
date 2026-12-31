import type { PlatformRole } from "../context/execution-context";
import { ForbiddenError } from "../errors/app-error";
import type { Registries } from "../registry/build-registries";
import {
  portalAuthorityPort,
  tenantStatusPort,
  userAuthorityPort,
  type PortalAuthorityPort,
  type TenantStatus,
  type TenantStatusPort,
  type UserAuthorityPort,
} from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";

/**
 * Tests only: one fixed session id for each role. A test token puts it in `sid`, and the stub
 * authority, which cannot see the token, knows the role from it.
 */
export const TEST_SESSION_IDS: Readonly<Record<PlatformRole, string>> = Object.freeze({
  ceo: "7e570000-0000-4000-8000-00000000000c",
  pm: "7e570000-0000-4000-8000-00000000000a",
  worker: "7e570000-0000-4000-8000-00000000000b",
});

/**
 * Tests only: a `platform.userAuthority` for tests with no identity module. A session of
 * TEST_SESSION_IDS is live, its user active with that role; any other is unknown.
 */
export const stubUserAuthority: UserAuthorityPort = Object.freeze({
  async check(_uow: unknown, _userId: string, sessionId: string) {
    const role = (["ceo", "pm", "worker"] as const).find((r) => TEST_SESSION_IDS[r] === sessionId);
    return role === undefined
      ? { status: "active" as const, role: "worker" as const, session: null }
      : { status: "active" as const, role, session: { live: true, tenantLifecycleVersion: 1 } };
  },
  async lockAndConfirm(uow: { context: { actor: { kind: string; role?: string } } }, roles: readonly PlatformRole[]) {
    const { actor } = uow.context;
    if (actor.kind !== "user" || !roles.includes(actor.role as PlatformRole)) throw new ForbiddenError();
  },
});

/** Tests only: the client and the session a portal test token names for the stub below. */
export const TEST_PORTAL_CLIENT_ID = "7e570000-0000-4000-8000-0000000000c1";
export const TEST_PORTAL_SESSION_ID = "7e570000-0000-4000-8000-0000000000d1";

/**
 * Tests only: a `platform.portalAuthority` for tests with no portal module. Every account is of
 * TEST_PORTAL_CLIENT_ID, and TEST_PORTAL_SESSION_ID is live; any other session is unknown.
 */
export const stubPortalAuthority: PortalAuthorityPort = Object.freeze({
  async check(_uow: unknown, _accountId: string, sessionId: string) {
    return {
      clientId: TEST_PORTAL_CLIENT_ID,
      session: sessionId === TEST_PORTAL_SESSION_ID ? { live: true, tenantLifecycleVersion: 1 } : null,
    };
  },
});

/** Tests only: the provider an API with portal routers needs. Not part of `stubTenantModule`. */
export function stubPortalModule(): ModuleRegistration {
  return { name: "portal_stub", providesPorts: [bind(portalAuthorityPort, () => stubPortalAuthority)] };
}

/** A status port that answers `getStatus()` for both methods, at lifecycle version 1. */
export function stubStatusPort(
  getStatus: () => Promise<TenantStatus | null> = async () => "active",
): TenantStatusPort {
  return {
    getStatus,
    getStatusAndVersion: async () => {
      const status = await getStatus();
      return status === null ? null : { status, lifecycleVersion: 1 };
    },
  };
}

/**
 * Tests only: the bindings of the platform's own ports that full mode needs, for the platform's
 * tests that have no tenant or identity module. The tenant is "active" unless the test says otherwise.
 */
export function stubTenantModule(getStatus?: () => Promise<TenantStatus | null>): ModuleRegistration {
  return {
    name: "tenant_stub",
    providesPorts: [
      bind(tenantStatusPort, () => stubStatusPort(getStatus)),
      bind(userAuthorityPort, () => stubUserAuthority),
    ],
  };
}

/**
 * Tests only, for apps whose pool is a fake: the same registries, with a status check and a user
 * authority check that pass without opening a unit of work.
 */
export function withoutStatusLookup(registries: Registries): Registries {
  return {
    ...registries,
    runner: { ...registries.runner, run: (_module, context, work) => work({ context } as never) },
    platformPorts: {
      tenantStatus: () => stubStatusPort(),
      userAuthority: () => stubUserAuthority,
      portalAuthority: () => stubPortalAuthority,
    },
  };
}
