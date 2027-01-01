import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router } from "express";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assertLiveContext, type ExecutionContext } from "../context/execution-context";
import type { UnitOfWork } from "../db/unit-of-work";
import { AppError } from "../errors/app-error";
import { ContextExpiredError } from "../errors/platform-errors";
import { createLogger } from "../logging/logger";
import { startApi, type RunningApi } from "../process/start-api";
import {
  portalAuthorityPort,
  tenantStatusPort,
  userAuthorityPort,
  type PortalAuthority,
  type PortalAuthorityPort,
  type TenantStatus,
} from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { createTestPools, testDatabase, type TestPools } from "../testing";
import { stubUserAuthority } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";
import { importAuthKeys, type AuthKeys } from "./keys";
import { PORTAL_AUDIENCE, signPortalToken, TOKEN_ISSUER } from "./jwt";

// PA6a-03 and PA6a-09, Phase 0 spec §4.11.5: PS-11's authority check and request limit, through the
// running API against the database. The port is a stub; the unit around it is the real one.

const LOCK_KEY = 40_2000_61;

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

interface Options {
  check?: PortalAuthorityPort["check"];
  tenant?: { status: TenantStatus; lifecycleVersion: unknown };
}

async function api(options: Options = {}) {
  const lines: string[] = [];
  const subject = { sub: randomUUID(), company_id: randomUUID(), client_id: randomUUID(), sid: randomUUID(), role: "client" as const };
  const ok = (version = 3): PortalAuthority => ({ clientId: subject.client_id, session: { live: true, tenantLifecycleVersion: version } });
  const seen = { checks: [] as { company: string; accountId: string; sessionId: string }[], handlers: 0 };
  const state = {
    tenant: options.tenant ?? { status: "active" as const, lifecycleVersion: 3 },
    check: options.check ?? (async () => ok()),
  };
  const portal: ModuleRegistration = {
    name: "portal",
    portalRouters: {
      "/__probe": (d) =>
        Router().get("/x", (req, res) => void (seen.handlers++, res.json({ context: d.contextOf(req), sid: d.sessionIdOf(req) }))),
    },
    providesPorts: [
      bind(portalAuthorityPort, () => ({
        check: (uow: UnitOfWork, accountId: string, sessionId: string) => {
          seen.checks.push({ company: uow.context.companyId, accountId, sessionId });
          return state.check(uow, accountId, sessionId);
        },
      })),
    ],
  };
  const others: ModuleRegistration = {
    name: "tenant",
    providesPorts: [
      bind(tenantStatusPort, () => ({
        getStatus: async () => state.tenant.status,
        getStatusAndVersion: async () => state.tenant as { status: TenantStatus; lifecycleVersion: number },
      })),
      bind(userAuthorityPort, () => stubUserAuthority),
    ],
  };
  const started = await startApi({
    modules: [portal, others],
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
  const token = await signPortalToken(subject, keys.portal);
  const get = (bearer = token) => request(started!.app).get("/portal/v1/__probe/x").set("Authorization", `Bearer ${bearer}`);
  return { get, ok, lines, seen, state, keys, subject };
}

const REFUSED = { code: "UNAUTHENTICATED", message: "Authentication is required.", details: {} };
const INVALID = 'Bearer error="invalid_token"';

describe("a portal request that passes", () => {
  it("checks the token's account and session once, under the token's company, and gives the handler the sid", async () => {
    const { get, seen, subject, lines } = await api();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.sid).toBe(subject.sid);
    expect(res.body.context).toMatchObject({
      actor: { kind: "portal_user", portalAccountId: subject.sub, clientId: subject.client_id, role: "client" },
    });
    expect(seen.checks).toEqual([{ company: subject.company_id, accountId: subject.sub, sessionId: subject.sid }]);
    expect(lines.join("")).not.toContain(subject.sid);
  });

  it("a session newer than the cached company version passes", async () => {
    const built = await api();
    built.state.check = async () => built.ok(4);
    expect((await built.get()).status).toBe(200);
  });

  it("asks again on every request: nothing is cached", async () => {
    const { get, seen, state } = await api();
    expect((await get()).status).toBe(200);
    state.check = async () => null;
    expect((await get()).status).toBe(401);
    expect(seen.checks).toHaveLength(2);
  });

  it("runs under a system context that is refused after its unit, with a 2 s statement timeout", async () => {
    let context: ExecutionContext | undefined;
    let timeout: unknown;
    let answer!: PortalAuthority;
    const built = await api({
      check: async (uow) => {
        context = uow.context;
        timeout = (await uow.tx.execute(sql`SELECT current_setting('statement_timeout') AS t`)).rows[0];
        return answer;
      },
    });
    answer = built.ok();
    expect((await built.get()).status).toBe(200);
    expect(context!.actor).toEqual({ kind: "system", component: "platform.portalAuthority" });
    expect(timeout).toEqual({ t: "2s" });
    expect(() => assertLiveContext(context)).toThrow(ContextExpiredError);
  });
});

describe("refusals: the answer of an ended staff session", () => {
  type Answer = (ok: PortalAuthority) => PortalAuthority | null;
  it.each<[string, Answer]>([
    ["no such account", () => null],
    ["another client than the token's", (ok) => ({ ...ok, clientId: randomUUID() })],
    ["an unknown session", (ok) => ({ ...ok, session: null })],
    ["a session that is not live", (ok) => ({ ...ok, session: { live: false, tenantLifecycleVersion: 3 } })],
    ["a session from before a suspension", (ok) => ({ ...ok, session: { live: true, tenantLifecycleVersion: 2 } })],
  ])("%s: 401 UNAUTHENTICATED, nothing about why, no handler", async (_label, answer) => {
    const built = await api();
    built.state.check = async () => answer(built.ok());
    const res = await built.get();
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject(REFUSED);
    expect(res.headers["www-authenticate"]).toBe(INVALID);
    expect(built.seen.handlers).toBe(0);
    expect(built.lines.join("")).not.toContain(built.subject.sid);
  });

  it("a suspended company is refused before the account is asked about", async () => {
    const { get, seen } = await api({ tenant: { status: "suspended", lifecycleVersion: 3 } });
    expect((await get()).status).toBe(403);
    expect(seen.checks).toEqual([]);
  });

  it("a token with no sid is an invalid token: nothing is asked", async () => {
    const { get, seen, keys, subject } = await api();
    const token = await new SignJWT({ company_id: subject.company_id, client_id: subject.client_id, role: "client" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(subject.sub)
      .setIssuer(TOKEN_ISSUER)
      .setAudience(PORTAL_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.portal);
    const res = await get(token);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject(REFUSED);
    expect(seen.checks).toEqual([]);
  });
});

describe("fails closed with a 500", () => {
  async function refused500(options: Options) {
    const built = await api(options);
    const res = await built.get();
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "INTERNAL_ERROR", details: {} });
    expect(built.seen.handlers).toBe(0);
    const log = built.lines.join("");
    expect(log).toContain("\"name\":\"PortalAuthorityCheckError\"");
    expect(log).not.toContain(built.subject.sid);
    return built;
  }

  it.each<[string, PortalAuthorityPort["check"]]>([
    ["throws", async () => Promise.reject(new Error("down"))],
    ["throws an AppError", async () => Promise.reject(new AppError("CONFLICT", 409, "no"))],
    ["answers nothing at all", async () => undefined as never],
    [
      "answers late",
      async (uow) => {
        await uow.tx.execute(sql`SELECT pg_sleep(3)`);
        return null;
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
            return null;
          },
        });
        expect(lines.join("")).toContain("55P03");
      } finally {
        await holder.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
      }
    });
  });

  it("when a lifecycle version is not an integer", async () => {
    const built = await api();
    built.state.check = async () => ({ ...built.ok(), session: { live: true, tenantLifecycleVersion: "3" as never } });
    expect((await built.get()).status).toBe(500);
    expect(built.seen.handlers).toBe(0);
  });
});

describe("the request limit (PA6a-09)", () => {
  it("answers the 61st request of a minute 429 with Retry-After, another account unaffected", async () => {
    const { get, seen, keys, subject, state, ok } = await api();
    // A refused request is not counted against the account: an ended session cannot use up its allowance.
    const live = state.check;
    state.check = async () => null;
    const ended = await signPortalToken({ ...subject, sid: randomUUID() }, keys.portal);
    for (let n = 0; n < 5; n += 1) expect((await get(ended)).status).toBe(401);
    state.check = live;
    for (let n = 0; n < 60; n += 1) expect((await get()).status).toBe(200);
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({ code: "RATE_LIMITED", details: {} });
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(seen.handlers).toBe(60);
    const other = await signPortalToken({ ...subject, sub: randomUUID() }, keys.portal);
    state.check = async () => ok();
    expect((await get(other)).status).toBe(200);
  });
});
