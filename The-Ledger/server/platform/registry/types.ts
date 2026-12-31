import type { RequestHandler, Request, Router } from "express";
import type { FileStorage } from "../files/types";
import type { Logger } from "pino";
import type { NodeEnv } from "../config";
import type { ExecutionContext } from "../context/execution-context";
import type { RunInTransaction, UnitOfWork } from "../db/unit-of-work";
import type { Subscriber } from "../events/subscriber-registry";
import type { WorkerTask } from "../tasks/types";
import type { AuthCapability, Capability, EmailCapability, PortalAuthCapability } from "./capabilities";
import type { PortBinding, PortToken, Ports } from "./ports";

export type { Subscriber };

// Phase 0 spec §4.8: the registration every module adds one line of to
// server/modules/registry.ts, and the dependencies the platform gives its factories.

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Public routes are declared, not routed freely (R2-04). */
export interface PublicRoute {
  /** `/api/v1` or `/portal/v1`. */
  surface: "api" | "portal";
  method: Method;
  /** Exact, for example `/auth/login`; inside one of the module's namespaces. */
  path: string;
  handler: (deps: ModuleDeps) => RequestHandler;
  /**
   * The Origin rule the platform enforces before the handler (Phase 0 §4.11.4). `required` refuses a
   * request with no Origin or another one; `same_if_sent` refuses another one. A route at or under
   * /auth, on either surface, must declare one.
   */
  origin?: "required" | "same_if_sent";
}

export interface TypeRegistration {
  type: string;
  jobRequired: boolean;
}

export interface ModuleRegistration {
  /** The module's schema name, for example `review_centre`. */
  name: string;
  /** Key = an /api/v1 namespace it owns, for example `/jobs`; mounted behind platform-token auth. */
  apiRouters?: Readonly<Record<string, (deps: ModuleDeps) => Router>>;
  /** Key = a /portal/v1 namespace; mounted behind portal-token auth. */
  portalRouters?: Readonly<Record<string, (deps: ModuleDeps) => Router>>;
  /** Each must be listed in that phase's specification. */
  publicRoutes?: readonly PublicRoute[];
  /** Built by the worker only. */
  subscribers?: (deps: ModuleDeps) => readonly Subscriber[];
  /**
   * Phase 6 §4.1: periodic tasks, built and run by the worker only. Their `deps.runInTransaction`
   * refuses: a task opens units with `job.runInTransaction`.
   */
  workerTasks?: (deps: ModuleDeps) => readonly WorkerTask[];
  /** The audit catalogue (§4.4). */
  auditEntryTypes?: readonly TypeRegistration[];
  /** The event catalogue (§4.4). */
  producesEvents?: readonly TypeRegistration[];
  /** Ports this module calls (it defines them). */
  requiresPorts?: readonly PortToken<unknown>[];
  /** Ports this module calls through `ports.find`, which may have no provider (Phase 0 §4.11.9). */
  optionalPorts?: readonly PortToken<unknown>[];
  /** Platform members this module asks for (Phase 0 §4.11.3). Only the modules the platform lists. */
  capabilities?: readonly Capability[];
  /** Ports this module implements (defined elsewhere). */
  providesPorts?: readonly PortBinding<unknown>[];
}

/**
 * Everything a module's factories receive from the platform. It carries no connection
 * string, pool, database handle, key or secret, and no other configuration value (R2-04, R2-07).
 */
export interface ModuleDeps {
  /** Bound to this module's registration name (R3-10). */
  readonly runInTransaction: RunInTransaction;
  /** A view of the caller's unit bound to this module, for a public function called with another module's `uow` (R3-10). */
  readonly adopt: (uow: UnitOfWork) => UnitOfWork;
  /** The authenticated request's context. Throws MissingRequestContextError where there is none. */
  readonly contextOf: (req: Request) => ExecutionContext;
  /**
   * The session id of the authenticated request, after it passed the authority check of its surface
   * (Phase 0 §4.11.5). Throws MissingRequestContextError on a public route.
   */
  readonly sessionIdOf: (req: Request) => string;
  readonly logger: Logger;
  readonly ports: Ports;
  readonly nodeEnv: NodeEnv;
  /** D-11, Phase 4 spec §6.5: the process's file storage. It refuses every call in the worker and in production. */
  readonly fileStorage: FileStorage;
  /** Set only for a module that declared `auth`, in the API. Built from commit P3a. */
  readonly auth?: AuthCapability;
  /** Set only for a module that declared `portal_auth` (the portal), in the API. */
  readonly portalAuth?: PortalAuthCapability;
  /** Set only for a module that declared `email`, in the API and the worker. Built from commit P3b. */
  readonly email?: EmailCapability;
}
