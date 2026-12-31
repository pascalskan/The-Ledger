import express, { Router } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { loadApiConfig } from "../config";
import type { DbPool } from "../db/client";
import { createLogger } from "../logging/logger";
import { importAuthKeys } from "../auth/keys";
import { buildRegistries, type BuildRegistriesOptions, type ProcessKind } from "../registry/build-registries";
import { RegistryError } from "../registry/registry-error";
import type { ModuleRegistration, PublicRoute } from "../registry/types";
import { stubPortalModule, stubTenantModule } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";
import { createApiApp } from "./app";
import {
  clearPortalRefreshCookie,
  clearRefreshCookie,
  readPortalRefreshCookie,
  readRefreshCookie,
  setPortalRefreshCookie,
  setRefreshCookie,
} from "./refresh-cookie";

// PA2-04, G2-145, Phase 0 §4.11.4: the Origin rule of a public route, and the refresh cookie.

const ORIGIN = "https://app.example.invalid";
const logger = createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } });
const pool: DbPool = { role: "ledger_app", withClient: async () => ({}) as never, end: async () => undefined };

const handled = vi.fn();
const route = (path: string, origin?: PublicRoute["origin"], surface: "api" | "portal" = "api"): PublicRoute => ({
  surface,
  method: "POST",
  path,
  ...(origin === undefined ? {} : { origin }),
  handler: () => async (req, res) => {
    handled(req.body);
    res.status(200).json({ ok: true });
  },
});

const identity = (...publicRoutes: PublicRoute[]): ModuleRegistration => ({
  name: "identity",
  apiRouters: { "/auth": () => Router() },
  publicRoutes,
});

const build = (modules: ModuleRegistration[], process: ProcessKind, extra: Partial<BuildRegistriesOptions> = {}) =>
  buildRegistries({ modules: [...modules, ...(process === "script" ? [] : [stubTenantModule()])], process, pool, logger, nodeEnv: "test", ...extra });

describe("the origin field (G2-145)", () => {
  it.each(["api", "worker", "script"] as const)("%s: a public route at or under /auth with no origin stops start-up", (process) => {
    for (const path of ["/auth", "/auth/login", "/auth/refresh/logout"]) {
      expect(() => build([identity(route(path))], process, { appOrigin: ORIGIN })).toThrow(RegistryError);
    }
  });

  it("an unknown rule stops start-up", () => {
    expect(() => build([identity(route("/auth/login", "any" as never))], "api", { appOrigin: ORIGIN })).toThrow(RegistryError);
  });

  it("a declared origin with none configured stops the API; the worker and a script build without it", () => {
    const module = identity(route("/auth/login", "required"));
    expect(() => build([module], "api")).toThrow(/APP_ORIGIN|application origin/);
    expect(() => build([module], "api", { appOrigin: ORIGIN })).not.toThrow();
    expect(() => build([module], "worker")).not.toThrow();
    expect(() => build([module], "script")).not.toThrow();
  });

  it.each(["api", "worker", "script"] as const)("%s: a portal route at or under /auth declares one too (PA6a-05)", (process) => {
    const portal = (origin?: PublicRoute["origin"]): ModuleRegistration => ({
      name: "identity",
      portalRouters: { "/auth": () => Router() },
      publicRoutes: [route("/auth/login", origin, "portal")],
    });
    expect(() => build([portal()], process, { appOrigin: ORIGIN })).toThrow(/declares no origin/);
    const provided = process === "script" ? [] : [stubPortalModule()];
    expect(() => build([portal("required"), ...provided], process, { appOrigin: ORIGIN })).not.toThrow();
  });

  it("a route elsewhere need declare none", () => {
    const module: ModuleRegistration = {
      name: "identity",
      apiRouters: { "/authors": () => Router() },
      publicRoutes: [route("/authors/list")],
    };
    expect(() => build([module], "api")).not.toThrow();
  });
});

async function app() {
  const config = loadApiConfig(
    { NODE_ENV: "development", LEDGER_APP_DATABASE_URL: "postgresql://ledger_app:pw@127.0.0.1:55432/ledger_test", ...testKeyEnv(), APP_ORIGIN: ORIGIN },
    { appDir: process.cwd() + "/does-not-exist" },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  const modules = [identity(route("/auth/login", "required"), route("/auth/password-reset", "same_if_sent")), stubTenantModule()];
  return createApiApp({ config, logger, db: pool, auth: await importAuthKeys(config), modules });
}

describe("the Origin check", () => {
  it.each([
    ["/auth/login", ORIGIN, 200],
    ["/auth/login", undefined, 403],
    ["/auth/login", "https://evil.example.invalid", 403],
    ["/auth/login", `${ORIGIN}/`, 403],
    ["/auth/login", ORIGIN.toUpperCase(), 403],
    ["/auth/login", "null", 403],
    ["/auth/password-reset", ORIGIN, 200],
    ["/auth/password-reset", undefined, 200],
    ["/auth/password-reset", "https://evil.example.invalid", 403],
    ["/AUTH/LOGIN/", undefined, 403],
  ])("%s with Origin %s answers %i, and only an accepted request reaches the handler", async (path, origin, status) => {
    handled.mockClear();
    const sending = request(await app()).post(`/api/v1${path}`).send({ a: 1 });
    const response = await (origin === undefined ? sending : sending.set("Origin", origin));
    expect(response.status).toBe(status);
    if (status === 403) expect(response.body.error.code).toBe("FORBIDDEN");
    expect(handled.mock.calls).toEqual(status === 200 ? [[{ a: 1 }]] : []);
  });
});

describe("the refresh cookie", () => {
  const read = (header?: string) => readRefreshCookie({ headers: header === undefined ? {} : { cookie: header } } as never);

  it("reads the one cookie of its name", () => {
    expect(read("other=1; ledger_refresh=abc.DEF_-~1; x=ledger_refresh")).toBe("abc.DEF_-~1");
  });

  it.each([
    undefined,
    "",
    "other=1",
    "ledger_refresh=",
    "ledger_refresh=a; ledger_refresh=b",
    "ledger_refresh=a; ledger_refresh=a",
    "ledger_refresh=a;ledger_refresh=",
    "xledger_refresh=a",
    "ledger_refresh=a b",
  ])("answers none for %j", (header) => {
    expect(read(header)).toBeUndefined();
  });

  it("is written and cleared with its attributes, and no Domain", async () => {
    const server = express();
    const now = new Date("2026-01-01T00:00:00Z");
    server.get("/set", (_req, res) => {
      setRefreshCookie(res, "tok.en", new Date(now.getTime() + 604_800_000), now);
      res.end();
    });
    server.get("/clear", (_req, res) => {
      clearRefreshCookie(res);
      res.end();
    });
    const tail = "Path=/api/v1/auth/refresh; HttpOnly; Secure; SameSite=Strict";
    expect((await request(server).get("/set")).headers["set-cookie"]).toEqual([`ledger_refresh=tok.en; Max-Age=604800; ${tail}`]);
    expect((await request(server).get("/clear")).headers["set-cookie"]).toEqual([`ledger_refresh=; Max-Age=0; ${tail}`]);
  });

  it("(PA6a-04) the portal cookie has its own name and path, and neither surface reads the other's", async () => {
    const server = express();
    const now = new Date("2026-01-01T00:00:00Z");
    server.get("/set", (_req, res) => {
      setPortalRefreshCookie(res, "tok.en", new Date(now.getTime() + 604_800_000), now);
      res.end();
    });
    server.get("/clear", (_req, res) => {
      clearPortalRefreshCookie(res);
      res.end();
    });
    const tail = "Path=/portal/v1/auth/refresh; HttpOnly; Secure; SameSite=Strict";
    expect((await request(server).get("/set")).headers["set-cookie"]).toEqual([`ledger_portal_refresh=tok.en; Max-Age=604800; ${tail}`]);
    expect((await request(server).get("/clear")).headers["set-cookie"]).toEqual([`ledger_portal_refresh=; Max-Age=0; ${tail}`]);
    const both = { headers: { cookie: "ledger_refresh=staff; ledger_portal_refresh=portal" } } as never;
    expect([readRefreshCookie(both), readPortalRefreshCookie(both)]).toEqual(["staff", "portal"]);
    const staffOnly = { headers: { cookie: "ledger_refresh=staff" } } as never;
    expect(readPortalRefreshCookie(staffOnly)).toBeUndefined();
  });

  it("refuses a value that could add an attribute, and an expiry that is not a date", () => {
    const res = { append: vi.fn() } as never;
    const later = new Date(Date.now() + 60_000);
    expect(() => setRefreshCookie(res, "a; Domain=evil", later)).toThrow();
    expect(() => setRefreshCookie(res, "a\r\nX: y", later)).toThrow();
    expect(() => setRefreshCookie(res, "a", new Date("never"))).toThrow();
  });
});
