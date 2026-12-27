import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createExecutionContext,
  createLogger,
  createOutboxWorker,
  createTestPools,
  toCompanyId,
  type ModuleRegistration,
  type OutboxWorker,
  type Registries,
  type TestPools,
  type UnitOfWork,
  seedCompanies,
} from "../testing";
import type { OutboxSettings } from "../config";
import { tenantStatusPort, userAuthorityPort, type TenantStatus } from "../registry/platform-ports";
import { stubUserAuthority } from "../testing/stub-tenant-module";
import { bind } from "../registry/ports";
import { createSystemContext } from "../system";
import { FAST_OUTBOX, outboxRows } from "../testing/outbox-rows";

// PA-06, Phase 1 section 5.8 and G1-77: the worker honours tenantStatusPolicy. The status
// port is a probe over this file's own table, so no tenant module is needed.

let pools: TestPools;
let registries: Registries;
const lines: string[] = [];
const logger = createLogger({ service: "worker", level: "debug", destination: { write: (c: string) => void lines.push(c) } });
const records = () => lines.map((l) => JSON.parse(l) as Record<string, any>);
const skipLines = () => records().filter((r) => r.message === "Tenant not active: event handled with no effect");

/** Per-test behaviour: what runs inside the read's unit before the table is read, and subscribers' own errors. */
let onRead: ((uow: UnitOfWork) => Promise<void>) | undefined;
let throwing: Record<string, () => Error>;
let reads: string[];
let calls: string[];

const probe = (name: string, type: string, tenantStatusPolicy: "active_only" | "any") => ({
  name,
  eventTypes: [type],
  tenantStatusPolicy,
  async handle(event: { eventId: string }) {
    calls.push(`${name} ${event.eventId}`);
    const failure = throwing[name];
    if (failure !== undefined) throw failure();
  },
});

const module_: ModuleRegistration = {
  name: "probe",
  producesEvents: [
    { type: "StatusProbed", jobRequired: false },
    { type: "PlainProbed", jobRequired: false },
  ],
  providesPorts: [
    bind(userAuthorityPort, () => stubUserAuthority),
    bind(tenantStatusPort, () => ({
      async getStatus(uow: UnitOfWork) {
        reads.push(uow.context.companyId);
        await onRead?.(uow);
        const found = await uow.tx.execute(sql`SELECT status FROM uow_probe.tenant_status WHERE company_id = ${uow.context.companyId}`);
        return ((found.rows[0] as { status?: TenantStatus } | undefined)?.status ?? null) as TenantStatus | null;
      },
      // The worker's policy reads the status alone (Phase 0 §4.11.5).
      async getStatusAndVersion(): Promise<never> {
        throw new Error("the worker must not ask for the version");
      },
    })),
  ],
  subscribers: () => [
    probe("probe.gated", "StatusProbed", "active_only"),
    probe("probe.always", "StatusProbed", "any"),
    probe("probe.gatedToo", "StatusProbed", "active_only"),
    probe("probe.plain", "PlainProbed", "any"),
  ],
};

beforeAll(async () => {
  pools = createTestPools();
  await pools.owner.withClient(async (c) => {
    await c.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await c.query("CREATE TABLE IF NOT EXISTS uow_probe.tenant_status (company_id uuid PRIMARY KEY, status text NOT NULL)");
    await c.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await c.query("GRANT SELECT ON uow_probe.tenant_status TO ledger_runtime");
  });
  registries = buildRegistries({ modules: [module_], process: "worker", pool: pools.worker, logger, nodeEnv: "test" });
});
afterAll(async () => {
  await pools.end();
});
beforeEach(async () => {
  onRead = undefined;
  throwing = {};
  reads = [];
  calls = [];
  lines.length = 0;
  await owner("DELETE FROM intelligence.event_outbox");
});

const owner = (text: string, values: unknown[] = []) => pools.owner.withClient((c) => c.query(text, values));

async function company(status: TenantStatus | null): Promise<string> {
  const id = randomUUID();
  await seedCompanies(pools.owner, id);
  if (status !== null) await setStatus(id, status);
  return id;
}
const setStatus = (id: string, status: TenantStatus) =>
  owner("INSERT INTO uow_probe.tenant_status VALUES ($1, $2) ON CONFLICT (company_id) DO UPDATE SET status = $2", [id, status]);

const { rowOf, makeDue } = outboxRows(() => pools);

function makeWorker(
  settings: Partial<OutboxSettings> = {},
  clock?: () => number,
  subscribers: Registries["subscribers"] = registries.subscribers,
): OutboxWorker {
  return createOutboxWorker({
    pool: pools.worker,
    runner: registries.runner,
    subscribers,
    settings: { ...FAST_OUTBOX, ...settings },
    logger,
    ...(clock === undefined ? {} : { clock }),
  });
}

async function commit(companyId: string, type = "StatusProbed"): Promise<string> {
  const context = createExecutionContext({ companyId: toCompanyId(companyId), actor: { kind: "user", userId: randomUUID(), role: "ceo" } });
  const source = randomUUID();
  return registries.runner.forModule("probe")(context, (uow) =>
    uow.events.record({ eventType: type, sourceObjectType: "probe", sourceObjectId: source, payload: { id: source } }),
  );
}

const calledFor = (name: string, eventId: string) => calls.filter((c) => c === `${name} ${eventId}`).length;
const ALL = ["probe.always", "probe.gated", "probe.gatedToo"];

describe("an inactive tenant (G1-77 a, b)", () => {
  it.each(["suspended", "terminated", null] as const)(
    "%s: active_only is not called but counts as handled; any is called; nothing is retried or replayed",
    async (status) => {
      const x = await company(status);
      const eventId = await commit(x);
      const worker = makeWorker();
      await worker.runOnce();

      expect(calls).toEqual([`probe.always ${eventId}`]);
      const row = await rowOf(eventId);
      expect(row).toMatchObject({ status: "delivered", retry_count: 0, last_error: null, dead_lettered_at: null });
      expect([...row.delivered_subscribers].sort()).toEqual(ALL);
      expect((await owner("SELECT 1 FROM intelligence.event_log WHERE event_id = $1", [eventId])).rows).toHaveLength(1);
      expect(skipLines().map((l) => l.subscriber).sort()).toEqual(["probe.gated", "probe.gatedToo"]);
      expect(skipLines()[0]).toMatchObject({ level: "INFO", eventType: "StatusProbed", companyId: x, status: status ?? "missing", deliveries: 1 });
      expect(reads).toEqual([x]);

      await setStatus(x, "active");
      expect(await worker.runOnce()).toEqual({ claimed: 0 });
      const later = await commit(x);
      await worker.runOnce();
      for (const name of ALL) expect(calledFor(name, later)).toBe(1);
      expect(calledFor("probe.gated", eventId)).toBe(0);
    },
  );

  it("a claim lost before the skip is recorded stops the event", async () => {
    const x = await company("suspended");
    const eventId = await commit(x);
    onRead = async () => void (await owner("UPDATE intelligence.event_outbox SET locked_by = 'another' WHERE event_id = $1", [eventId]));
    await makeWorker().runOnce();
    expect(await rowOf(eventId)).toMatchObject({ status: "processing", locked_by: "another", delivered_subscribers: [] });
    expect(calls).toEqual([]);
    expect(skipLines()).toEqual([]);
  });
});

describe("when the status is read", () => {
  it("once per company in a claimed batch, shared by its active_only subscribers, and again in the next batch", async () => {
    const x = await company("active");
    const y = await company("suspended");
    for (const id of [x, x, x, y, y]) await commit(id);
    const worker = makeWorker();
    expect(await worker.runOnce()).toEqual({ claimed: 5 });
    expect([...reads].sort()).toEqual([x, y].sort());
    await commit(x);
    await worker.runOnce();
    expect(reads).toHaveLength(3);
  });

  it("not at all when the event's type has no active_only subscriber", async () => {
    const eventId = await commit(await company("suspended"), "PlainProbed");
    await makeWorker().runOnce();
    expect(reads).toEqual([]);
    expect(calls).toEqual([`probe.plain ${eventId}`]);
  });

  it("not on a redelivery whose active_only subscribers are all done", async () => {
    const eventId = await commit(await company("suspended"));
    await owner("UPDATE intelligence.event_outbox SET delivered_subscribers = '{probe.gated,probe.gatedToo}' WHERE event_id = $1", [eventId]);
    await makeWorker().runOnce();
    expect(reads).toEqual([]);
    expect(calls).toEqual([`probe.always ${eventId}`]);
    expect((await rowOf(eventId)).status).toBe("delivered");
  });
});

describe("the skip line's rate limit", () => {
  it("is one per company and subscriber per minute, with the count of deliveries it stands for", async () => {
    let now = 0;
    const worker = makeWorker({}, () => now);
    const x = await company("suspended");
    const y = await company("suspended");
    for (let i = 0; i < 3; i++) await commit(x);
    await commit(y);
    await worker.runOnce();
    const seen = () => skipLines().map((l) => `${l.companyId} ${l.subscriber} ${l.deliveries}`).sort();
    expect(seen()).toEqual([x, y].flatMap((id) => [`${id} probe.gated 1`, `${id} probe.gatedToo 1`]).sort());

    lines.length = 0;
    now = 60_000;
    await commit(x);
    await worker.runOnce();
    expect(seen()).toEqual([`${x} probe.gated 3`, `${x} probe.gatedToo 3`]);
  });
});

describe("a failed status read is never a skip (G1-77 d, g)", () => {
  const revoke = () => owner("REVOKE SELECT ON uow_probe.tenant_status FROM ledger_runtime");
  const grant = () => owner("GRANT SELECT ON uow_probe.tenant_status TO ledger_runtime");
  const killRead = async (uow: UnitOfWork) => {
    const pid = (await uow.tx.execute(sql`SELECT pg_backend_pid() AS pid`)).rows[0]!.pid;
    await owner("SELECT pg_terminate_backend($1)", [pid]);
  };

  it("(d2) a refused read is a counted attempt with backoff; any still runs, once; restoring the grant delivers", async () => {
    const x = await company("active");
    const eventId = await commit(x);
    const worker = makeWorker();
    await revoke();
    try {
      await worker.runOnce();
    } finally {
      await grant();
    }
    let row = await rowOf(eventId);
    expect(row).toMatchObject({ status: "failed", retry_count: 1, delivered_subscribers: ["probe.always"] });
    expect(row.next_attempt_at.getTime()).toBeGreaterThan(row.created_at.getTime());
    expect(row.last_error).toContain("probe.gated");
    expect(row.last_error).toContain("42501");
    expect(calls).toEqual([`probe.always ${eventId}`]);
    expect(skipLines()).toEqual([]);

    await makeDue(eventId);
    await worker.runOnce();
    row = await rowOf(eventId);
    expect(row).toMatchObject({ status: "delivered", retry_count: 1 });
    expect([...row.delivered_subscribers].sort()).toEqual(ALL);
    for (const name of ALL) expect(calledFor(name, eventId)).toBe(1);
  });

  it("(d2) is dead-lettered after the maximum attempts, and a failed read is not memoised", async () => {
    const x = await company("active");
    const first = await commit(x);
    const second = await commit(x);
    const worker = makeWorker({ maxAttempts: 2 });
    await revoke();
    try {
      await worker.runOnce();
      expect(reads).toEqual([x, x]); // the first failure was not kept as an answer for the second event
      await makeDue(first);
      await makeDue(second);
      await worker.runOnce();
    } finally {
      await grant();
    }
    for (const eventId of [first, second]) {
      expect(await rowOf(eventId)).toMatchObject({ status: "dead_lettered", retry_count: 2, delivered_subscribers: ["probe.always"] });
      expect(calledFor("probe.always", eventId)).toBe(1);
      expect(calledFor("probe.gated", eventId)).toBe(0);
    }
  });

  it("(d1) a killed connection releases the row and the rest, uncounted, up to the bound; success resets it", async () => {
    const x = await company("active");
    const first = await commit(x);
    const second = await commit(x);
    const worker = makeWorker({ maxInfraReleases: 2 });
    onRead = killRead;
    for (let release = 0; release < 2; release++) {
      await expect(worker.runOnce()).rejects.toThrow();
      for (const eventId of [first, second]) {
        expect(await rowOf(eventId)).toMatchObject({ status: "pending", retry_count: 0, locked_by: null, delivered_subscribers: [] });
      }
    }
    expect(calls).toEqual([]);
    expect(records().some((r) => r.message.startsWith("Infrastructure failures no longer free"))).toBe(false);

    // the bound is used up for the first event: counted, with a WARN; the second is then released
    await expect(worker.runOnce()).rejects.toThrow();
    expect(await rowOf(first)).toMatchObject({ status: "failed", retry_count: 1, delivered_subscribers: ["probe.always"] });
    expect(await rowOf(second)).toMatchObject({ status: "pending", retry_count: 0 });
    expect(records().some((r) => r.level === "WARN" && r.message.startsWith("Infrastructure failures no longer free"))).toBe(true);
    expect(skipLines()).toEqual([]);

    onRead = undefined;
    await makeDue(first);
    await worker.runOnce();
    for (const eventId of [first, second]) {
      expect((await rowOf(eventId)).status).toBe("delivered");
      for (const name of ALL) expect(calledFor(name, eventId)).toBe(1);
    }

    // a successful delivery reset the count: the same event is free to release again
    await owner(
      "UPDATE intelligence.event_outbox SET status = 'pending', delivered_at = NULL, delivered_subscribers = '{}', next_attempt_at = now() WHERE event_id = $1",
      [first],
    );
    onRead = killRead;
    await expect(worker.runOnce()).rejects.toThrow();
    // released, not counted: the row keeps its earlier failed attempt
    expect(await rowOf(first)).toMatchObject({ status: "failed", retry_count: 1, locked_by: null, delivered_subscribers: [] });
  });

  it("a read that times out (57014) is a counted attempt with backoff, never a free release", async () => {
    const x = await company("active");
    const eventId = await commit(x);
    // a real statement under a 50 ms limit, instead of waiting out the lookup's own 2 s
    const worker = makeWorker({}, undefined, {
      ...registries.subscribers,
      readTenantStatus: (companyId) =>
        registries.runner.run(
          "probe",
          createSystemContext(companyId, "platform.tenantStatus"),
          async (uow) => {
            await uow.tx.execute(sql`SELECT pg_sleep(2)`);
            return "active" as const;
          },
          { statementTimeoutMs: 50 },
        ),
    });
    await worker.runOnce(); // a free release would reject
    const row = await rowOf(eventId);
    expect(row).toMatchObject({ status: "failed", retry_count: 1, locked_by: null, delivered_subscribers: ["probe.always"] });
    expect(row.next_attempt_at.getTime()).toBeGreaterThan(row.created_at.getTime());
    expect(row.last_error).toContain("57014");
    expect(calls).toEqual([`probe.always ${eventId}`]);
    expect(skipLines()).toEqual([]);
  });

  it("(g) a subscriber's own 57P01, after a successful read, is that subscriber's counted failure", async () => {
    const x = await company("active");
    const eventId = await commit(x);
    throwing["probe.always"] = () => Object.assign(new Error("terminating connection"), { code: "57P01" });
    await makeWorker().runOnce();
    expect(await rowOf(eventId)).toMatchObject({ status: "failed", retry_count: 1 });
    expect([...(await rowOf(eventId)).delivered_subscribers].sort()).toEqual(["probe.gated", "probe.gatedToo"]);
    expect(reads).toEqual([x]);
  });
});
