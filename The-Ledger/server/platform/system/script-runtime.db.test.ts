import { randomUUID } from "node:crypto";
import os from "node:os";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../errors/config-error";
import { createLogger } from "../logging/logger";
import { definePort, bind } from "../registry/ports";
import { RegistryError } from "../registry/registry-error";
import type { ModuleRegistration } from "../registry/types";
import { createTestPools, resetDefaultRunnerForTests, testDatabase, type TestPools } from "../testing";
import { createSystemContext, openScriptRuntime, type ScriptRuntime } from "./index";

// PA-03 (A3a): G1-73 at unit level with a FAKE tenant-shaped probe module (the real tenant module
// arrives in Phase 1 job B), against the test database as ledger_app.

let pools: TestPools;
let appUrl: string;
let workerUrl: string;
let ownerUrl: string;
beforeAll(() => {
  testDatabase(); // loads .env for the test database, and runs the guard
  appUrl = process.env.LEDGER_APP_DATABASE_URL_TEST!;
  workerUrl = process.env.LEDGER_WORKER_DATABASE_URL_TEST!;
  ownerUrl = process.env.LEDGER_MIGRATION_DATABASE_URL_TEST!;
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const opened: ScriptRuntime[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((r) => r.close()));
  resetDefaultRunnerForTests();
});

const provisioned = { type: "tenant_provisioned", jobRequired: false };
const readPort = definePort<{ read(): Promise<string> }>("tenant.probeRead");
/** Tenant-shaped: its own types, a port it provides that nobody requires, factories that all throw. */
function probeModule(calls: string[] = []): ModuleRegistration {
  const boom = (name: string) => () => {
    calls.push(name);
    throw new Error(`${name} factory must not be called`);
  };
  return {
    name: "tenant",
    auditEntryTypes: [provisioned],
    producesEvents: [{ type: "TenantProvisioned", jobRequired: false }],
    providesPorts: [bind(readPort, boom("port"))],
    requiresPorts: [definePort<object>("billing.probeCharge")], // nobody provides it
    apiRouters: { "/tenant": boom("apiRouter") },
    portalRouters: { "/tenant": boom("portalRouter") },
    publicRoutes: [{ surface: "api", method: "GET", path: "/tenant/ping", handler: boom("publicRoute") }],
    subscribers: boom("subscribers"),
  };
}

const logger = createLogger({ service: "script", level: "fatal", destination: { write: () => undefined } });
const env = (url: string = appUrl) => ({ NODE_ENV: "test", LEDGER_APP_DATABASE_URL: url });
const loadOptions = { appDir: os.tmpdir() };

async function open(modules: ModuleRegistration[], url?: string): Promise<ScriptRuntime> {
  const runtime = await openScriptRuntime(modules, env(url), { logger, loadOptions });
  opened.push(runtime);
  return runtime;
}

const context = () => createSystemContext(randomUUID(), "tenant-cli");
const entry = (entryType: string) => ({ entryType, sourceObjectType: "probe", sourceObjectId: randomUUID() });
const entriesFor = (id: string) =>
  pools.owner.withClient(async (c) => (await c.query("SELECT entry_type FROM audit.audit_entries WHERE source_object_id = $1", [id])).rows);

describe("openScriptRuntime (G1-73)", () => {
  it("(e)(f) opens with a tenant-shaped module: unwired ports are fine and no factory is called", async () => {
    const calls: string[] = [];
    const runtime = await open([probeModule(calls)]);
    expect(calls).toEqual([]);
    expect(runtime.dbRole).toBe("ledger_app");
    expect(typeof runtime.logger.info).toBe("function");
  });

  it("(a) a registered type is appended, as ledger_app, under a system context", async () => {
    const runtime = await open([probeModule()]);
    const ctx = context();
    const e = entry("tenant_provisioned");
    const role = await runtime.runInTransactionAs("tenant", ctx, async (uow) => {
      await uow.audit.append(e);
      return (await uow.tx.execute(sql`SELECT current_user::text AS role`)).rows[0]!.role;
    });
    expect(role).toBe("ledger_app");
    expect(await entriesFor(e.sourceObjectId)).toEqual([{ entry_type: "tenant_provisioned" }]);
  });

  it("(a)(b) an unregistered type is refused with AuditEntryTypeError and the unit cannot commit", async () => {
    const runtime = await open([probeModule()]);
    const good = entry("tenant_provisioned");
    await expect(
      runtime.runInTransactionAs("tenant", context(), async (uow) => {
        await uow.audit.append(good);
        await uow.audit.append(entry("gate_test_probe")).catch((error) => expect(error).toMatchObject({ name: "AuditEntryTypeError" }));
      }),
    ).rejects.toBeDefined();
    expect(await entriesFor(good.sourceObjectId)).toEqual([]);
  });

  it("(b) with no modules, nothing is registered: even the tenant type is refused", async () => {
    const runtime = await open([]);
    await expect(
      runtime.runInTransactionAs("tenant", context(), (uow) => uow.audit.append(entry("tenant_provisioned"))),
    ).rejects.toMatchObject({ name: "AuditEntryTypeError" });
  });

  it("(c) two registrations claiming one type are a start-up error naming it", async () => {
    const other: ModuleRegistration = { name: "billing", auditEntryTypes: [provisioned] };
    const failure = await openScriptRuntime([probeModule(), other], env(), { logger, loadOptions }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RegistryError);
    expect((failure as Error).message).toContain("tenant_provisioned");
  });

  it("(c) the namespace and public-route checks still run", async () => {
    const clash: ModuleRegistration = { name: "billing", apiRouters: { "/tenant": () => null as never } };
    await expect(openScriptRuntime([probeModule(), clash], env(), { logger, loadOptions })).rejects.toBeInstanceOf(RegistryError);
    const outside: ModuleRegistration = { name: "billing", publicRoutes: [{ surface: "api", method: "GET", path: "/x", handler: () => null as never }] };
    await expect(openScriptRuntime([outside], env(), { logger, loadOptions })).rejects.toBeInstanceOf(RegistryError);
  });

  it("port-token uniqueness is still checked: one name, two tokens", async () => {
    const twin: ModuleRegistration = { name: "billing", requiresPorts: [definePort<object>("tenant.probeRead")] };
    await expect(openScriptRuntime([probeModule(), twin], env(), { logger, loadOptions })).rejects.toThrow("more than one token");
  });

  it("(d) a second open without a reset throws (install-once) and leaves the first usable", async () => {
    const first = await open([probeModule()]);
    await expect(openScriptRuntime([probeModule()], env(), { logger, loadOptions })).rejects.toThrow("already installed");
    await expect(first.runInTransactionAs("tenant", context(), async () => "ok")).resolves.toBe("ok");
    resetDefaultRunnerForTests();
    await expect(open([probeModule()])).resolves.toBeDefined();
  });

  it("installs the runner that carries these catalogues", async () => {
    const installRunner = vi.fn();
    const runtime = await openScriptRuntime([probeModule()], env(), { logger, loadOptions, installRunner });
    opened.push(runtime);
    expect(installRunner).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the worker's URL", () => workerUrl],
    ["the owner's URL", () => ownerUrl],
  ])("refuses %s at open, before anything is written, and installs nothing", async (_label, url) => {
    const installRunner = vi.fn();
    const failure = await openScriptRuntime([probeModule()], env(url()), { logger, loadOptions, installRunner }).catch((e: unknown) => e);
    expect(failure).toMatchObject({ name: "RuntimeRoleError" });
    expect(installRunner).not.toHaveBeenCalled();
    expect((failure as Error).message).not.toContain("postgres://");
  });

  it("a configuration error names the variable and opens nothing", async () => {
    const failure = await openScriptRuntime([probeModule()], { NODE_ENV: "test" }, { logger, loadOptions }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ConfigError);
    expect((failure as ConfigError).variables).toEqual(["LEDGER_APP_DATABASE_URL"]);
  });

  it("close() ends the pool and may be called twice", async () => {
    const runtime = await open([probeModule()]);
    await runtime.close();
    await runtime.close();
    await expect(runtime.runInTransactionAs("tenant", context(), async () => 1)).rejects.toBeDefined();
  });
});
