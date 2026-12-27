import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  bind,
  buildRegistries,
  createLogger,
  createSystemContext,
  createTestPools,
  type Registries,
  type TestPools,
  type UnitOfWork,
  userAuthorityPort,
} from "../../platform/testing/index";
import { tenantModule } from "./index";

// The status port (Phase 1 spec §5.6, UC-08) against the database, reached as the platform reaches
// it: through the registries of the two processes that require it.

// The platform will require this port; nothing here asks it anything.
const authority = {
  name: "probe",
  providesPorts: [bind(userAuthorityPort, () => ({ check: async () => null, lockAndConfirm: async () => {} }))],
};

let pools: TestPools;
let processes: Record<"api" | "worker", Registries>;

beforeAll(() => {
  pools = createTestPools();
  const build = (process: "api" | "worker") =>
    buildRegistries({
      modules: [tenantModule, authority],
      process,
      pool: process === "api" ? pools.app : pools.worker,
      logger: createLogger({ service: process, level: "fatal" }),
      nodeEnv: "test",
    });
  processes = { api: build("api"), worker: build("worker") };
});
afterAll(async () => {
  await pools.end();
});

async function owner(sql: string, values: unknown[] = []): Promise<void> {
  await pools.owner.withClient((client) => client.query(sql, values));
}

async function company(status: "active" | "suspended" | "terminated", version = 1): Promise<string> {
  const id = randomUUID();
  await owner(
    `INSERT INTO tenant.companies (company_id, name, status, terminated_at, lifecycle_version)
     VALUES ($1, 'Status', $2, CASE WHEN $2 = 'terminated' THEN now() END, $3)`,
    [id, status, version],
  );
  return id;
}

const statusOf = (registries: Registries, id: string, statementTimeoutMs?: number) =>
  registries.runner.run(
    "platform",
    createSystemContext(id, "platform.tenantStatus"),
    (uow) => registries.platformPorts.tenantStatus().getStatus(uow),
    { statementTimeoutMs },
  );

const statusAndVersionOf = (registries: Registries, id: string, statementTimeoutMs?: number) =>
  registries.runner.run(
    "platform",
    createSystemContext(id, "platform.tenantStatus"),
    (uow: UnitOfWork) => registries.platformPorts.tenantStatus().getStatusAndVersion!(uow),
    { statementTimeoutMs },
  );

describe.each(["api", "worker"] as const)("the status port in the %s", (name) => {
  it.each(["active", "suspended", "terminated"] as const)("answers %s", async (status) => {
    // Another company of another status exists first, so a read of the wrong row would show.
    await company(status === "active" ? "suspended" : "active");
    expect(await statusOf(processes[name], await company(status))).toBe(status);
  });

  it.each(["active", "suspended", "terminated"] as const)("answers %s with its lifecycle version", async (status) => {
    await company(status === "active" ? "suspended" : "active", 3);
    const id = await company(status, 7);
    expect(await statusAndVersionOf(processes[name], id)).toStrictEqual({ status, lifecycleVersion: 7 });
  });

  it("answers null for no such company", async () => {
    await company("active");
    expect(await statusOf(processes[name], randomUUID())).toBeNull();
    expect(await statusAndVersionOf(processes[name], randomUUID())).toBeNull();
  });

  it.each([statusOf, statusAndVersionOf])("reads once, without a lock (%o)", async (read) => {
    const id = await company("active");
    const prototype = await pools.owner.withClient(async (client) => Object.getPrototypeOf(client) as typeof client);
    const spy = vi.spyOn(prototype, "query");
    try {
      await read(processes[name], id);
      const sent = spy.mock.calls
        .map((call) => {
          const [first] = call as unknown as [string | { text: string }];
          return typeof first === "string" ? first : first.text;
        })
        .filter((text) => text.includes('"tenant".'));
      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toMatch(/for (share|no key update|update)/i);
    } finally {
      spy.mockRestore();
    }
  });

  it("rejects when the read fails", async () => {
    const id = await company("active");
    // One query string is one transaction, so the lock lasts as long as the sleep does.
    const held = owner("LOCK TABLE tenant.companies IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(2.5)");
    try {
      await vi.waitFor(async () => {
        const locks = await pools.owner.withClient((client) =>
          client.query(
            "SELECT 1 FROM pg_locks WHERE relation = 'tenant.companies'::regclass AND mode = 'AccessExclusiveLock' AND granted",
          ),
        );
        expect(locks.rows).toHaveLength(1);
      });
      await expect(statusOf(processes[name], id, 300)).rejects.toMatchObject({ code: "57014" });
      await expect(statusAndVersionOf(processes[name], id, 300)).rejects.toMatchObject({ code: "57014" });
    } finally {
      await held;
    }
  });
});
