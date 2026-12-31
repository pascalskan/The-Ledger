import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router } from "express";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assertLiveContext, type ExecutionContext, type PlatformRole } from "../context/execution-context";
import type { UnitOfWork } from "../db/unit-of-work";
import { AppError } from "../errors/app-error";
import { ContextExpiredError } from "../errors/platform-errors";
import { createLogger } from "../logging/logger";
import { startApi, type RunningApi } from "../process/start-api";
import {
  portalAuthorityPort,
  tenantStatusPort,
  userAuthorityPort,
  type TenantStatus,
  type UserAuthority,
  type UserAuthorityPort,
} from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { createTestPools, testDatabase, type TestPools } from "../testing";
import { testKeyEnv } from "../testing/test-env";
import { importAuthKeys, type AuthKeys } from "./keys";
import { PLATFORM_AUDIENCE, signPlatformToken, signPortalToken, TOKEN_ISSUER } from "./jwt";

// PA2-02, Phase 0 spec §4.11.5: PS-10's user authority check, through the running API against the
// database. The port is a stub; the unit around it is the real one.

const LOCK_KEY = 40_2000_56;

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const running: RunningApi[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((api) => api.close()));
});

function appUrl(): string {
  testDatabase();
  return process.env.LEDGER_APP_DATABASE_URL_TEST!;
}

const portalClient = randomUUID();
/** Every session of every account is live, on this file's lifecycle version. */
const portalStub: ModuleRegistration = {
  name: "portal",
  providesPorts: [
    bind(portalAuthorityPort, () => ({
      check: async () => ({ clientId: portalClient, session: { live: true, tenantLifecycleVersion: 3 } }),
    })),
  ],
};

const ok = (role: PlatformRole = "pm", version = 3): UserAuthority => ({
  status: "active",
  role,
  session: { live: true, tenantLifecycleVersion: version },
});

interface Options {
  /** Absent: no module provides the port. */
  check?: UserAuthorityPort["check"];
  tenant?: { status: TenantStatus; lifecycleVersion: unknown };
}

async function api(options: Options = {}) {
  const lines: string[] = [];
  const seen = { checks: [] as { company: string; userId: string; sessionId: string }[], handlers: 0 };
  const state = {
    tenant: options.tenant ?? { status: "active" as const, lifecycleVersion: 3 },
    check: options.check ?? (async () => ok()),
  };
  const router = () =>
    Router().get("/x", (req, res) => void (seen.handlers++, res.json({ context: deps!.contextOf(req), sid: deps!.sessionIdOf(req) })));
  let deps: Parameters<NonNullable<ModuleRegistration["apiRouters"]>[string]>[0] | undefined;
  const probe: ModuleRegistration = {
    name: "probe",
    apiRouters: {
      "/__probe": (d) => {
        deps = d;
        return router();
      },
    },
    portalRouters: {
      "/__probe": (d) =>
        Router()
          .get("/x", (_req, res) => void (seen.handlers++, res.json({ ok: true })))
          .get("/sid", (req, res) => void res.json({ sid: d.sessionIdOf(req) })),
    },
    publicRoutes: [
      {
        surface: "api",
        method: "GET",
        path: "/__probe/open",
        handler: (d) => (req, res) => void res.json({ sid: d.sessionIdOf(req) }),
      },
    ],
  };
  const tenant: ModuleRegistration = {
    name: "tenant",
    providesPorts: [
      bind(tenantStatusPort, () => ({
        getStatus: async () => state.tenant.status,
        getStatusAndVersion: async () => state.tenant as { status: TenantStatus; lifecycleVersion: number },
      })),
    ],
  };
  const identity: ModuleRegistration = {
    name: "identity",
    providesPorts: [
      bind(userAuthorityPort, () => ({
        check: (uow: UnitOfWork, userId: string, sessionId: string) => {
          seen.checks.push({ company: uow.context.companyId, userId, sessionId });
          return state.check(uow, userId, sessionId);
        },
        lockAndConfirm: async () => undefined,
      })),
    ],
  };
  const started = await startApi({
    modules: [probe, tenant, identity, portalStub],
    env: {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: appUrl(),
      ...testKeyEnv(),
      API_LOCK_TIMEOUT_MS: "300",
      TENANT_STATUS_CACHE_MS: "0",
    },
    loadOptions: { appDir: os.tmpdir() },
    exit: vi.fn(),
    logger: createLogger({ service: "api", level: "debug", destination: { write: (c: string) => void lines.push(c) } }),
    installRunner: vi.fn(),
    listen: false,
  });
  running.push(started!);
  const config = started!.config;
  if (config.mode !== "full") throw new Error("expected full mode");
  const keys: AuthKeys = await importAuthKeys(config);
  const subject = { sub: randomUUID(), company_id: randomUUID(), sid: randomUUID() };
  const token = await signPlatformToken({ ...subject, role: "pm", email: "pm@example.test" }, keys.platform);
  const get = (path = "/api/v1/__probe/x", bearer = token) =>
    request(started!.app).get(path).set("Authorization", `Bearer ${bearer}`);
  return { get, lines, seen, state, keys, subject, app: started!.app };
}

const REFUSED = { code: "UNAUTHENTICATED", message: "Authentication is required.", details: {} };
const INVALID = 'Bearer error="invalid_token"';

describe("a request that passes", () => {
  it("checks the token's user and session once, under the token's company, and gives the handler the sid", async () => {
    const { get, seen, subject, lines } = await api();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.sid).toBe(subject.sid);
    expect(res.body.context).toMatchObject({ actor: { kind: "user", userId: subject.sub, role: "pm" } });
    expect(res.body.context).not.toHaveProperty("sessionId");
    expect(seen.checks).toEqual([{ company: subject.company_id, userId: subject.sub, sessionId: subject.sid }]);
    expect(lines.join("")).not.toContain(subject.sid);
  });

  it("a session newer than the cached company version passes", async () => {
    const { get } = await api({ check: async () => ok("pm", 4) });
    expect((await get()).status).toBe(200);
  });

  it("the check's system context works inside its unit and is refused after it", async () => {
    let context: ExecutionContext | undefined;
    const { get } = await api({
      check: async (uow) => {
        context = uow.context;
        assertLiveContext(uow.context);
        await uow.tx.execute(sql`SELECT 1`);
        return ok();
      },
    });
    expect((await get()).status).toBe(200);
    expect(context!.actor).toEqual({ kind: "system", component: "platform.userAuthority" });
    expect(context!.requestId).toBeDefined();
    expect(() => assertLiveContext(context)).toThrow(ContextExpiredError);
  });

  it("the unit has a 2 s statement timeout", async () => {
    let timeout: unknown;
    const { get } = await api({
      check: async (uow) => {
        timeout = (await uow.tx.execute(sql`SELECT current_setting('statement_timeout') AS t`)).rows[0];
        return ok();
      },
    });
    await get();
    expect(timeout).toEqual({ t: "2s" });
  });
});

describe("refusals", () => {
  it.each<[string, UserAuthority | null]>([
    ["no such user", null],
    ["an invited user", { ...ok(), status: "invited" }],
    ["a deactivated user", { ...ok(), status: "deactivated" }],
    ["a status nothing knows", { ...ok(), status: "paused" as never }],
    ["an unknown session", { ...ok(), session: null }],
    ["no session in the answer", { status: "active", role: "pm" } as never],
    ["a session that is not live", { ...ok(), session: { live: false, tenantLifecycleVersion: 3 } }],
    ["a session from before a suspension", ok("pm", 2)],
    // Each is wrong in a later way too: the earlier check decides the answer.
    ["an inactive user, with a version that is no number", { ...ok("pm", "x" as never), status: "deactivated" }],
    ["an old session, with another role", ok("ceo", 2)],
  ])("%s: 401 UNAUTHENTICATED, nothing about why, no handler", async (_label, authority) => {
    const { get, seen, subject, lines } = await api({ check: async () => authority });
    const res = await get();
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject(REFUSED);
    expect(res.headers["www-authenticate"]).toBe(INVALID);
    expect(seen.handlers).toBe(0);
    expect(lines.join("")).not.toContain(subject.sid);
  });

  it("another role than the token's: 401 TOKEN_EXPIRED", async () => {
    const { get, seen } = await api({ check: async () => ok("worker") });
    const res = await get();
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: "TOKEN_EXPIRED", details: {} });
    expect(res.headers["www-authenticate"]).toBe(INVALID);
    expect(seen.handlers).toBe(0);
  });

  it("a suspended company is refused before the user is asked about", async () => {
    const { get, seen } = await api({ tenant: { status: "suspended", lifecycleVersion: 3 } });
    expect((await get()).status).toBe(403);
    expect(seen.checks).toEqual([]);
  });

  it("a token with no sid, or a malformed one, is an invalid token: nothing is asked", async () => {
    const { get, seen, keys, subject } = await api();
    for (const sid of [undefined, "not-a-uuid", 7]) {
      const token = await new SignJWT({ company_id: subject.company_id, role: "pm", email: "a@b.c", sid })
        .setProtectedHeader({ alg: "ES256" })
        .setSubject(subject.sub)
        .setIssuer(TOKEN_ISSUER)
        .setAudience(PLATFORM_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(keys.platform.privateKey);
      const res = await get(undefined, token);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject(REFUSED);
      expect(res.headers["www-authenticate"]).toBe(INVALID);
    }
    expect(seen.checks).toEqual([]);
  });
});

describe("fails closed with a 500", () => {
  async function refused500(options: Options) {
    const built = await api(options);
    const res = await built.get();
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "INTERNAL_ERROR", details: {} });
    expect(res.headers).not.toHaveProperty("www-authenticate");
    expect(built.seen.handlers).toBe(0);
    const log = built.lines.join("");
    expect(log).toContain("\"name\":\"UserAuthorityCheckError\"");
    expect(log).not.toContain(built.subject.sid);
    return built;
  }

  it.each<[string, UserAuthorityPort["check"]]>([
    ["throws", async () => Promise.reject(new Error("down"))],
    ["throws an AppError", async () => Promise.reject(new AppError("CONFLICT", 409, "no"))],
    ["answers nothing at all", async () => undefined as never],
    [
      "runs a query that fails, the session id among its values",
      async (uow, _userId, sessionId) => {
        await uow.tx.execute(sql`SELECT 1 FROM no_such_table WHERE id = ${sessionId}`);
        return ok();
      },
    ],
    [
      "answers late",
      async (uow) => {
        await uow.tx.execute(sql`SELECT pg_sleep(3)`);
        return ok();
      },
    ],
  ])("when the port %s", async (_label, check) => {
    await refused500({ check });
  });

  it("on a lock timeout: not the 503 a handler's would be", async () => {
    await pools.owner.withClient(async (holder) => {
      await holder.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
      try {
        const { lines } = await refused500({
          check: async (uow) => {
            await uow.tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
            return ok();
          },
        });
        expect(lines.join("")).toContain("55P03");
      } finally {
        await holder.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
      }
    });
  });

  it.each([
    ["the session's", "3", 3],
    ["the company's", 3, "3"],
    ["the company's", 3, undefined],
  ])("when %s lifecycle version is not an integer", async (_label, session, company) => {
    await refused500({
      tenant: { status: "active", lifecycleVersion: company },
      // The role differs too: the version is judged first.
      check: async () => ok("ceo", session as never),
    });
  });
});

describe("where there is no session", () => {
  it("a portal request is not checked as a staff one: the portal's own check admits it, with its sid", async () => {
    const { get, seen, keys, subject } = await api();
    const sid = randomUUID();
    const portal = await signPortalToken(
      { sub: randomUUID(), company_id: subject.company_id, client_id: portalClient, role: "client", sid },
      keys.portal,
    );
    expect((await get("/portal/v1/__probe/x", portal)).status).toBe(200);
    expect((await get("/portal/v1/__probe/sid", portal)).body).toEqual({ sid });
    expect(seen.checks).toEqual([]);
  });

  it("a public route has none either", async () => {
    const { app, seen } = await api();
    expect((await request(app).get("/api/v1/__probe/open")).status).toBe(500);
    expect(seen.checks).toEqual([]);
  });
});
