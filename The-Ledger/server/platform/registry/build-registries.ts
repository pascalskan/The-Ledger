import type { RequestHandler, Router } from "express";
import type { Logger } from "pino";
import { buildTypeCatalogue, CatalogueError, type TypeCatalogue } from "../audit/catalogue";
import { createAuthCapability } from "../auth/auth-capability";
import { createPortalAuthCapability, PORTAL_PASSWORD_PLACES } from "../auth/portal-auth-capability";
import { createPasswords, type PasswordEngine, type PasswordsOptions, type PasswordService } from "../auth/passwords";
import type { JoseSigningKey, PlatformKeys } from "../auth/jwt";
import { isVitest, type Env, type NodeEnv, type TwoFactorKey } from "../config";
import { withOriginCheck } from "../http/origin-check";
import { createEmailCapability } from "../email/email-capability";
import type { EmailTransport } from "../email/transport";
import { defaultFileStorage } from "../files/default-storage";
import type { PlatformFileStorage } from "../files/types";
import { contextOf, sessionIdOf } from "../context/request-store";
import type { DbPool } from "../db/client";
import {
  adoptUnit,
  createUnitOfWorkRunner,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../db/unit-of-work";
import {
  createSubscriberRegistry,
  type RegisteredSubscriber,
  type SubscriberRegistry,
} from "../events/subscriber-registry";
import { createWorkerTaskList } from "../tasks/task-registry";
import type { RegisteredWorkerTask } from "../tasks/types";
import { createTenantStatusLookup } from "../tenant-status/tenant-status-lookup";
import { guardUserAuthority } from "./user-authority-guard";
import {
  CAPABILITY_MODULES,
  EMAIL_KINDS,
  type AuthCapability,
  type Capability,
  type EmailCapability,
  type PortalAuthCapability,
} from "./capabilities";
import {
  PLATFORM_REQUIRER,
  portalAuthorityPort,
  tenantStatusPort,
  userAuthorityPort,
  type PortalAuthorityPort,
  type TenantStatusPort,
  type UserAuthorityPort,
} from "./platform-ports";
import { wrapPortImplementation, type PortBinding, type PortToken, type Ports } from "./ports";
import { RegistryError } from "./registry-error";
import type { Method, ModuleDeps, ModuleRegistration } from "./types";

// Phase 0 spec §4.8, PS-15, PS-16: the start-up wiring both processes run from the
// `modules` list their entry points pass in. Every problem is a RegistryError raised here,
// at start-up, naming the subscriber, port, namespace, route or type - never at run time.
// The checks do not depend on which process runs them; only the factories called differ:
// the API builds routers and public routes (never `subscribers`), the worker builds
// subscribers (never routers) and its `deps.ports` refuses human-only ports. The one view that
// gives one there is a human-only binding's own, while its `create` runs (Phase 4 spec §4.17).

// 'script' (PA-03, Phase 1 section 5.7) is an operator script serving a few modules: catalogue,
// namespace, public-route and port-token-uniqueness checks and the runner only. It skips the
// "required port has no provider" and "provided but not required" checks, creates and wires no port
// implementation and calls no router, public-route or subscriber factory.
export type ProcessKind = "api" | "worker" | "script";

export interface BuildRegistriesOptions {
  readonly modules: readonly ModuleRegistration[];
  readonly process: ProcessKind;
  /** The process's runtime pool: `ledger_app` for the API, `ledger_worker` for the worker. No connection is made here. */
  readonly pool: DbPool;
  readonly logger: Logger;
  readonly nodeEnv: NodeEnv;
  /** PA-07: the lock timeout every unit of the built runner carries. The API passes it; nothing else does. */
  readonly defaultLockTimeoutMs?: number;
  /** The platform token keys and the two-factor keys: the API needs both if a module declares `auth`. */
  readonly tokenKeys?: Pick<PlatformKeys, "privateKey">;
  readonly twoFactorKeys?: readonly TwoFactorKey[];
  /** The portal's signing key: the API needs it if a module declares `portal_auth`. */
  readonly portalTokenKey?: JoseSigningKey;
  /** PASSWORD_THREADS. Default: 2, or 1 on a one-processor host. */
  readonly passwordThreads?: number;
  /** Tests only: runs in-process in place of the password threads, behind the same queue. */
  readonly passwordEngine?: PasswordEngine;
  /** Tests only. */
  readonly passwordThreadOptions?: PasswordsOptions["threadOptions"];
  /** APP_ORIGIN and what sends: both needed, in the API and the worker, if a module declares `email`. */
  readonly appOrigin?: string;
  readonly emailTransport?: EmailTransport;
  /** The API only; a worker or script always gets the refusing one. Default: by `nodeEnv` (§6.5). */
  readonly fileStorage?: PlatformFileStorage;
  /** Default: the real process environment. Injectable so the Vitest-only rule can be tested. */
  readonly env?: Env;
}

export interface MountedRouter {
  readonly module: string;
  readonly namespace: string;
  readonly router: Router;
}

export interface BuiltPublicRoute {
  readonly module: string;
  readonly surface: "api" | "portal";
  readonly method: Method;
  readonly path: string;
  readonly handler: RequestHandler;
}

export interface PlatformPorts {
  /**
   * The bound `platform.tenantStatus` implementation in the api and worker kinds, where building the
   * registries refuses an unbound port. Throws RegistryError in a script runtime, which wires none.
   */
  tenantStatus(): TenantStatusPort;
  /** The bound `platform.userAuthority` implementation, on the same terms as `tenantStatus`. */
  userAuthority(): UserAuthorityPort;
  /**
   * The bound `platform.portalAuthority` implementation, or undefined when no module provides it,
   * which an API with portal routers refuses at start-up. Throws in a script runtime.
   */
  portalAuthority(): PortalAuthorityPort | undefined;
}

export interface Registries {
  readonly process: ProcessKind;
  /** The process's single unit of work runner, carrying the catalogues. Install it once with `installDefaultRunner`. */
  readonly runner: UnitOfWorkRunner;
  readonly auditCatalogue: TypeCatalogue;
  readonly eventCatalogue: TypeCatalogue;
  /** The same object as every module's `deps.fileStorage`; `createApiApp` mounts its route. */
  readonly fileStorage: PlatformFileStorage;
  /** API process only. */
  readonly apiRouters: readonly MountedRouter[];
  readonly portalRouters: readonly MountedRouter[];
  readonly publicRoutes: readonly BuiltPublicRoute[];
  /** Worker process only (empty in the API). */
  readonly subscribers: SubscriberRegistry;
  /** Worker process only (empty elsewhere). */
  readonly workerTasks: readonly RegisteredWorkerTask[];
  /** Platform-only: the implementations of the ports the platform itself requires. */
  readonly platformPorts: PlatformPorts;
  /**
   * Starts the password threads if this process built `deps.auth` or `deps.portalAuth` (the API,
   * for a module that declares one); otherwise does nothing. Rejects if no thread can start and hash.
   */
  startPasswords(): Promise<void>;
}

const MODULE_NAME = /^[a-z][a-z_]{1,49}$/;
// A single lower-case path segment (spec 4.8: ^/[a-z][a-z-]*$). The gate tests' own probe modules
// use /__probe, /__alpha and /__beta (spec 9.9, G0-48), which that pattern refuses, so a leading
// "__" is accepted ONLY under Vitest: production modules never claim a "__" namespace.
const NAMESPACE = /^\/[a-z][a-z-]*$/;
const PROBE_NAMESPACE = /^\/(?:__)?[a-z][a-z-]*$/;
const PUBLIC_PATH = /^(?:\/[A-Za-z0-9._~-]+)+$/;
const METHODS: readonly string[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

type Phase = "create" | "build" | "sealed";

function checkModuleNames(modules: readonly ModuleRegistration[]): void {
  const seen = new Set<string>();
  for (const { name } of modules) {
    if (typeof name !== "string" || !MODULE_NAME.test(name)) {
      throw new RegistryError(`Module name "${String(name)}" must be a lower-case schema name such as review_centre`);
    }
    // The platform records itself as a port requirer under this name; a module must not share it.
    if (name === PLATFORM_REQUIRER) {
      throw new RegistryError(`Module name "${PLATFORM_REQUIRER}" is reserved for the platform`);
    }
    if (seen.has(name)) throw new RegistryError(`Module "${name}" is registered more than once`);
    seen.add(name);
  }
}

function buildCatalogues(modules: readonly ModuleRegistration[]) {
  try {
    return {
      audit: buildTypeCatalogue(
        "audit entry type",
        modules.map((m) => ({ module: m.name, types: m.auditEntryTypes ?? [] })),
      ),
      event: buildTypeCatalogue(
        "event type",
        modules.map((m) => ({ module: m.name, types: m.producesEvents ?? [] })),
      ),
    };
  } catch (error) {
    if (error instanceof CatalogueError) throw new RegistryError(error.message);
    throw error;
  }
}

/** Only the listed modules may declare a capability (Phase 0 §4.11.3). */
function checkCapabilities(modules: readonly ModuleRegistration[]): void {
  for (const module of modules) {
    for (const capability of module.capabilities ?? []) {
      if (!Object.hasOwn(CAPABILITY_MODULES, capability)) {
        throw new RegistryError(`Module "${module.name}" declares the unknown capability "${String(capability)}"`);
      }
      if (!CAPABILITY_MODULES[capability].includes(module.name)) {
        throw new RegistryError(`Module "${module.name}" may not declare the capability "${capability}"`);
      }
    }
  }
}

/** Namespaces are single lower-case segments, and each belongs to one module per surface (R2-04). */
function checkNamespaces(modules: readonly ModuleRegistration[], allowProbeNamespaces: boolean): void {
  const pattern = allowProbeNamespaces ? PROBE_NAMESPACE : NAMESPACE;
  for (const surface of ["api", "portal"] as const) {
    const owners = new Map<string, string>();
    for (const module of modules) {
      const routers = surface === "api" ? module.apiRouters : module.portalRouters;
      for (const namespace of Object.keys(routers ?? {})) {
        if (!pattern.test(namespace)) {
          throw new RegistryError(
            `Module "${module.name}" uses the ${surface} namespace "${namespace}", which must be a single lower-case path segment such as /jobs`,
          );
        }
        const owner = owners.get(namespace);
        if (owner !== undefined) {
          throw new RegistryError(
            `The ${surface} namespace "${namespace}" is claimed by both "${owner}" and "${module.name}"`,
          );
        }
        owners.set(namespace, module.name);
      }
    }
    // One segment each, so no namespace can be a path prefix of another.
  }
}

function checkPublicRoutes(modules: readonly ModuleRegistration[]): void {
  const seen = new Map<string, string>();
  for (const module of modules) {
    for (const route of module.publicRoutes ?? []) {
      const label = `${route.method} ${route.path}`;
      if (route.surface !== "api" && route.surface !== "portal") {
        throw new RegistryError(`Module "${module.name}" declares the public route ${label} on an unknown surface`);
      }
      if (!METHODS.includes(route.method)) {
        throw new RegistryError(`Module "${module.name}" declares the public route ${label} with an unknown method`);
      }
      if (typeof route.path !== "string" || !PUBLIC_PATH.test(route.path)) {
        throw new RegistryError(`Module "${module.name}" declares a public route whose path "${String(route.path)}" is not an exact path`);
      }
      if (route.origin !== undefined && route.origin !== "required" && route.origin !== "same_if_sent") {
        throw new RegistryError(`Module "${module.name}" declares the public route ${label} with an unknown origin rule`);
      }
      // case aside, as the router matches it; both surfaces (PA6a-05)
      if (route.origin === undefined && /^\/auth(\/|$)/i.test(route.path)) {
        throw new RegistryError(
          `Module "${module.name}" declares the public route ${label}, which is under /auth and declares no origin`,
        );
      }
      const routers = route.surface === "api" ? module.apiRouters : module.portalRouters;
      const inside = Object.keys(routers ?? {}).some(
        (namespace) => route.path === namespace || route.path.startsWith(`${namespace}/`),
      );
      if (!inside) {
        throw new RegistryError(
          `Module "${module.name}" declares the public route ${label} (${route.surface}) outside its own namespaces`,
        );
      }
      // A public portal route has no account check, and only under /auth has it an origin rule.
      if (route.surface === "portal" && !/^\/auth(\/|$)/i.test(route.path)) {
        throw new RegistryError(`Module "${module.name}" declares the public route ${label} on the portal outside /auth`);
      }
      const key = `${route.surface} ${label}`;
      const owner = seen.get(key);
      if (owner !== undefined) {
        throw new RegistryError(`The public route ${label} (${route.surface}) is declared by both "${owner}" and "${module.name}"`);
      }
      seen.set(key, module.name);
    }
  }
}

interface PortPlan {
  readonly required: Map<string, { token: PortToken<unknown>; modules: string[] }>;
  readonly provided: Map<string, { binding: PortBinding<unknown>; module: string }>;
  /** Every token seen, one per name: what a module's token is compared with when no provider exists. */
  readonly tokens: ReadonlyMap<string, PortToken<unknown>>;
  /** The provided ports' names in the order to create them: a used one before its user. */
  readonly order: readonly string[];
}

/**
 * Phase 4 spec §4.17: what a binding may use. The token is in its module's lists, a port that is
 * not human-only holds no human-only one, and `creationOrder` refuses a cycle.
 */
function checkUses(modules: readonly ModuleRegistration[]): void {
  for (const module of modules) {
    const listed = new Set([...(module.requiresPorts ?? []), ...(module.optionalPorts ?? [])].map((token) => token.name));
    for (const binding of module.providesPorts ?? []) {
      for (const used of binding.uses ?? []) {
        const label = `The implementation of the port "${binding.token.name}" in module "${module.name}" uses the port "${used.name}"`;
        if (!listed.has(used.name)) {
          throw new RegistryError(`${label}, which is in neither the module's requiresPorts nor its optionalPorts`);
        }
        if (used.humanOnly && !binding.token.humanOnly) {
          throw new RegistryError(`${label}, which is human-only, while "${binding.token.name}" is not`);
        }
      }
    }
  }
}

/** Topological over `uses`, and otherwise the order the providers are listed in. A used port that nothing provides orders nothing. */
function creationOrder(provided: PortPlan["provided"]): string[] {
  const order: string[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  const visit = (name: string): void => {
    if (done.has(name)) return;
    if (path.includes(name)) {
      const cycle = [...path.slice(path.indexOf(name)), name].map((port) => `"${port}"`).join(" -> ");
      throw new RegistryError(`Port implementations use one another in a cycle: ${cycle}`);
    }
    path.push(name);
    for (const used of provided.get(name)!.binding.uses ?? []) {
      if (provided.has(used.name)) visit(used.name);
    }
    path.pop();
    done.add(name);
    order.push(name);
  };
  for (const name of provided.keys()) visit(name);
  return order;
}

/** `servesPortal`: this process mounts portal routers, so it must be able to check their requests. */
function planPorts(modules: readonly ModuleRegistration[], requireWiring: boolean, servesPortal: boolean): PortPlan {
  const tokens = new Map<string, PortToken<unknown>>();
  const remember = (token: PortToken<unknown>) => {
    const known = tokens.get(token.name);
    if (known !== undefined && known !== token) {
      throw new RegistryError(`The port "${token.name}" is defined by more than one token`);
    }
    tokens.set(token.name, token);
  };

  const required: PortPlan["required"] = new Map();
  const provided: PortPlan["provided"] = new Map();
  for (const module of modules) {
    for (const token of module.requiresPorts ?? []) {
      remember(token);
      const entry = required.get(token.name) ?? { token, modules: [] };
      entry.modules.push(module.name);
      required.set(token.name, entry);
    }
  }
  const optional = new Set<string>();
  for (const module of modules) {
    const requiredHere = new Set((module.requiresPorts ?? []).map((token) => token.name));
    for (const token of module.optionalPorts ?? []) {
      remember(token);
      if (requiredHere.has(token.name)) {
        throw new RegistryError(`Module "${module.name}" lists the port "${token.name}" as both required and optional`);
      }
      optional.add(token.name);
    }
  }
  for (const module of modules) {
    for (const binding of module.providesPorts ?? []) {
      remember(binding.token);
      const existing = provided.get(binding.token.name);
      if (existing !== undefined) {
        throw new RegistryError(
          `The port "${binding.token.name}" has two providers: "${existing.module}" and "${module.name}"`,
        );
      }
      provided.set(binding.token.name, { binding, module: module.name });
    }
  }
  for (const module of modules) {
    for (const binding of module.providesPorts ?? []) {
      for (const token of binding.uses ?? []) remember(token);
    }
  }
  // The platform requires its own ports in the api and worker: unbound is refused like any other port.
  // In this order, so that a missing status port is the one named when both are.
  if (requireWiring) {
    // The portal's check is optional (PA6a-03): a provider is never refused as unrequired, and only an
    // API with portal routers requires one.
    remember(portalAuthorityPort);
    optional.add(portalAuthorityPort.name);
    for (const token of [tenantStatusPort, userAuthorityPort, ...(servesPortal ? [portalAuthorityPort] : [])]) {
      remember(token);
      const entry = required.get(token.name) ?? { token, modules: [] };
      entry.modules.push(PLATFORM_REQUIRER);
      required.set(token.name, entry);
    }
  }
  // A script creates no implementation, so nothing is used and there is no order to find.
  if (!requireWiring) return { required, provided, tokens, order: [] };
  for (const [name, { modules: requirers }] of required) {
    if (!provided.has(name)) {
      throw new RegistryError(`The port "${name}" is required by "${requirers.join('", "')}" but no module provides it`);
    }
  }
  // Before the next refusal: a used port its module forgot to list is named for what it is.
  checkUses(modules);
  for (const [name, { module }] of provided) {
    if (!required.has(name) && !optional.has(name)) {
      throw new RegistryError(`Module "${module}" provides the port "${name}", which no module requires`);
    }
  }
  return { required, provided, tokens, order: creationOrder(provided) };
}

/**
 * Validates the registrations, wires the ports and builds the factories' products. Throws
 * RegistryError (naming what is wrong) before anything listens or claims.
 */
export function buildRegistries(options: BuildRegistriesOptions): Registries {
  const { modules, pool, logger, nodeEnv } = options;

  checkModuleNames(modules);
  const catalogues = buildCatalogues(modules);
  checkNamespaces(modules, isVitest(options.env));
  checkPublicRoutes(modules);
  checkCapabilities(modules);
  const servesPortal =
    options.process === "api" && modules.some((module) => Object.keys(module.portalRouters ?? {}).length > 0);
  const plan = planPorts(modules, options.process !== "script", servesPortal);

  const runner = createUnitOfWorkRunner({
    pool,
    auditCatalogue: catalogues.audit,
    eventCatalogue: catalogues.event,
    logger,
    ...(options.defaultLockTimeoutMs === undefined ? {} : { defaultLockTimeoutMs: options.defaultLockTimeoutMs }),
  });

  const fileStorage =
    (options.process === "api" ? options.fileStorage : undefined) ?? defaultFileStorage(options.process, nodeEnv);

  const noPlatformPorts = (): never => {
    throw new RegistryError("A script runtime wires no port implementation: platform ports are not available");
  };

  if (options.process === "script") {
    // No deps are built and no factory is called, so no module code holds a Ports object.
    return Object.freeze({
      process: options.process,
      runner,
      auditCatalogue: catalogues.audit,
      eventCatalogue: catalogues.event,
      fileStorage,
      apiRouters: Object.freeze([]),
      portalRouters: Object.freeze([]),
      publicRoutes: Object.freeze([]),
      subscribers: createSubscriberRegistry([], catalogues.event),
      workerTasks: Object.freeze([]),
      platformPorts: Object.freeze({
        tenantStatus: noPlatformPorts,
        userAuthority: noPlatformPorts,
        portalAuthority: noPlatformPorts,
      }),
      startPasswords: async () => undefined,
    });
  }

  // One queue and one set of threads per process, made only if some module gets deps.auth or deps.portalAuth.
  let passwordService: PasswordService | undefined;
  const passwords = () =>
    (passwordService ??= createPasswords({
      logger,
      ...(options.passwordThreads === undefined ? {} : { threads: options.passwordThreads }),
      ...(options.passwordEngine === undefined ? {} : { engine: options.passwordEngine }),
      ...(options.passwordThreadOptions === undefined ? {} : { threadOptions: options.passwordThreadOptions }),
    }));

  let phase: Phase = "create";
  const implementations = new Map<string, unknown>();

  const depsFor = (module: ModuleRegistration): ModuleDeps => {
    const required = new Set((module.requiresPorts ?? []).map((token) => token.name));
    const findable = new Set([...required, ...(module.optionalPorts ?? []).map((token) => token.name)]);
    const resolve = <T>(token: PortToken<T>, allowed: ReadonlySet<string>, list: string): T | undefined => {
      if (phase === "create") {
        throw new RegistryError(
          `Module "${module.name}" asked for the port "${token.name}" while port implementations are being created; implementations cannot depend on other ports unless the binding lists them in uses`,
        );
      }
      if (phase === "sealed") {
        throw new RegistryError(
          `Module "${module.name}" asked for the port "${token.name}" after start-up; ports cannot be resolved lazily`,
        );
      }
      if (!allowed.has(token.name)) {
        throw new RegistryError(`Module "${module.name}" asked for the port "${token.name}", which is not in its ${list}`);
      }
      // Decide from the REGISTERED token, never from the caller's object: a look-alike with the
      // same name but humanOnly false must not get a human-only port, and is refused outright.
      const registered = plan.provided.get(token.name)?.binding.token ?? plan.tokens.get(token.name)!;
      if (token !== registered) {
        throw new RegistryError(
          `Module "${module.name}" asked for the port "${token.name}" with a token that is not the registered one`,
        );
      }
      if (options.process === "worker" && registered.humanOnly) {
        throw new RegistryError(
          `Module "${module.name}" asked for the human-only port "${token.name}" in the worker; subscribers cannot hold it`,
        );
      }
      return implementations.get(token.name) as T | undefined;
    };
    const ports: Ports = {
      // A required port always has a provider here: planPorts refused the start-up otherwise.
      get: <T>(token: PortToken<T>): T => resolve(token, required, "requiresPorts") as T,
      find: <T>(token: PortToken<T>): T | undefined => resolve(token, findable, "optionalPorts or requiresPorts"),
    };
    // Phase 0 §4.11.3: a member exists only for a module that declared it, in a process that builds it.
    const declares = (capability: Capability) => module.capabilities?.includes(capability) === true;
    let auth: AuthCapability | undefined;
    if (options.process === "api" && declares("auth")) {
      const { tokenKeys, twoFactorKeys } = options;
      if (tokenKeys === undefined || twoFactorKeys === undefined || twoFactorKeys.length === 0) {
        throw new RegistryError(
          `Module "${module.name}" declares the capability "auth", which needs the token keys and the two-factor keys`,
        );
      }
      auth = createAuthCapability({
        pool,
        logger,
        lockTimeoutMs: options.defaultLockTimeoutMs,
        tokenKeys,
        twoFactorKeys,
        passwords: passwords().passwords,
      });
    }

    let portalAuth: PortalAuthCapability | undefined;
    if (options.process === "api" && declares("portal_auth")) {
      const { portalTokenKey } = options;
      if (portalTokenKey === undefined) {
        throw new RegistryError(
          `Module "${module.name}" declares the capability "portal_auth", which needs the portal token key`,
        );
      }
      portalAuth = createPortalAuthCapability({
        pool,
        logger,
        lockTimeoutMs: options.defaultLockTimeoutMs,
        tokenKey: portalTokenKey,
        passwords: passwords().limited(PORTAL_PASSWORD_PLACES),
      });
    }

    let email: EmailCapability | undefined;
    if (options.process !== "script" && declares("email")) {
      const { appOrigin, emailTransport } = options;
      if (appOrigin === undefined || emailTransport === undefined) {
        throw new RegistryError(
          `Module "${module.name}" declares the capability "email", which needs the application origin and an e-mail transport`,
        );
      }
      email = createEmailCapability({ appOrigin, transport: emailTransport, kinds: EMAIL_KINDS[module.name]! });
    }

    return Object.freeze({
      ...(auth === undefined ? {} : { auth }),
      ...(portalAuth === undefined ? {} : { portalAuth }),
      ...(email === undefined ? {} : { email }),
      runInTransaction: runner.forModule(module.name),
      adopt: (uow: UnitOfWork) => adoptUnit(uow, module.name),
      contextOf,
      sessionIdOf,
      logger: logger.child({ module: module.name }),
      ports,
      nodeEnv,
      fileStorage,
    });
  };

  const moduleDeps = new Map(modules.map((module) => [module.name, depsFor(module)] as const));
  const depsOf = (module: ModuleRegistration) => moduleDeps.get(module.name)!;

  /**
   * Phase 4 spec §4.17: the `deps` of one binding that has `uses`. Its ports give those and nothing
   * else, until `close`. The rest is the module's own object: there is no second `auth`.
   * In the worker too: `checkUses` let only a human-only binding use a human-only port.
   */
  const creationDeps = (module: ModuleRegistration, uses: readonly PortToken<unknown>[]) => {
    const used = new Set(uses.map((token) => token.name));
    const required = new Set((module.requiresPorts ?? []).map((token) => token.name));
    let open = true;
    /** `get` passes the module's `requiresPorts`; `find` needs no list, every used token being in one. */
    const resolve = <T>(token: PortToken<T>, listed?: ReadonlySet<string>): T | undefined => {
      const asked = `Module "${module.name}" asked for the port "${token.name}"`;
      if (!open) {
        throw new RegistryError(`${asked} after its implementation was created; ports cannot be resolved lazily`);
      }
      if (!used.has(token.name)) {
        throw new RegistryError(
          `${asked} while port implementations are being created; implementations cannot depend on other ports unless the binding lists them in uses`,
        );
      }
      if (listed !== undefined && !listed.has(token.name)) {
        throw new RegistryError(`${asked}, which is not in its requiresPorts`);
      }
      if (token !== plan.tokens.get(token.name)) throw new RegistryError(`${asked} with a token that is not the registered one`);
      return implementations.get(token.name) as T | undefined;
    };
    const ports: Ports = Object.freeze({
      get: <T>(token: PortToken<T>): T => resolve(token, required) as T,
      find: <T>(token: PortToken<T>): T | undefined => resolve(token),
    });
    return {
      deps: Object.freeze({ ...depsOf(module), ports }),
      close: () => {
        open = false;
      },
    };
  };

  /**
   * Phase 6 §4.1: a task's units carry a lock timeout and are one at a time, which only
   * `job.runInTransaction` gives, so the factory's own refuses.
   */
  const taskDeps = (deps: ModuleDeps): ModuleDeps =>
    Object.freeze({
      ...deps,
      runInTransaction: async (): Promise<never> => {
        throw new RegistryError("A worker task opens its units with job.runInTransaction, not deps.runInTransaction");
      },
    });

  // Step 2: create every implementation, a used one first. `ports.get` throws here but for `uses`.
  for (const name of plan.order) {
    const { binding, module } = plan.provided.get(name)!;
    const registration = modules.find((m) => m.name === module)!;
    const view = binding.uses === undefined ? undefined : creationDeps(registration, binding.uses);
    let implementation: object;
    try {
      implementation = binding.create(view?.deps ?? depsOf(registration)) as object;
    } finally {
      view?.close();
    }
    const wrapped = wrapPortImplementation(binding.token as PortToken<object>, implementation, module);
    implementations.set(
      name,
      name === userAuthorityPort.name ? guardUserAuthority(wrapped as unknown as UserAuthorityPort) : wrapped,
    );
  }

  // Step 3: routers (API) or subscribers (worker). `ports.get` works for the module's own requiresPorts.
  phase = "build";
  const apiRouters: MountedRouter[] = [];
  const portalRouters: MountedRouter[] = [];
  const publicRoutes: BuiltPublicRoute[] = [];
  const subscribers: RegisteredSubscriber[] = [];
  const workerTasks: RegisteredWorkerTask[] = [];
  try {
    for (const module of modules) {
      const deps = depsOf(module);
      if (options.process === "api") {
        for (const [target, factories] of [
          [apiRouters, module.apiRouters],
          [portalRouters, module.portalRouters],
        ] as const) {
          for (const [namespace, factory] of Object.entries(factories ?? {})) {
            const router = factory(deps);
            if (typeof router !== "function") {
              throw new RegistryError(`The router factory for "${namespace}" in module "${module.name}" did not return a router`);
            }
            target.push({ module: module.name, namespace, router });
          }
        }
        for (const route of module.publicRoutes ?? []) {
          let guard = (handler: RequestHandler) => handler;
          if (route.origin !== undefined) {
            const { appOrigin } = options;
            if (appOrigin === undefined) {
              throw new RegistryError(
                `Module "${module.name}" declares an origin rule on ${route.method} ${route.path}, which needs the application origin`,
              );
            }
            const rule = route.origin;
            guard = (handler) => withOriginCheck(appOrigin, rule, handler);
          }
          publicRoutes.push({
            module: module.name,
            surface: route.surface,
            method: route.method,
            path: route.path,
            handler: guard(route.handler(deps)),
          });
        }
      } else {
        for (const subscriber of module.subscribers?.(deps) ?? []) {
          subscribers.push({ module: module.name, subscriber });
        }
        for (const task of module.workerTasks?.(taskDeps(deps)) ?? []) {
          workerTasks.push({ module: module.name, task });
        }
      }
    }
  } finally {
    // Step 4: whatever happened, nothing can resolve a port lazily afterwards.
    phase = "sealed";
  }

  const platformPorts: PlatformPorts = Object.freeze({
    tenantStatus: () => implementations.get(tenantStatusPort.name) as TenantStatusPort,
    userAuthority: () => implementations.get(userAuthorityPort.name) as UserAuthorityPort,
    portalAuthority: () => implementations.get(portalAuthorityPort.name) as PortalAuthorityPort | undefined,
  });
  const taskList = createWorkerTaskList(workerTasks, subscribers.map((entry) => entry.subscriber.name));
  return Object.freeze({
    process: options.process,
    runner,
    auditCatalogue: catalogues.audit,
    eventCatalogue: catalogues.event,
    fileStorage,
    workerTasks: taskList,
    apiRouters: Object.freeze(apiRouters),
    portalRouters: Object.freeze(portalRouters),
    publicRoutes: Object.freeze(publicRoutes),
    subscribers: createSubscriberRegistry(subscribers, catalogues.event, createTenantStatusLookup({ runner, platformPorts })),
    platformPorts,
    startPasswords: async () => passwordService?.start(),
  });
}
