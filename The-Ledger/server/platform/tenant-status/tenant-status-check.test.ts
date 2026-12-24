import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { Router, type RequestHandler } from "express";
import request from "supertest";
import { SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { PLATFORM_AUDIENCE, PORTAL_AUDIENCE, TOKEN_ISSUER, signPlatformToken, signPortalToken } from "../auth/jwt";
import { importAuthKeys, type AuthKeys } from "../auth/keys";
import { loadApiConfig, type FullApiConfig } from "../config";
import type { DbPool } from "../db/client";
import { AppError } from "../errors/app-error";
import { createApiApp } from "../http/app";
import { createLogger } from "../logging/logger";
import { buildRegistries } from "../registry/build-registries";
import type { TenantStatus } from "../registry/platform-ports";
import type { ModuleRegistration } from "../registry/types";
import { stubTenantModule } from "../testing/stub-tenant-module";

// PA-02, Phase 1 spec section 5.6 (1), (4), (5): the check in PS-10 and PS-11, through createApiApp
// with a fake port. The unit of work around the lookup is faked too (tenant-status-lookup.db.test.ts
// and tenant-status-check.db.test.ts cover the real one).

const company = randomUUID();
const PEM = (() => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
})();

function load(cacheMs: string): FullApiConfig {
  const config = loadApiConfig(
    {
      NODE_ENV: "development",
      LEDGER_APP_DATABASE_URL: "postgresql://ledger_app:pw@127.0.0.1:55432/ledger_test",
      JWT_PRIVATE_KEY: PEM.privateKey,
      JWT_PUBLIC_KEY: PEM.publicKey,
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      TENANT_STATUS_CACHE_MS: cacheMs,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  return config;
}

let auth: AuthKeys;
beforeAll(async () => {
  auth = await importAuthKeys(load("5000"));
});

const platformToken = () =>
  signPlatformToken({ sub: randomUUID(), company_id: company, role: "ceo", email: "ceo@example.test" }, auth.platform);
const portalToken = () =>
  signPortalToken({ sub: randomUUID(), company_id: company, client_id: randomUUID(), role: "client" }, auth.portal);

const SURFACES = [
  { mount: "/api/v1", token: platformToken },
  { mount: "/portal/v1", token: portalToken },
] as const;

const MARK = "MARKER-5d1c02";

function build(options: { cacheMs?: string; status?: () => Promise<TenantStatus | null> } = {}) {
  const seen = { lookups: 0, handlers: 0 };
  const state = { status: options.status ?? (async (): Promise<TenantStatus | null> => "active") };
  const handler: RequestHandler = (_req, res) => {
    seen.handlers++;
    res.json({ ok: true });
  };
  const router = () => Router().get("/x", handler);
  const probe: ModuleRegistration = {
    name: "probe",
    apiRouters: { "/__probe": router },
    portalRouters: { "/__probe": router },
    publicRoutes: [{ surface: "api", method: "GET", path: "/__probe/open", handler: () => handler }],
  };
  const lines: string[] = [];
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (c: string) => void lines.push(c) } });
  const db: DbPool = { role: "ledger_app", withClient: async () => ({}) as never, end: async () => undefined };
  const built = buildRegistries({ modules: [probe, stubTenantModule()], process: "api", pool: db, logger, nodeEnv: "test" });
  const app = createApiApp({
    config: load(options.cacheMs ?? "5000"),
    logger,
    db,
    auth,
    registries: {
      ...built,
      runner: { ...built.runner, run: (_module, context, work) => work({ context } as never) },
      platformPorts: {
        tenantStatus: () => ({
          getStatus: () => {
            seen.lookups++;
            return state.status();
          },
        }),
      },
    },
  });
  const records = () => lines.map((l) => JSON.parse(l) as Record<string, any>);
  return { app, seen, state, lines, records };
}

type App = ReturnType<typeof build>["app"];
const call = async (app: App, surface: (typeof SURFACES)[number], token?: string) =>
  request(app)
    .get(`${surface.mount}/__probe/x`)
    .set("Authorization", `Bearer ${token ?? (await surface.token())}`);

describe.each(SURFACES)("the decision on the status, on $mount", (surface) => {
  it("active continues to the handler", async () => {
    const { app, seen } = build();
    const res = await call(app, surface);
    expect(res.status).toBe(200);
    expect(seen).toEqual({ lookups: 1, handlers: 1 });
  });

  it.each([
    ["suspended", 403, "TENANT_SUSPENDED", "This account is suspended.", undefined],
    ["terminated", 403, "TENANT_TERMINATED", "This account has been closed.", undefined],
    [null, 401, "UNAUTHENTICATED", "Authentication is required.", 'Bearer error="invalid_token"'],
  ] as const)("%s is refused with %i %s", async (status, http, code, message, challenge) => {
    const { app, seen, records } = build({ status: async () => status });
    const res = await call(app, surface);
    expect(res.status).toBe(http);
    expect(res.body.error).toMatchObject({ code, message, details: {} });
    expect(res.headers["www-authenticate"]).toBe(challenge);
    expect(seen.handlers).toBe(0);
    expect(records().find((r) => r.message === "request")).toMatchObject({ statusCode: http, companyId: company });
  });

  it.each([
    ["a lock timeout (55P03)", () => Object.assign(new Error(MARK), { code: "55P03" })],
    ["a lock timeout in a cause chain", () => new Error(MARK, { cause: Object.assign(new Error(MARK), { code: "55P03" }) })],
    ["a pool failure", () => Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })],
    ["an AppError", () => new AppError("CONFLICT", 409, MARK)],
    ["an exposable client error", () => Object.assign(new Error(MARK), { expose: true, status: 400 })],
    ["a parser-shaped error", () => Object.assign(new Error(MARK), { type: "entity.too.large" })],
    ["a ZodError", () => z.string().safeParse(1).error!],
  ])("fails closed on %s: 500 with no detail, the cause logged", async (_label, failure) => {
    const { app, seen, records } = build({
      status: async () => {
        throw failure();
      },
    });
    const res = await call(app, surface);
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "INTERNAL_ERROR", message: "An unexpected error occurred.", details: {} });
    expect(res.text).not.toContain(MARK);
    expect(seen.handlers).toBe(0);
    const failed = records().filter((r) => r.message === "Request failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ level: "ERROR", companyId: company });
    expect(failed[0]!.err.cause).toBeDefined();
  });

  it("an unknown status is a 500", async () => {
    const { app, seen } = build({ status: async () => "paused" as never });
    expect((await call(app, surface)).status).toBe(500);
    expect(seen.handlers).toBe(0);
  });

  it("a failure is not cached: the next request after the cause has gone is served", async () => {
    const { app, seen, state } = build({
      status: async () => {
        throw new Error("down");
      },
    });
    expect((await call(app, surface)).status).toBe(500);
    state.status = async () => "active";
    expect((await call(app, surface)).status).toBe(200);
    expect(seen).toEqual({ lookups: 2, handlers: 1 });
  });
});

describe("when there is no lookup", () => {
  const forged = () =>
    new SignJWT({ company_id: company, role: "ceo", email: "ceo@example.test" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(randomUUID())
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(randomBytes(48));
  const anHourAgo = () => Math.floor(Date.now() / 1000) - 3600;
  // Signed with each surface's own key, issuer and audience, so only the expiry is wrong.
  const EXPIRED = {
    "/api/v1": () =>
      new SignJWT({ company_id: company, role: "ceo", email: "ceo@example.test" })
        .setProtectedHeader({ alg: "ES256" })
        .setSubject(randomUUID())
        .setIssuer(TOKEN_ISSUER)
        .setAudience(PLATFORM_AUDIENCE)
        .setIssuedAt(anHourAgo())
        .setExpirationTime(anHourAgo() + 900)
        .sign(auth.platform.privateKey),
    "/portal/v1": () =>
      new SignJWT({ company_id: company, client_id: randomUUID(), role: "client" })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(randomUUID())
        .setIssuer(TOKEN_ISSUER)
        .setAudience(PORTAL_AUDIENCE)
        .setIssuedAt(anHourAgo())
        .setExpirationTime(anHourAgo() + 900)
        .sign(auth.portal),
  };

  it.each(SURFACES)("none on $mount for a missing, malformed, forged, expired or other-surface token", async (surface) => {
    const { app, seen } = build();
    const otherSurfaceToken = surface.mount === "/api/v1" ? portalToken : platformToken;
    expect((await request(app).get(`${surface.mount}/__probe/x`)).status).toBe(401);
    expect((await call(app, surface, "not.a.token")).status).toBe(401);
    expect((await call(app, surface, await forged())).status).toBe(401);
    expect((await call(app, surface, await EXPIRED[surface.mount]())).body.error.code).toBe("TOKEN_EXPIRED");
    expect((await call(app, surface, await otherSurfaceToken())).status).toBe(401);
    expect(seen).toEqual({ lookups: 0, handlers: 0 });
  });

  it("none on a public route", async () => {
    const { app, seen } = build();
    expect((await request(app).get("/api/v1/__probe/open")).status).toBe(200);
    expect(seen.lookups).toBe(0);
  });
});

describe("the process's cache", () => {
  it("is shared by both surfaces", async () => {
    const { app, seen } = build();
    for (const surface of SURFACES) expect((await call(app, surface)).status).toBe(200);
    expect(seen.lookups).toBe(1);
  });

  it("takes its lifetime from the configuration: at 0 every request looks up", async () => {
    const { app, seen, state } = build({ cacheMs: "0" });
    const [apiSurface] = SURFACES;
    expect((await call(app, apiSurface)).status).toBe(200);
    state.status = async () => "suspended";
    expect((await call(app, apiSurface)).status).toBe(403);
    expect(seen.lookups).toBe(2);
  });
});
