import path from "node:path";
import { Router } from "express";
import { describe, expect, it, vi } from "vitest";
import type { DbPool } from "../db/client";
import { createLogger } from "../logging/logger";
import { buildRegistries, type BuildRegistriesOptions, type ProcessKind } from "./build-registries";
import { portalAuthorityPort, tenantStatusPort, userAuthorityPort } from "./platform-ports";
import { bind, definePort, type PortToken, type Ports } from "./ports";
import { RegistryError } from "./registry-error";
import type { ModuleDeps, ModuleRegistration } from "./types";
import {
  stubPortalAuthority,
  stubPortalModule,
  stubStatusPort,
  stubTenantModule,
  stubUserAuthority,
} from "../testing/stub-tenant-module";

// PS-15, PS-16 and the namespace rules of section 4.8 (G0-41), without a database: no
// connection is ever made while registries are built.

const pool: DbPool = {
  role: "ledger_app",
  withClient: async () => {
    throw new Error("no database in this test");
  },
  end: async () => undefined,
};
const logger = createLogger({ service: "api", level: "fatal" });

const statusOnly: ModuleRegistration = {
  name: "tenant_stub",
  providesPorts: [bind(tenantStatusPort, () => stubStatusPort())],
};

const authorityOnly: ModuleRegistration = {
  name: "identity_stub",
  providesPorts: [bind(userAuthorityPort, () => stubUserAuthority)],
};

/**
 * The api and worker need both platform ports bound, and an API with portal routers the portal's too:
 * each is added unless the test binds it itself.
 */
function wired(modules: readonly ModuleRegistration[]): ModuleRegistration[] {
  const bound = (name: string) => modules.some((m) => m.providesPorts?.some((p) => p.token.name === name));
  return [
    ...modules,
    ...(bound(tenantStatusPort.name) ? [] : [statusOnly]),
    ...(bound(userAuthorityPort.name) ? [] : [authorityOnly]),
    ...(bound(portalAuthorityPort.name) || !modules.some((m) => m.portalRouters) ? [] : [stubPortalModule()]),
  ];
}

function build(given: readonly ModuleRegistration[], process: ProcessKind = "api", extra: Partial<BuildRegistriesOptions> = {}) {
  const modules = process === "script" ? given : wired(given);
  return buildRegistries({ modules, process, pool, logger, nodeEnv: "test", ...extra });
}

// made-up inputs; nothing here signs or seals
const capabilityInputs = {
  tokenKeys: { privateKey: {} as CryptoKey },
  twoFactorKeys: [{ id: "k1", key: new Uint8Array(32) }],
  appOrigin: "http://localhost:5000",
  emailTransport: { send: async () => undefined },
};

const router = () => Router();
const handler = () => () => undefined;
type PingPort = { ping(uow: unknown): Promise<string> };
const ping = definePort<PingPort>("alpha.ping");
const secret = definePort<{ approve(uow: unknown): Promise<void> }>("alpha.secret", { humanOnly: true });

const alpha = (extra: Partial<ModuleRegistration> = {}): ModuleRegistration => ({
  name: "alpha",
  auditEntryTypes: [{ type: "alpha_entry", jobRequired: false }],
  producesEvents: [{ type: "AlphaRecorded", jobRequired: false }],
  ...extra,
});
const beta = (extra: Partial<ModuleRegistration> = {}): ModuleRegistration => ({ name: "beta", ...extra });
const pingProvider = (name = "beta"): ModuleRegistration => ({
  name,
  providesPorts: [bind(ping, () => ({ ping: async () => "pong" }))],
});

function expectRegistryError(run: () => unknown, ...fragments: string[]) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(RegistryError);
    for (const fragment of fragments) expect((error as Error).message).toContain(fragment);
    return;
  }
  throw new Error("expected a RegistryError");
}

describe("an empty or correct registration", () => {
  it("builds with no modules in both processes", () => {
    for (const process of ["api", "worker"] as const) {
      const registries = build([], process);
      expect(registries.apiRouters).toEqual([]);
      expect(registries.subscribers.size).toBe(0);
      expect(registries.auditCatalogue.size).toBe(0);
    }
  });

  it("collects catalogues, routers, public routes and subscribers, each in its own process", () => {
    const module = alpha({
      apiRouters: { "/__alpha": () => router() },
      portalRouters: { "/__alpha": () => router() },
      publicRoutes: [{ surface: "api", method: "POST", path: "/__alpha/login", handler: () => (_req, res) => void res.end() }],
      subscribers: () => [{ name: "alpha.reactor", eventTypes: ["AlphaRecorded"], tenantStatusPolicy: "active_only", handle: async () => undefined }],
    });
    const api = build([module], "api");
    expect(api.apiRouters.map((r) => r.namespace)).toEqual(["/__alpha"]);
    expect(api.portalRouters.map((r) => r.namespace)).toEqual(["/__alpha"]);
    expect(api.publicRoutes).toHaveLength(1);
    expect(api.subscribers.size).toBe(0);
    expect(api.auditCatalogue.get("alpha_entry")).toEqual({ owner: "alpha", jobRequired: false });

    const worker = build([module], "worker");
    expect(worker.apiRouters).toEqual([]);
    expect(worker.publicRoutes).toEqual([]);
    expect(worker.subscribers.subscribersFor("AlphaRecorded").map((s) => s.subscriber.name)).toEqual(["alpha.reactor"]);
    expect(worker.subscribers.subscribersFor("AlphaRecorded")[0]!.module).toBe("alpha");
  });

  it("the API never calls subscribers factories; the worker never calls router factories", () => {
    const subscribers = vi.fn(() => []);
    const apiFactory = vi.fn(() => router());
    const publicHandler = vi.fn(handler);
    const module = alpha({
      apiRouters: { "/__alpha": apiFactory },
      subscribers,
      publicRoutes: [{ surface: "api", method: "GET", path: "/__alpha/x", handler: publicHandler }],
    });
    build([module], "api");
    expect(subscribers).not.toHaveBeenCalled();
    expect(apiFactory).toHaveBeenCalledTimes(1);
    expect(publicHandler).toHaveBeenCalledTimes(1);
    build([module], "worker");
    expect(subscribers).toHaveBeenCalledTimes(1);
    expect(apiFactory).toHaveBeenCalledTimes(1);
    expect(publicHandler).toHaveBeenCalledTimes(1);
  });

  it("module deps carry the documented members and nothing that is a connection or secret", () => {
    let seen: Record<string, unknown> = {};
    build([
      alpha({
        apiRouters: {
          "/__alpha": (deps) => {
            seen = { ...deps };
            return router();
          },
        },
      }),
    ]);
    expect(Object.keys(seen).sort()).toEqual(["adopt", "contextOf", "fileStorage", "logger", "nodeEnv", "ports", "runInTransaction", "sessionIdOf"]);
    expect(seen.nodeEnv).toBe("test");
  });
});

describe("module names and catalogues", () => {
  it("rejects a bad or duplicate module name", () => {
    expectRegistryError(() => build([{ name: "Bad Name" }]), "Bad Name");
    expectRegistryError(() => build([alpha(), alpha()]), '"alpha" is registered more than once');
  });

  it("(o) one audit entry type, or one event type, registered by two modules", () => {
    expectRegistryError(
      () => build([alpha(), beta({ auditEntryTypes: [{ type: "alpha_entry", jobRequired: false }] })]),
      "alpha_entry",
      "exactly one owner",
    );
    expectRegistryError(
      () => build([alpha(), beta({ producesEvents: [{ type: "AlphaRecorded", jobRequired: true }] })]),
      "AlphaRecorded",
    );
  });
});

describe("namespaces and public routes (G0-41 j to m)", () => {
  it("(j) a namespace claimed by two modules, per surface", () => {
    expectRegistryError(
      () => build([alpha({ apiRouters: { "/jobs": router } }), beta({ apiRouters: { "/jobs": router } })]),
      '"/jobs"',
      '"alpha"',
      '"beta"',
    );
    // the same namespace on different surfaces is fine
    expect(() =>
      build([alpha({ apiRouters: { "/jobs": router } }), beta({ portalRouters: { "/jobs": router } })]),
    ).not.toThrow();
  });

  it.each(["/jobs/x", "jobs", "/", "/Jobs", "/jobs/", "/9jobs", "/job_s", "/_jobs", "/___jobs", "/__"])(
    "(k) the namespace %j is refused",
    (namespace) => {
      expectRegistryError(
        () => build([alpha({ apiRouters: { [namespace]: router } })]),
        "single lower-case path segment",
      );
    },
  );

  it("a leading __ namespace is accepted only under Vitest (production modules never claim one)", () => {
    const probe = alpha({ apiRouters: { "/__x": router } });
    const outside = () => buildRegistries({ modules: [probe, stubTenantModule()], process: "api", pool, logger, nodeEnv: "production", env: {} });
    expect(outside).toThrow(RegistryError);
    expect(outside).toThrow(/single lower-case path segment/);
    expect(() => buildRegistries({ modules: [probe, stubTenantModule()], process: "api", pool, logger, nodeEnv: "production", env: { NODE_ENV: "production" } })).toThrow(RegistryError);
    expect(() => buildRegistries({ modules: [probe, stubTenantModule()], process: "api", pool, logger, nodeEnv: "test", env: { VITEST: "true" } })).not.toThrow();
    // ... and a plain namespace is fine everywhere
    expect(() => buildRegistries({ modules: [alpha({ apiRouters: { "/jobs": router } }), stubTenantModule()], process: "api", pool, logger, nodeEnv: "production", env: {} })).not.toThrow();
  });

  it("(l) a public route outside its module's namespaces, or on the other surface's namespaces", () => {
    const withRoute = (surface: "api" | "portal", path: string) =>
      alpha({
        apiRouters: { "/__alpha": router },
        publicRoutes: [{ surface, method: "POST", path, handler }],
      });
    expectRegistryError(() => build([withRoute("api", "/__beta/login")]), "outside its own namespaces");
    expectRegistryError(() => build([withRoute("portal", "/__alpha/login")]), "outside its own namespaces");
    expectRegistryError(() => build([withRoute("api", "/__alphabet/login")]), "outside its own namespaces");
    expect(() => build([withRoute("api", "/__alpha")])).not.toThrow();
    expect(() => build([withRoute("api", "/__alpha/login")])).not.toThrow();
  });

  it("(m) two public routes with the same surface, method and path", () => {
    const routes = (...methods: ("POST" | "GET")[]) =>
      alpha({
        apiRouters: { "/__alpha": router },
        publicRoutes: methods.map((method) => ({ surface: "api" as const, method, path: "/__alpha/login", handler })),
      });
    expectRegistryError(() => build([routes("POST", "POST")]), "POST /__alpha/login");
    expect(() => build([routes("POST", "GET")])).not.toThrow();
  });

  it("refuses a public route path that is a pattern or has an unknown method", () => {
    for (const path of ["/__alpha/:id", "/__alpha/*", "/__alpha//x", "__alpha/x", "/__alpha/x?y"]) {
      expectRegistryError(
        () =>
          build([
            alpha({
              apiRouters: { "/__alpha": router },
              publicRoutes: [{ surface: "api", method: "POST", path, handler }],
            }),
          ]),
        "not an exact path",
      );
    }
    expectRegistryError(
      () =>
        build([
          alpha({
            apiRouters: { "/__alpha": router },
            publicRoutes: [{ surface: "api", method: "TRACE" as never, path: "/__alpha/x", handler }],
          }),
        ]),
      "unknown method",
    );
  });
});

describe("subscribers (PS-15, G0-41 a, b, n)", () => {
  const handle = async () => undefined;
  const withSubscribers = (...subscribers: { name: string; eventTypes: string[] }[]) =>
    alpha({ subscribers: () => subscribers.map((s) => ({ ...s, tenantStatusPolicy: "any", handle })) });

  it("(a) two subscribers with the same name, within or across modules", () => {
    expectRegistryError(
      () =>
        build(
          [withSubscribers({ name: "alpha.x", eventTypes: ["AlphaRecorded"] }, { name: "alpha.x", eventTypes: ["AlphaRecorded"] })],
          "worker",
        ),
      '"alpha.x"',
    );
    expectRegistryError(
      () =>
        build(
          [
            withSubscribers({ name: "alpha.x", eventTypes: ["AlphaRecorded"] }),
            beta({ subscribers: () => [{ name: "alpha.x", eventTypes: ["AlphaRecorded"], tenantStatusPolicy: "any", handle }] }),
          ],
          "worker",
        ),
      '"alpha.x"',
    );
  });

  it("(b) a subscriber with no event types", () => {
    expectRegistryError(
      () => build([withSubscribers({ name: "alpha.x", eventTypes: [] })], "worker"),
      '"alpha.x"',
      "no event types",
    );
  });

  it("(n) a subscriber to an unregistered event type", () => {
    expectRegistryError(
      () => build([withSubscribers({ name: "alpha.x", eventTypes: ["Misspelt"] })], "worker"),
      '"alpha.x"',
      '"Misspelt"',
    );
  });

  it.each(["x", "Alpha.x", "alpha.", "alpha.x y", "alpha..x", "alpha.1x", "alpha.x.y"])("refuses the name %j", (name) => {
    expectRegistryError(
      () => build([withSubscribers({ name, eventTypes: ["AlphaRecorded"] })], "worker"),
      "<module>.<purpose>",
    );
  });

  it("refuses an event type that is not PascalCase, or listed twice", () => {
    expectRegistryError(
      () => build([withSubscribers({ name: "alpha.x", eventTypes: ["alpha_recorded"] })], "worker"),
      "PascalCase",
    );
    expectRegistryError(
      () => build([withSubscribers({ name: "alpha.x", eventTypes: ["AlphaRecorded", "AlphaRecorded"] })], "worker"),
      "twice",
    );
  });

  it("subscribersFor returns subscribers in registration order", () => {
    const registries = build(
      [
        withSubscribers(
          { name: "alpha.first", eventTypes: ["AlphaRecorded"] },
          { name: "alpha.second", eventTypes: ["AlphaRecorded"] },
        ),
        beta({ subscribers: () => [{ name: "beta.third", eventTypes: ["AlphaRecorded"], tenantStatusPolicy: "active_only", handle }] }),
      ],
      "worker",
    );
    expect(registries.subscribers.subscribersFor("AlphaRecorded").map((s) => s.subscriber.name)).toEqual([
      "alpha.first",
      "alpha.second",
      "beta.third",
    ]);
    expect(registries.subscribers.subscribersFor("Unknown")).toEqual([]);
  });
});

describe("ports (PS-16, G0-41 c to h, p)", () => {
  it("(c) a required port with no provider", () => {
    expectRegistryError(() => build([alpha({ requiresPorts: [ping] })]), '"alpha.ping"', "no module provides it");
  });

  it("(d) two providers for one port", () => {
    expectRegistryError(
      () => build([alpha({ requiresPorts: [ping] }), pingProvider("beta"), pingProvider("gamma")]),
      '"alpha.ping"',
      "two providers",
    );
  });

  it("(e) a provider for a port no module requires", () => {
    expectRegistryError(() => build([pingProvider()]), '"alpha.ping"', "no module requires");
  });

  it("two different tokens with one name", () => {
    const twin = definePort<PingPort>("alpha.ping");
    expectRegistryError(
      () => build([alpha({ requiresPorts: [ping] }), { name: "beta", providesPorts: [bind(twin, () => ({ ping: async () => "x" }))] }]),
      '"alpha.ping"',
      "more than one token",
    );
  });

  it("(f) a provider's create calling deps.ports.get", () => {
    const bad: ModuleRegistration = {
      name: "beta",
      providesPorts: [
        bind(ping, (deps) => {
          deps.ports.get(ping);
          return { ping: async () => "x" };
        }),
      ],
    };
    expectRegistryError(
      () => build([alpha({ requiresPorts: [ping] }), bad]),
      '"alpha.ping"',
      "implementations cannot depend on other ports",
    );
  });

  it("(g) a module asking for a token missing from its requiresPorts", () => {
    expectRegistryError(
      () =>
        build([
          alpha({
            requiresPorts: [ping],
            apiRouters: {
              "/__alpha": (deps) => {
                deps.ports.get(secret);
                return router();
              },
            },
          }),
          pingProvider(),
        ]),
      '"alpha"',
      '"alpha.secret"',
      "requiresPorts",
    );
  });

  it("(h) Ports.get after start-up throws", () => {
    let kept: { get: (token: PortToken<PingPort>) => unknown } | undefined;
    build([
      alpha({
        requiresPorts: [ping],
        apiRouters: {
          "/__alpha": (deps) => {
            kept = deps.ports;
            return router();
          },
        },
      }),
      pingProvider(),
    ]);
    expectRegistryError(() => kept!.get(ping), "after start-up");
  });

  it("(p) a worker subscriber factory asking for a human-only token; the API may hold it", () => {
    const humanProvider: ModuleRegistration = {
      name: "beta",
      providesPorts: [bind(secret, () => ({ approve: async () => undefined }))],
    };
    const subscriber = alpha({
      requiresPorts: [secret],
      subscribers: (deps) => {
        deps.ports.get(secret);
        return [{ name: "alpha.x", eventTypes: ["AlphaRecorded"], tenantStatusPolicy: "any", handle: async () => undefined }];
      },
    });
    expectRegistryError(() => build([subscriber, humanProvider], "worker"), '"alpha.secret"', "human-only", "worker");
    expect(() =>
      build(
        [
          alpha({
            requiresPorts: [secret],
            apiRouters: {
              "/__alpha": (deps) => {
                deps.ports.get(secret);
                return router();
              },
            },
          }),
          humanProvider,
        ],
        "api",
      ),
    ).not.toThrow();
  });

  it("(m1) a look-alike token - same name, humanOnly false - is refused, in the worker and in the API", () => {
    const humanProvider: ModuleRegistration = {
      name: "beta",
      providesPorts: [bind(secret, () => ({ approve: async () => undefined }))],
    };
    const lookAlike = { name: "alpha.secret", humanOnly: false } as unknown as PortToken<never>;
    const worker = alpha({
      requiresPorts: [secret],
      subscribers: (deps) => {
        deps.ports.get(lookAlike);
        return [];
      },
    });
    expectRegistryError(() => build([worker, humanProvider], "worker"), '"alpha.secret"', "not the registered one");
    const api = alpha({
      requiresPorts: [secret],
      apiRouters: {
        "/__alpha": (deps) => {
          deps.ports.get(lookAlike);
          return router();
        },
      },
    });
    expectRegistryError(() => build([api, humanProvider], "api"), '"alpha.secret"', "not the registered one");
    // a frozen copy of the real token is a look-alike too (identity, not shape)
    const copy = { ...secret } as PortToken<never>;
    const copied = alpha({
      requiresPorts: [secret],
      subscribers: (deps) => {
        deps.ports.get(copy);
        return [];
      },
    });
    expectRegistryError(() => build([copied, humanProvider], "worker"), "not the registered one");
  });

  it("a correct wiring hands the requiring module the provider's frozen implementation", () => {
    let got: PingPort | undefined;
    build([
      alpha({
        requiresPorts: [ping],
        apiRouters: {
          "/__alpha": (deps) => {
            got = deps.ports.get(ping);
            return router();
          },
        },
      }),
      pingProvider(),
    ]);
    expect(got).toBeDefined();
    expect(Object.isFrozen(got)).toBe(true);
    expect(Object.keys(got!)).toEqual(["ping"]);
  });

  it("definePort checks its name and roles", () => {
    expect(() => definePort("nodot")).toThrow(/<module>\.<port>/);
    expect(() => definePort("a.b", { roles: [] })).toThrow(/no roles/);
    expect(definePort("a.b", { roles: ["ceo"] })).toMatchObject({ humanOnly: true, roles: ["ceo"] });
    expect(definePort("a.b")).toMatchObject({ humanOnly: false });
  });
});

// Phase 1: the platform's own port (platform.tenantStatus), OQ1-08; G1-73(g).
describe("platform ports", () => {
  const status = {
    getStatus: async () => "active" as const,
    getStatusAndVersion: async () => ({ status: "active" as const, lifecycleVersion: 1 }),
  };
  const tenant: ModuleRegistration = { name: "tenant", providesPorts: [bind(tenantStatusPort, () => status)] };

  it.each(["api", "worker"] as const)("%s: a provider of platform.tenantStatus is accepted and reached only through platformPorts", (process) => {
    const registries = build([tenant], process);
    const port = registries.platformPorts.tenantStatus();
    expect(port).toBeDefined();
    expect(typeof port!.getStatus).toBe("function");
  });

  const unbound = (modules: readonly ModuleRegistration[], process: ProcessKind) => () =>
    buildRegistries({ modules, process, pool, logger, nodeEnv: "test" });

  it.each(["api", "worker"] as const)("%s: unbound is refused, naming the port", (process) => {
    for (const modules of [[], [alpha()]]) {
      expectRegistryError(unbound(modules, process), 'The port "platform.tenantStatus" is required by "platform"');
    }
  });

  it("a module requiring the same token with no provider is named beside the platform", () => {
    expectRegistryError(unbound([alpha({ requiresPorts: [tenantStatusPort] })], "api"), '"platform.tenantStatus"', '"alpha", "platform"');
  });

  it("the script kind starts unbound", () => {
    expect(unbound([], "script")).not.toThrow();
  });

  it("a different token under the platform's name is refused", () => {
    const imposter = definePort<object>("platform.tenantStatus");
    expectRegistryError(() => build([alpha({ providesPorts: [bind(imposter, () => ({}))] })]), "more than one token");
  });

  it.each(["api", "worker", "script"] as const)("%s: the module name \"platform\" is reserved", (process) => {
    expectRegistryError(() => build([{ name: "platform" }], process), '"platform" is reserved');
    // the case the reservation closes: a module of that name with an unprovided required port
    expectRegistryError(() => build([{ name: "platform", requiresPorts: [ping] }], process), '"platform" is reserved');
  });

  it("(G1-73 g) a script runtime wires none: the accessor throws RegistryError, even with a provider", () => {
    for (const modules of [[], [tenant]]) {
      expectRegistryError(() => build(modules, "script").platformPorts.tenantStatus(), "script runtime");
    }
  });
});

// Phase 2: optional requirements (PA2-10, Phase 0 spec 4.11.9), the optional platform.userAuthority
// port (4.11.5) and capability declarations (4.11.3).
describe("optional ports", () => {
  const asking = (extra: Partial<ModuleRegistration>, use: (ports: Ports) => void): ModuleRegistration =>
    alpha({
      apiRouters: { "/alpha": (deps) => (use(deps.ports), Router()) },
      ...extra,
    });

  it("find answers the implementation of an optional or a required port, and undefined with no provider", () => {
    for (const list of ["optionalPorts", "requiresPorts"] as const) {
      let found: PingPort | undefined;
      build([asking({ [list]: [ping] }, (ports) => (found = ports.find(ping))), pingProvider()]);
      expect(typeof found?.ping).toBe("function");
    }
    let absent: unknown = "unset";
    build([asking({ optionalPorts: [ping] }, (ports) => (absent = ports.find(ping)))]);
    expect(absent).toBeUndefined();
  });

  it("a required port with no provider still stops start-up", () => {
    expectRegistryError(() => build([alpha({ requiresPorts: [ping] })]), '"alpha.ping"', "no module provides it");
  });

  it("find refuses a port the module does not list, and get refuses one that is only optional", () => {
    expectRegistryError(() => build([asking({}, (ports) => ports.find(ping)), pingProvider(), beta({ name: "gamma", requiresPorts: [ping] })]), "optionalPorts or requiresPorts");
    expectRegistryError(() => build([asking({ optionalPorts: [ping] }, (ports) => ports.get(ping)), pingProvider()]), "not in its requiresPorts");
  });

  it("find refuses a look-alike token, with and without a provider", () => {
    const other = definePort<PingPort>("alpha.ping");
    for (const providers of [[], [pingProvider()]]) {
      expectRegistryError(
        () => build([asking({ optionalPorts: [ping] }, (ports) => ports.find(other)), ...providers]),
        "not the registered one",
      );
    }
  });

  it("find refuses a human-only port in the worker, and works only while the module is being built", () => {
    const listening = (use: (ports: Ports) => void) =>
      alpha({ optionalPorts: [secret], subscribers: (deps) => (use(deps.ports), []) });
    expectRegistryError(() => build([listening((ports) => ports.find(secret))], "worker"), "human-only");
    let kept: Ports | undefined;
    build([listening((ports) => (kept = ports))], "worker");
    expectRegistryError(() => kept!.find(secret), "after start-up");
  });

  it("find throws while port implementations are being created", () => {
    const early: ModuleRegistration = {
      name: "beta",
      optionalPorts: [ping],
      providesPorts: [bind(ping, (deps) => (deps.ports.find(ping), { ping: async () => "x" }))],
    };
    expectRegistryError(() => build([early]), "implementations cannot depend on other ports");
  });

  it("one module may not list a port as both required and optional, in any process", () => {
    for (const process of ["api", "worker", "script"] as const) {
      expectRegistryError(() => build([alpha({ requiresPorts: [ping], optionalPorts: [ping] }), pingProvider()], process), "both required and optional");
    }
  });

  it("an optional port still refuses two providers", () => {
    expectRegistryError(() => build([alpha({ optionalPorts: [ping] }), pingProvider(), pingProvider("gamma")]), "two providers");
  });
});

describe("platform.userAuthority is required", () => {
  const given = (modules: ModuleRegistration[], process: ProcessKind) =>
    buildRegistries({ modules, process, pool, logger, nodeEnv: "test" });

  it.each(["api", "worker"] as const)("%s: no provider stops start-up, and one is resolved", (process) => {
    expectRegistryError(() => given([statusOnly], process), '"platform.userAuthority"', '"platform"', "no module provides it");
    const port = given([statusOnly, authorityOnly], process).platformPorts.userAuthority();
    expect(Object.keys(port).sort()).toEqual(["check", "lockAndConfirm"]);
  });

  it.each(["api", "worker"] as const)("%s: with both platform ports missing, the status port is the one named", (process) => {
    expectRegistryError(() => given([], process), '"platform.tenantStatus"', "no module provides it");
  });

  it("a different token under its name is refused", () => {
    const imposter = definePort<object>("platform.userAuthority");
    expectRegistryError(() => build([alpha({ providesPorts: [bind(imposter, () => ({}))] })]), "more than one token");
  });

  it("a script runtime needs no provider and wires none", () => {
    expect(() => given([], "script")).not.toThrow();
    expectRegistryError(() => given([authorityOnly], "script").platformPorts.userAuthority(), "script runtime");
  });
});

describe("capability declarations", () => {
  it.each(["api", "worker", "script"] as const)("%s: identity may declare auth and email", (process) => {
    expect(() => build([{ name: "identity", capabilities: ["auth", "email"] }], process, capabilityInputs)).not.toThrow();
  });

  it("api: auth without its keys stops start-up; a worker and a script need none", () => {
    const identity: ModuleRegistration = { name: "identity", capabilities: ["auth"] };
    expectRegistryError(() => build([identity]), 'capability "auth"');
    expectRegistryError(() => build([identity], "api", { tokenKeys: capabilityInputs.tokenKeys, twoFactorKeys: [] }), 'capability "auth"');
    expect(() => build([identity], "worker")).not.toThrow();
    expect(() => build([identity], "script")).not.toThrow();
  });

  it("api: portal_auth without the portal's key stops start-up; a worker and a script need none", () => {
    const portal: ModuleRegistration = { name: "portal", capabilities: ["portal_auth"] };
    // the staff keys are no substitute
    expectRegistryError(() => build([portal], "api", capabilityInputs), 'capability "portal_auth"');
    expect(() => build([portal], "api", { portalTokenKey: new Uint8Array(32) })).not.toThrow();
    expect(() => build([portal], "worker")).not.toThrow();
    expect(() => build([portal], "script")).not.toThrow();
  });

  it("an API whose only password user is the portal starts the threads", async () => {
    const portal: ModuleRegistration = { name: "portal", capabilities: ["portal_auth"] };
    const broken = { portalTokenKey: new Uint8Array(32), passwordThreadOptions: { file: path.resolve("no-such-thread.cjs") } };
    await expect(build([portal], "api", broken).startPasswords()).rejects.toThrow("No password thread");
  });

  it("only an API with deps.auth starts password threads", async () => {
    const identity: ModuleRegistration = { name: "identity", capabilities: ["auth"] };
    // a thread file that cannot run: starting anything at all would reject
    const broken = { ...capabilityInputs, passwordThreadOptions: { file: path.resolve("no-such-thread.cjs") } };
    await expect(build([identity], "api", broken).startPasswords()).rejects.toThrow("No password thread");
    await expect(build([identity], "worker", broken).startPasswords()).resolves.toBeUndefined();
    await expect(build([identity], "script", broken).startPasswords()).resolves.toBeUndefined();
    await expect(build([alpha()], "api", broken).startPasswords()).resolves.toBeUndefined();
  });

  it.each(["api", "worker"] as const)("%s: email without its origin and transport stops start-up", (process) => {
    const identity: ModuleRegistration = { name: "identity", capabilities: ["email"] };
    const { appOrigin, emailTransport } = capabilityInputs;
    expectRegistryError(() => build([identity], process), 'capability "email"');
    expectRegistryError(() => build([identity], process, { appOrigin }), 'capability "email"');
    expectRegistryError(() => build([identity], process, { emailTransport }), 'capability "email"');
    expect(() => build([identity], process, { appOrigin, emailTransport })).not.toThrow();
    expect(() => build([identity], "script")).not.toThrow();
  });

  it.each(["api", "worker"] as const)("%s: deps.auth exists only in the API, only for a module that declares it", (process) => {
    const seen = new Map<string, Record<string, unknown>>();
    const record = (name: string) => (deps: object) => void seen.set(name, { ...deps });
    const observed = (name: string, extra: Partial<ModuleRegistration>): ModuleRegistration => ({
      ...extra,
      name,
      apiRouters: { [`/__${name}`]: (deps) => (record(name)(deps), router()) },
      subscribers: (deps) => (record(name)(deps), []),
    });
    build([observed("identity", { capabilities: ["auth", "email"] }), observed("beta", {})], process, capabilityInputs);
    expect("email" in seen.get("identity")!).toBe(true);
    expect("email" in seen.get("beta")!).toBe(false);
    expect("auth" in seen.get("identity")!).toBe(process === "api");
    expect("auth" in seen.get("beta")!).toBe(false);
    if (process === "api") {
      expect(Object.keys(seen.get("identity")!.auth as object).sort()).toEqual(
        ["open", "passwords", "runForSend", "runWithoutCompany", "seal", "signAccessToken", "systemContext", "userContext"],
      );
    }
  });


  it.each(["api", "worker", "script"] as const)("%s: another module, or an unknown capability, stops start-up", (process) => {
    for (const capability of ["auth", "email", "portal_auth"] as const) {
      expectRegistryError(() => build([alpha({ capabilities: [capability] })], process), `may not declare the capability "${capability}"`);
    }
    // PA6a-01: each side's signer is its own
    expectRegistryError(() => build([{ name: "portal", capabilities: ["auth"] }], process), 'may not declare the capability "auth"');
    expectRegistryError(() => build([{ name: "identity", capabilities: ["portal_auth"] }], process), 'may not declare the capability "portal_auth"');
    expectRegistryError(
      () => build([{ name: "identity", capabilities: ["toString" as "auth"] }], process),
      "unknown capability",
    );
  });
});

// Phase 4 spec §4.17: a port implementation may use the ports its binding lists in `uses`.
describe("a port implementation that uses other ports", () => {
  type AnyPort = { run(uow: unknown): Promise<void> };
  const token = (name: string, options: { humanOnly?: boolean } = {}) => definePort<AnyPort>(name, options);
  const one = token("one.run");
  const two = token("two.run");
  const three = token("three.run");
  const four = token("four.run");
  const impl = (): AnyPort => ({ run: async () => undefined });

  /** A module that provides `provides`, using `uses`, and lists in `requires` and `optional` what it may. */
  interface Spec {
    name: string;
    provides: PortToken<AnyPort>;
    uses?: PortToken<unknown>[];
    requires?: PortToken<AnyPort>[];
    optional?: PortToken<AnyPort>[];
    create?: (deps: ModuleDeps) => void;
  }
  const provider = ({ name, provides, uses, requires, optional, create }: Spec): ModuleRegistration => ({
    name,
    requiresPorts: requires ?? (uses as PortToken<AnyPort>[] | undefined) ?? [],
    optionalPorts: optional ?? [],
    providesPorts: [bind(provides, (deps) => (create?.(deps), impl()), uses === undefined ? {} : { uses })],
  });
  /** Requires the ports no other module in the test does, so that none is "provided but not required". */
  const consumer = (...requires: PortToken<AnyPort>[]): ModuleRegistration => ({ name: "consumer", requiresPorts: requires });

  it("leaves a binding without uses as it was: the module's own deps, and no new member", () => {
    expect("uses" in bind(one, impl)).toBe(false);
    expect("uses" in bind(one, impl, { uses: [] })).toBe(false);
    let atCreate: ModuleDeps | undefined;
    let atRouter: ModuleDeps | undefined;
    build([
      {
        ...provider({ name: "first", provides: one, create: (deps) => (atCreate = deps) }),
        apiRouters: { "/__first": (deps) => ((atRouter = deps), router()) },
      },
      consumer(one),
    ]);
    expect(atCreate).toBe(atRouter);
  });

  it("creates a used port first, and otherwise keeps the order the providers are listed in", () => {
    const made: string[] = [];
    const note = (name: string) => () => void made.push(name);
    build([
      provider({ name: "first", provides: one, uses: [three], create: note("one") }),
      provider({ name: "second", provides: two, create: note("two") }),
      provider({ name: "third", provides: three, uses: [four], create: note("three") }),
      provider({ name: "fourth", provides: four, create: note("four") }),
      consumer(one, two),
    ]);
    expect(made).toEqual(["four", "three", "one", "two"]);
  });

  it.each(["api", "worker"] as const)("%s: gives create the very implementation a module gets, from get and find", (process) => {
    const seen: unknown[] = [];
    let atModule: unknown;
    let platform: unknown;
    const registries = build(
      [
        provider({
          name: "first",
          provides: one,
          uses: [two, userAuthorityPort],
          create: (deps) => seen.push(deps.ports.get(two), deps.ports.find(two), deps.ports.get(userAuthorityPort)),
        }),
        provider({ name: "second", provides: two }),
        {
          name: "consumer",
          requiresPorts: [one, two],
          apiRouters: { "/__consumer": (deps) => ((atModule = deps.ports.get(two)), router()) },
          subscribers: (deps) => ((atModule = deps.ports.get(two)), []),
        },
      ],
      process,
    );
    platform = registries.platformPorts.userAuthority();
    expect(seen[0]).toBe(atModule);
    expect(seen[1]).toBe(atModule);
    expect(seen[2]).toBe(platform);
    expect(platform).not.toBe(stubUserAuthority); // the wrapped and guarded one
  });

  it("refuses a token the binding does not list, with the message of before", () => {
    for (const ask of ["get", "find"] as const) {
      expectRegistryError(
        () =>
          build([
            provider({
              name: "first",
              provides: one,
              uses: [two],
              requires: [two, three],
              create: (deps) => deps.ports[ask](three),
            }),
            provider({ name: "second", provides: two }),
            provider({ name: "third", provides: three }),
            consumer(one),
          ]),
        '"first"',
        '"three.run"',
        "implementations cannot depend on other ports",
      );
    }
  });

  it("refuses a look-alike of a used port, in uses and in create", () => {
    const lookAlike = token("two.run");
    const second = provider({ name: "second", provides: two });
    expectRegistryError(
      () => build([provider({ name: "first", provides: one, uses: [lookAlike], requires: [two] }), second, consumer(one)]),
      '"two.run"',
      "more than one token",
    );
    expectRegistryError(
      () =>
        build([
          provider({ name: "first", provides: one, uses: [two], create: (deps) => deps.ports.get(lookAlike) }),
          second,
          consumer(one),
        ]),
      "not the registered one",
    );
  });

  it.each(["api", "worker"] as const)("%s: refuses a used port in neither of the module's lists, by name", (process) => {
    expectRegistryError(
      () =>
        build(
          [
            provider({ name: "first", provides: one, uses: [two], requires: [] }),
            provider({ name: "second", provides: two }),
            consumer(one, two),
          ],
          process,
        ),
      '"one.run"',
      '"first"',
      '"two.run"',
      "neither",
    );
  });

  it("names a used port its module forgot to list, though no other module lists it either", () => {
    expectRegistryError(
      () =>
        build([
          provider({ name: "first", provides: one, uses: [two], requires: [] }),
          provider({ name: "second", provides: two }),
          consumer(one),
        ]),
      '"one.run"',
      '"two.run"',
      "neither",
    );
  });

  it("gives an optional used port from find, undefined where nothing provides it, and never from get", () => {
    const found: unknown[] = [];
    const first = (create: (deps: ModuleDeps) => void) =>
      provider({ name: "first", provides: one, uses: [two], requires: [], optional: [two], create });
    build([first((deps) => found.push(deps.ports.find(two))), consumer(one)]);
    build([first((deps) => found.push(deps.ports.find(two))), provider({ name: "second", provides: two }), consumer(one)]);
    expect(found[0]).toBeUndefined();
    expect(Object.keys(found[1] as object)).toEqual(["run"]);
    for (const others of [[], [provider({ name: "second", provides: two })]]) {
      expectRegistryError(
        () => build([first((deps) => deps.ports.get(two)), ...others, consumer(one)]),
        '"two.run"',
        "not in its requiresPorts",
      );
    }
  });

  const hidden = token("hidden.run", { humanOnly: true });
  const guardedUser = token("guarded.run", { humanOnly: true });

  it.each(["api", "worker"] as const)("%s: a port that is not human-only may not use a human-only one", (process) => {
    expectRegistryError(
      () =>
        build(
          [
            provider({ name: "first", provides: one, uses: [hidden] }),
            provider({ name: "second", provides: hidden }),
            consumer(one),
          ],
          process,
        ),
      '"one.run"',
      '"hidden.run"',
      "human-only",
    );
  });

  it.each(["api", "worker"] as const)("%s: a human-only port may use a human-only one", (process) => {
    let got: unknown;
    build(
      [
        provider({ name: "first", provides: guardedUser, uses: [hidden], create: (deps) => (got = deps.ports.get(hidden)) }),
        provider({ name: "second", provides: hidden }),
        consumer(guardedUser),
      ],
      process,
    );
    expect(Object.keys(got as object)).toEqual(["run"]);
  });

  it("no subscriber reaches a human-only port, its own module's deps and a kept view included", () => {
    let kept: Ports | undefined;
    const module = (ask: (ports: Ports) => void): ModuleRegistration => ({
      ...provider({ name: "first", provides: guardedUser, uses: [hidden], create: (deps) => (kept = deps.ports) }),
      subscribers: (deps) => (ask(deps.ports), []),
    });
    const second = provider({ name: "second", provides: hidden });
    const consumers = consumer(guardedUser);
    for (const ask of [(p: Ports) => p.get(hidden), (p: Ports) => p.find(hidden)]) {
      expectRegistryError(() => build([module(ask), second, consumers], "worker"), "human-only port", "in the worker");
    }
    for (const ask of [() => kept!.get(hidden), () => kept!.find(hidden)]) {
      expectRegistryError(() => build([module(ask), second, consumers], "worker"), "after its implementation was created");
    }
  });

  it("closes a binding's view when its create returns or throws", () => {
    let kept: Ports | undefined;
    const keeper = (extra: (deps: ModuleDeps) => void = () => undefined) =>
      provider({ name: "first", provides: one, uses: [two], create: (deps) => ((kept = deps.ports), extra(deps)) });
    const second = provider({ name: "second", provides: two });
    const refused = () => {
      for (const ask of ["get", "find"] as const) {
        expectRegistryError(() => kept![ask](two), "after its implementation was created");
      }
    };
    build([keeper(), second, consumer(one)]);
    refused();
    // While a later implementation is created, and while routers are built.
    let later = 0;
    build([
      keeper(),
      second,
      provider({ name: "third", provides: three, create: () => (refused(), (later += 1)) }),
      { ...consumer(one, three), apiRouters: { "/__consumer": () => (refused(), (later += 1), router()) } },
    ]);
    expect(later).toBe(2);
    kept = undefined;
    expect(() =>
      build([
        keeper(() => {
          throw new Error("create failed");
        }),
        second,
        consumer(one),
      ]),
    ).toThrow("create failed");
    refused();
  });

  it("gives each binding its own frozen ports, over the module's one set of deps", () => {
    const atCreate: ModuleDeps[] = [];
    let atRouter: ModuleDeps | undefined;
    const record = (deps: ModuleDeps) => void atCreate.push(deps);
    build(
      [
        {
          name: "identity",
          capabilities: ["auth"],
          requiresPorts: [three],
          providesPorts: [
            bind(one, (deps) => (record(deps), impl()), { uses: [three] }),
            bind(two, (deps) => (record(deps), impl()), { uses: [three] }),
          ],
          apiRouters: { "/__identity": (deps) => ((atRouter = deps), router()) },
        },
        provider({ name: "third", provides: three }),
        consumer(one, two),
      ],
      "api",
      capabilityInputs,
    );
    expect(atRouter!.auth).toBeDefined();
    for (const deps of atCreate) {
      expect(deps).not.toBe(atRouter);
      expect(Object.isFrozen(deps)).toBe(true);
      expect(Object.isFrozen(deps.ports)).toBe(true);
      expect(deps.ports).not.toBe(atRouter!.ports);
      expect(deps.auth).toBe(atRouter!.auth);
      expect(deps.runInTransaction).toBe(atRouter!.runInTransaction);
      expect(deps.logger).toBe(atRouter!.logger);
    }
    expect(atCreate[0]!.ports).not.toBe(atCreate[1]!.ports);
  });

  it.each([
    ["itself", [["one.run", "one.run"]], '"one.run" -> "one.run"'],
    ["two ports", [["one.run", "two.run"], ["two.run", "one.run"]], '"one.run" -> "two.run" -> "one.run"'],
    [
      "three modules",
      [["one.run", "two.run"], ["two.run", "three.run"], ["three.run", "one.run"]],
      '"one.run" -> "two.run" -> "three.run" -> "one.run"',
    ],
  ] as const)("refuses a cycle through %s, naming the ports, before any create", (_label, edges, message) => {
    const tokens = new Map([one, two, three].map((t) => [t.name, t] as const));
    const create = vi.fn();
    for (const process of ["api", "worker"] as const) {
      expectRegistryError(
        () =>
          build(
            edges.map(([from, to], i) =>
              provider({ name: `module_${"abc"[i]}`, provides: tokens.get(from)!, uses: [tokens.get(to)!], create }),
            ),
            process,
          ),
        "cycle",
        message,
      );
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("a script creates nothing and checks no uses", () => {
    const create = vi.fn();
    build([provider({ name: "first", provides: one, uses: [one], requires: [], create })], "script");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("the platform.portalAuthority port (PA6a-03)", () => {
  const unwired = (modules: readonly ModuleRegistration[], process: ProcessKind) => () =>
    buildRegistries({ modules: [...modules, stubTenantModule()], process, pool, logger, nodeEnv: "test" });
  const served: ModuleRegistration = { name: "portal", portalRouters: { "/__portal": () => router() } };
  const provider: ModuleRegistration = { name: "portal_provider", providesPorts: [bind(portalAuthorityPort, () => stubPortalAuthority)] };

  it("an API with portal routers and no provider does not start", () => {
    expectRegistryError(unwired([served], "api"), 'The port "platform.portalAuthority" is required by "platform"');
    expect(unwired([served, provider], "api")).not.toThrow();
  });

  it("with no portal routers the API starts with no provider, or with one nothing else requires", () => {
    for (const modules of [[], [{ name: "portal", portalRouters: {} }], [provider]]) {
      expect(unwired(modules, "api")).not.toThrow();
    }
    expect(unwired([], "api")().platformPorts.portalAuthority()).toBeUndefined();
    expect(unwired([served, provider], "api")().platformPorts.portalAuthority()).toBeDefined();
  });

  it("the worker mounts no routers: it starts without a provider, and accepts one", () => {
    expect(unwired([served], "worker")).not.toThrow();
    expect(unwired([served, provider], "worker")).not.toThrow();
  });

  it("a different token under its name is refused, and a script runtime wires none", () => {
    const imposter = definePort<object>("platform.portalAuthority");
    expectRegistryError(unwired([alpha({ providesPorts: [bind(imposter, () => ({}))] })], "api"), "more than one token");
    expectRegistryError(() => unwired([provider], "script")().platformPorts.portalAuthority(), "script runtime");
  });
});

describe("public portal routes", () => {
  const portal = (path: string): ModuleRegistration => ({
    name: "portal",
    portalRouters: { "/auth": () => router(), "/authors": () => router(), "/sites": () => router() },
    publicRoutes: [{ surface: "portal", method: "POST", path, origin: "required", handler }],
  });

  it.each(["api", "worker", "script"] as const)("%s: only at or under /auth; elsewhere stops start-up", (process) => {
    const inputs = { appOrigin: "http://localhost:5000" };
    for (const path of ["/sites", "/sites/open", "/authors/list"]) {
      expectRegistryError(() => build([portal(path)], process, inputs), "on the portal outside /auth");
    }
    expect(() => build([portal("/auth/login")], process, inputs)).not.toThrow();
  });
});
