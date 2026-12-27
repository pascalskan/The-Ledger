import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { sql } from "drizzle-orm";
import { Router } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signPlatformToken } from "../auth/jwt";
import { importAuthKeys } from "../auth/keys";
import { createLogger } from "../logging/logger";
import { startApi, type RunningApi } from "../process/start-api";
import { tenantStatusPort, userAuthorityPort } from "../registry/platform-ports";
import { bind } from "../registry/ports";
import type { ModuleRegistration } from "../registry/types";
import { createTestPools, testDatabase, seedCompanies, type TestPools } from "../testing";
import { stubStatusPort, stubUserAuthority, TEST_SESSION_IDS } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";

// PA-02: a client that goes away while the tenant-status lookup is pending. The router still runs,
// but the request's context is dead on arrival, so no unit of work opens and nothing is written.

let pools: TestPools;
let appUrl: string;
beforeAll(async () => {
  testDatabase();
  appUrl = process.env.LEDGER_APP_DATABASE_URL_TEST!;
  pools = createTestPools();
  await pools.owner.withClient(async (c) => {
    await c.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await c.query("CREATE TABLE IF NOT EXISTS uow_probe.disconnect_probe (id uuid PRIMARY KEY, company_id uuid NOT NULL)");
    await c.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await c.query("GRANT SELECT, INSERT ON uow_probe.disconnect_probe TO ledger_runtime");
  });
});
afterAll(async () => {
  await pools.end();
});

let running: RunningApi | undefined;
afterEach(async () => {
  running?.server.closeAllConnections();
  await running?.close();
  running = undefined;
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** An API whose lookup waits for `release`, with a route that writes one row and one audit entry. */
async function api() {
  const lookupStarted = deferred();
  const release = deferred();
  const responseClosed = deferred();
  /** What became of the handler's unit: "written", or the name of the error that refused it. */
  const unit = deferred<string>();

  const probe: ModuleRegistration = {
    name: "probe",
    auditEntryTypes: [{ type: "disconnect_probe_written", jobRequired: false }],
    apiRouters: {
      "/__probe": (deps) =>
        Router().post("/write", async (req, res) => {
          try {
            const context = deps.contextOf(req);
            await deps.runInTransaction(context, async (uow) => {
              const id = randomUUID();
              await uow.tx.execute(sql`INSERT INTO uow_probe.disconnect_probe VALUES (${id}, ${context.companyId})`);
              await uow.audit.append({ entryType: "disconnect_probe_written", sourceObjectType: "probe", sourceObjectId: id });
            });
            unit.resolve("written");
          } catch (error) {
            unit.resolve((error as Error).name);
          }
          res.json({});
        }),
    },
  };
  const tenant: ModuleRegistration = {
    name: "tenant",
    providesPorts: [
      bind(tenantStatusPort, () =>
        stubStatusPort(async () => {
          lookupStarted.resolve();
          await release.promise;
          return "active";
        }),
      ),
      bind(userAuthorityPort, () => stubUserAuthority),
    ],
  };
  running = await startApi({
    modules: [probe, tenant],
    env: { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl, ...testKeyEnv() },
    loadOptions: { appDir: os.tmpdir() },
    exit: vi.fn(),
    logger: createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } }),
    installRunner: vi.fn(),
    port: 0,
  });
  running!.server.on("request", (_req, res) => res.once("close", () => responseClosed.resolve()));

  const config = running!.config;
  if (config.mode !== "full") throw new Error("expected full mode");
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const token = await signPlatformToken(
    { sub: randomUUID(), company_id: companyId, role: "ceo", email: "ceo@example.test", sid: TEST_SESSION_IDS.ceo },
    (await importAuthKeys(config)).platform,
  );
  const send = () => {
    const request = httpRequest({
      host: "127.0.0.1",
      port: (running!.server.address() as AddressInfo).port,
      method: "POST",
      path: "/api/v1/__probe/write",
      headers: { authorization: `Bearer ${token}` },
    });
    request.on("error", () => undefined); // destroying it is the point of one test
    request.on("response", (response) => response.resume());
    request.end();
    return request;
  };
  const written = async () =>
    pools.owner.withClient(async (c) => {
      const count = async (table: string) =>
        (await c.query(`SELECT count(*)::int AS n FROM ${table} WHERE company_id = $1`, [companyId])).rows[0].n as number;
      return { rows: await count("uow_probe.disconnect_probe"), auditEntries: await count("audit.audit_entries") };
    });
  return { send, written, lookupStarted, release, responseClosed, unit };
}

describe("a client that disconnects during the tenant-status lookup", () => {
  it("the handler's unit is refused as an expired context, and nothing is written", async () => {
    const { send, written, lookupStarted, release, responseClosed, unit } = await api();
    const request = send();
    await lookupStarted.promise;
    request.destroy();
    await responseClosed.promise; // the server has seen it go, and no context exists yet
    release.resolve();

    expect(await unit.promise).toBe("ContextExpiredError");
    expect(await written()).toEqual({ rows: 0, auditEntries: 0 });
  });

  it("control: the same request from a client that waits writes the row and the entry", async () => {
    const { send, written, lookupStarted, release, unit } = await api();
    send();
    await lookupStarted.promise;
    release.resolve();

    expect(await unit.promise).toBe("written");
    expect(await written()).toEqual({ rows: 1, auditEntries: 1 });
  });
});
