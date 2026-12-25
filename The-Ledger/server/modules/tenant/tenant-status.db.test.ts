import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildRegistries,
  createLogger,
  createSystemContext,
  createTestPools,
  type Registries,
  type TestPools,
} from "../../platform/testing/index";
import { tenantModule } from "./index";

// The status port (Phase 1 spec §5.6, UC-08) against the database, reached as the platform reaches
// it: through the registries of the two processes that require it.

let pools: TestPools;
let processes: Record<"api" | "worker", Registries>;

beforeAll(() => {
  pools = createTestPools();
  const build = (process: "api" | "worker") =>
    buildRegistries({
      modules: [tenantModule],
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

async function company(status: "active" | "suspended" | "terminated"): Promise<string> {
  const id = randomUUID();
  await owner(
    `INSERT INTO tenant.companies (company_id, name, status, terminated_at)
     VALUES ($1, 'Status', $2, CASE WHEN $2 = 'terminated' THEN now() END)`,
    [id, status],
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

describe.each(["api", "worker"] as const)("the status port in the %s", (name) => {
  it.each(["active", "suspended", "terminated"] as const)("answers %s", async (status) => {
    // Another company of another status exists first, so a read of the wrong row would show.
    await company(status === "active" ? "suspended" : "active");
    expect(await statusOf(processes[name], await company(status))).toBe(status);
  });

  it("answers null for no such company", async () => {
    await company("active");
    expect(await statusOf(processes[name], randomUUID())).toBeNull();
  });

  it("reads once, without a lock", async () => {
    const id = await company("active");
    const prototype = await pools.owner.withClient(async (client) => Object.getPrototypeOf(client) as typeof client);
    const spy = vi.spyOn(prototype, "query");
    try {
      await statusOf(processes[name], id);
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
    const held = owner("LOCK TABLE tenant.companies IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(1.5)");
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
    } finally {
      await held;
    }
  });
});
