import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import express, { Router, type Request, type Response } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadApiConfig } from "../config";
import type { ExecutionContext } from "../context/execution-context";
import { requestId } from "../http/request-id";
import { createLogger } from "../logging/logger";
import { buildRegistries, type Registries } from "../registry/build-registries";
import type { AuthCapability } from "../registry/capabilities";
import type { ModuleDeps, ModuleRegistration } from "../registry/types";
import { createTestPools, seedCompanies, testDatabase, type TestPools } from "../testing";
import { stubTenantModule } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";
import { SEND_CONTEXT_LIMIT_MS } from "./auth-capability";
import { verifyPlatformToken } from "./jwt";
import { importAuthKeys, type AuthKeys } from "./keys";

// PA2-01 and G2-146 against the real runner: what a module gets from deps.auth, used.

let pools: TestPools;
let keys: AuthKeys;
let registries: Registries;
let auth!: AuthCapability;
let run!: ModuleDeps["runInTransaction"];
const companyId = randomUUID();
const user = { companyId, userId: randomUUID(), role: "pm" as const };

beforeAll(async () => {
  pools = createTestPools();
  await seedCompanies(pools.owner, companyId);
  const settings = testDatabase().app;
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: `postgresql://${settings.user}:${encodeURIComponent(settings.password)}@${settings.host}:${settings.port}/${settings.database}`,
      ...testKeyEnv(),
    },
    { appDir: process.cwd() + "/does-not-exist" },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  keys = await importAuthKeys(config);
  const identity: ModuleRegistration = {
    name: "identity",
    capabilities: ["auth"],
    auditEntryTypes: [{ type: "identity_probe", jobRequired: false }],
    apiRouters: {
      "/__identity": (deps) => {
        auth = deps.auth!;
        run = deps.runInTransaction;
        return Router();
      },
    },
  };
  registries = buildRegistries({
    modules: [identity, stubTenantModule()],
    process: "api",
    pool: pools.app,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
    defaultLockTimeoutMs: 1234,
    tokenKeys: keys.platform,
    twoFactorKeys: [{ id: "k1", key: randomBytes(32) }],
  });
  expect(registries.process).toBe("api");
});
afterAll(async () => {
  await pools.end();
});

/** Runs `handler` inside a real request, behind the request-id middleware. */
async function inRequest(handler: (req: Request, res: Response) => Promise<void>) {
  const app = express();
  app.use(requestId);
  let failure: unknown;
  let done!: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  app.get("/x", (req, res) => {
    void handler(req, res)
      .catch((error: unknown) => (failure = error))
      .finally(() => {
        if (!res.writableEnded && !res.destroyed) res.end();
        done();
      });
  });
  const response = await request(app).get("/x").catch(() => undefined);
  await finished;
  if (failure !== undefined) throw failure;
  return response?.headers["x-request-id"] as string | undefined;
}

const auditedUnit = async (context: ExecutionContext) => {
  const sourceObjectId = randomUUID();
  await run(context, (uow) => uow.audit.append({ entryType: "identity_probe", sourceObjectType: "probe", sourceObjectId }));
  const found = await pools.owner.withClient((c) =>
    c.query("SELECT metadata FROM audit.audit_entries WHERE source_object_id = $1", [sourceObjectId]),
  );
  return found.rows[0]?.metadata as { requestId?: string } | undefined;
};

const readOnly = (context: ExecutionContext) => run(context, (uow) => uow.tx.execute(sql`SELECT 1`));
// "destroyed" is set before the "close" event that expires the context: wait for the event
const closed = (res: Response) => new Promise<void>((resolve) => (res.closed ? resolve() : res.once("close", () => resolve())));

describe("contexts from deps.auth, used for units (G2-146)", () => {
  it("carry the request's id, which the audit entry holds", async () => {
    const seen: (string | undefined)[] = [];
    const id = await inRequest(async (req) => {
      seen.push((await auditedUnit(auth.systemContext(req, companyId)))?.requestId);
      seen.push((await auditedUnit(auth.userContext(req, user)))?.requestId);
      await auth.runForSend(req, user, async (context) => {
        seen.push((await auditedUnit(context))?.requestId);
      });
    });
    expect(id).toBeDefined();
    expect(seen).toEqual([id, id, id]);
  });

  it("refuse a unit after the response has finished", async () => {
    let held: ExecutionContext[] = [];
    await inRequest(async (req, res) => {
      held = [auth.systemContext(req, companyId), auth.userContext(req, user)];
      await readOnly(held[0]!);
      res.end();
      await closed(res);
    });
    for (const context of held) await expect(readOnly(context)).rejects.toThrow();
  });

  it("refuse a unit after the response closed early", async () => {
    await inRequest(async (req, res) => {
      const context = auth.userContext(req, user);
      res.destroy();
      await closed(res);
      await expect(readOnly(context)).rejects.toThrow();
    });
  });

  it("runForSend: a unit works after the response has closed, and is refused once the work has settled", async () => {
    let held!: ExecutionContext;
    await inRequest(async (req, res) => {
      res.destroy();
      await closed(res);
      await auth.runForSend(req, user, async (context) => {
        held = context;
        expect(await auditedUnit(context)).toBeDefined();
      });
    });
    await expect(readOnly(held)).rejects.toThrow();
  });

  it("runForSend: a unit is refused after 30 seconds", async () => {
    await inRequest(async (req) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let finish!: () => void;
      let held!: ExecutionContext;
      const running = auth.runForSend(req, user, (context) => {
        held = context;
        return new Promise<void>((resolve) => (finish = resolve));
      });
      vi.advanceTimersByTime(SEND_CONTEXT_LIMIT_MS);
      vi.useRealTimers();
      await expect(readOnly(held)).rejects.toThrow();
      finish();
      await running;
    });
  });
});

describe("units from deps.auth", () => {
  it("carry the API's lock timeout, with and without a company", async () => {
    const read = (tx: { execute: (query: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> }) =>
      tx.execute(sql`SELECT current_setting('lock_timeout') AS lock`).then((result) => result.rows[0]);
    await expect(auth.runWithoutCompany(read)).resolves.toEqual({ lock: "1234ms" });
    await inRequest(async (req) => {
      await expect(run(auth.systemContext(req, companyId), (uow) => read(uow.tx))).resolves.toEqual({ lock: "1234ms" });
    });
  });
});

describe("the access token", () => {
  it("is signed with the platform key and names its session", async () => {
    const sid = randomUUID();
    const token = await auth.signAccessToken({ sub: user.userId, company_id: companyId, role: "pm", email: "pm@example.invalid", sid });
    await expect(verifyPlatformToken(token, keys.platform)).resolves.toMatchObject({ sid, sub: user.userId, company_id: companyId });
  });
});
