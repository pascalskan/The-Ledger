import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { pgSchema, uuid } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  clearOutbox,
  createLogger,
  createSystemContext,
  tenantScope,
  createTestPools,
  seedCompanies,
  startWorker,
  testDatabase,
  type ModuleRegistration,
  type RunningWorker,
  type TestPools,
  type WorkerTaskJob,
} from "../testing";
import { stubTenantModule } from "../testing/stub-tenant-module";

// Phase 6 spec §4.1 on a real database, through the real worker start-up.

let pools: TestPools;
const running: RunningWorker[] = [];
/** Sorted, as the loop takes them. */
const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()].sort() as [string, string, string];
const mine = new Set([first, second, third]);
const tenantProbe = pgSchema("uow_probe").table("task_tenant", { companyId: uuid("company_id").notNull() });
const logger = createLogger({ service: "worker", level: "fatal", destination: { write: () => undefined } });

/** What the task does for this file's companies; others in the database are left alone. */
let body: (job: WorkerTaskJob) => Promise<void> = async () => undefined;
const delivered: string[] = [];
/** What a delivery waits for before it finishes. */
let subscriberHold: (() => Promise<void>) | undefined;

const module_: ModuleRegistration = {
  name: "probe",
  auditEntryTypes: [{ type: "probe_task_ran", jobRequired: false }],
  producesEvents: [{ type: "TaskProbed", jobRequired: false }],
  subscribers: () => [
    {
      name: "probe.listener",
      eventTypes: ["TaskProbed"],
      tenantStatusPolicy: "any",
      handle: async (event) => {
        await subscriberHold?.();
        delivered.push(event.eventId);
      },
    },
  ],
  workerTasks: () => [
    {
      name: "probe.task",
      everyMs: 60_000,
      run: async (job) => {
        if (mine.has(job.companyId)) await body(job);
      },
    },
  ],
};

async function start(extra: { taskStopTimeoutMs?: number; startLoop?: boolean } = {}): Promise<RunningWorker> {
  const worker = await startWorker({
    modules: [module_, stubTenantModule()],
    env: { NODE_ENV: "development", LEDGER_WORKER_DATABASE_URL: process.env.LEDGER_WORKER_DATABASE_URL_TEST ?? workerUrl(), APP_ORIGIN: "http://localhost:5000", OUTBOX_POLL_INTERVAL_MS: "20" },
    loadOptions: { appDir: os.tmpdir() },
    exit: vi.fn(),
    logger,
    installRunner: vi.fn(),
    handleSignals: false,
    startLoop: false,
    registerCrashHandlers: () => undefined,
    ...extra,
  });
  running.push(worker!);
  return worker!;
}

function workerUrl(): string {
  const { host, port, user, password, database } = testDatabase().worker;
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
}

const setStatus = (companyId: string, status: "active" | "suspended") =>
  pools.owner.withClient((client) =>
    client.query(
      `UPDATE tenant.companies SET status = $2, lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp()
        WHERE company_id = $1`,
      [companyId, status],
    ),
  );

const openTransactions = async () =>
  (
    await pools.owner.withClient((client) =>
      client.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'ledger_worker' AND state LIKE 'idle in transaction%'",
      ),
    )
  ).rows[0]!.n as number;

beforeAll(async () => {
  pools = createTestPools();
  await seedCompanies(pools.owner, first, second, third);
  await pools.owner.withClient(async (client) => {
    await client.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await client.query("CREATE TABLE IF NOT EXISTS uow_probe.task_rows (id int PRIMARY KEY)");
    await client.query("INSERT INTO uow_probe.task_rows VALUES (1) ON CONFLICT DO NOTHING");
    await client.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await client.query("GRANT SELECT, UPDATE ON uow_probe.task_rows TO ledger_runtime");
  });
});

afterAll(async () => {
  for (const worker of running) await worker.stop().catch(() => undefined);
  await pools.end();
});

describe("periodic tasks on the database", { timeout: 60_000 }, () => {
  it("starts the task loop with the worker: a task runs with nobody stepping it", async () => {
    let ran = false;
    body = async (job) => void (ran ||= job.companyId === first);
    const worker = await start({ startLoop: true });
    try {
      await expect.poll(() => ran, { timeout: 20_000 }).toBe(true);
    } finally {
      await worker.stop();
    }
  });

  it("raises the task's stop signal while the outbox is still finishing its event", async () => {
    await clearOutbox(pools);
    let releaseSubscriber!: () => void;
    let releaseTask!: () => void;
    const heldSubscriber = new Promise<void>((done) => (releaseSubscriber = done));
    const heldTask = new Promise<void>((done) => (releaseTask = done));
    let delivering = false;
    subscriberHold = async () => {
      delivering = true;
      await heldSubscriber;
    };
    let signal: AbortSignal | undefined;
    body = async (job) => {
      if (job.companyId !== first) return;
      await job.runInTransaction(job.context, async (uow) => {
        await uow.events.record({ eventType: "TaskProbed", sourceObjectType: "company", sourceObjectId: job.companyId, payload: {} });
      });
      signal = job.stopSignal;
      await heldTask;
    };
    const worker = await start({ startLoop: true });
    let stopping: Promise<void> | undefined;
    try {
      await expect.poll(() => delivering && signal !== undefined, { timeout: 20_000 }).toBe(true);
      expect(signal!.aborted).toBe(false);
      stopping = worker.stop();
      await expect.poll(() => signal!.aborted).toBe(true);
    } finally {
      releaseSubscriber();
      releaseTask();
      await (stopping ?? worker.stop());
      subscriberHold = undefined;
    }
  });

  it("runs outside a transaction; its units are the company's, with a 5 s lock timeout, and audit as the system", async () => {
    const worker = await start();
    const seen: unknown[] = [];
    const audits: { companyId: string; auditId: string; runId: string }[] = [];
    body = async (job) => {
      expect(await openTransactions()).toBe(0);
      await job.runInTransaction(job.context, async (uow) => {
        const row = await uow.tx.execute(
          sql`SELECT current_setting('lock_timeout') AS lock, current_setting('app.company_id') AS company, current_user::text AS role`,
        );
        seen.push(row.rows[0]);
        const auditId = await uow.audit.append({ entryType: "probe_task_ran", sourceObjectType: "company", sourceObjectId: job.companyId });
        audits.push({ companyId: job.companyId, auditId, runId: job.context.runId! });
      });
      expect(await openTransactions()).toBe(0);
    };

    const pass = await worker.tasks.runOnce("probe.task");

    expect(pass.failed).toEqual([]);
    expect(pass.ran.filter((id) => mine.has(id))).toEqual([first, second, third]);
    expect(seen).toEqual([first, second, third].map((company) => ({ lock: "5s", company, role: "ledger_worker" })));
    for (const audit of audits) {
      const rows = await pools.owner.withClient((client) =>
        client.query("SELECT company_id, actor_id, actor_role, causation_event_id, metadata FROM audit.audit_entries WHERE audit_id = $1", [
          audit.auditId,
        ]),
      );
      expect(rows.rows[0]).toMatchObject({
        company_id: audit.companyId,
        actor_id: null,
        actor_role: "system",
        causation_event_id: null,
        metadata: { runId: audit.runId },
      });
    }
  });

  it("gives up a lock wait after 5 seconds", async () => {
    const worker = await start();
    let code: unknown;
    let waited = 0;
    body = async (job) => {
      if (job.companyId !== first) return;
      const from = performance.now();
      await job
        .runInTransaction(job.context, (uow) => uow.tx.execute(sql`SELECT id FROM uow_probe.task_rows WHERE id = 1 FOR UPDATE`))
        .catch((error: { cause?: { code?: unknown }; code?: unknown }) => (code = error.cause?.code ?? error.code));
      waited = performance.now() - from;
    };
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT id FROM uow_probe.task_rows WHERE id = 1 FOR UPDATE");
      await worker.tasks.runOnce("probe.task");
    });
    expect(code).toBe("55P03");
    expect(waited).toBeGreaterThanOrEqual(4500);
    expect(waited).toBeLessThan(20_000);
  });

  it("gives a suspended company no run, between two passes or during one", async () => {
    const worker = await start();
    const ran: string[] = [];
    body = async (job) => void ran.push(job.companyId);
    await setStatus(second, "suspended");
    try {
      await worker.tasks.runOnce("probe.task");
      expect(ran).toEqual([first, third]);

      ran.length = 0;
      await setStatus(second, "active");
      body = async (job) => {
        ran.push(job.companyId);
        if (job.companyId === first) await setStatus(third, "suspended");
      };
      await worker.tasks.runOnce("probe.task");
      expect(ran).toEqual([first, second]);
    } finally {
      await setStatus(third, "active").catch(() => undefined);
    }
  });

  it("survives units a task left unawaited, one failing and one reading tenantScope late, and the outbox delivers", async () => {
    await clearOutbox(pools);
    const worker = await start();
    const unhandled: unknown[] = [];
    const note = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", note);
    let eventId = "";
    let lateRead: unknown = "not reached";
    try {
      body = async (job) => {
        if (job.companyId === first) {
          void job.runInTransaction(job.context, async (uow) => {
            await sleep(100);
            await uow.tx.execute(sql`SELECT 1 / 0`);
          });
        }
        if (job.companyId === second) {
          void job.runInTransaction(job.context, async (uow) => {
            await sleep(100);
            try {
              tenantScope(tenantProbe, uow.context);
              lateRead = undefined;
            } catch (error) {
              lateRead = error;
              throw error;
            }
            eventId = await uow.events.record({ eventType: "TaskProbed", sourceObjectType: "company", sourceObjectId: job.companyId, payload: {} });
          });
        }
      };

      const pass = await worker.tasks.runOnce("probe.task");
      expect(pass.failed).toEqual([first, second]);
      expect(lateRead).toBeUndefined();
      await sleep(50);
      expect(unhandled).toEqual([]);
      await expect(worker.worker.runOnce()).resolves.toEqual({ claimed: 1 });
      expect(delivered).toContain(eventId);
    } finally {
      process.off("unhandledRejection", note);
    }
  });

  it("lets the outbox deliver while a task holds a unit", async () => {
    await clearOutbox(pools);
    const worker = await start();
    let eventId = "";
    let holding = false;
    let release!: () => void;
    const hold = new Promise<void>((done) => (release = done));
    body = async (job) => {
      if (job.companyId !== first) return;
      await job.runInTransaction(job.context, async (uow) => {
        eventId = await uow.events.record({ eventType: "TaskProbed", sourceObjectType: "company", sourceObjectId: job.companyId, payload: {} });
      });
      await job.runInTransaction(job.context, async (uow) => {
        await uow.tx.execute(sql`SELECT 1`);
        holding = true;
        await hold;
      });
    };
    // The outbox may use two connections. Its loop takes one at a time today, so the subscriber
    // takes the second itself, in a unit opened outside its own unit's async context.
    const outside = AsyncLocalStorage.snapshot();
    let secondUnit = false;
    subscriberHold = () =>
      outside(() =>
        worker.registries.runner.run("probe", createSystemContext(first, "probe.listener"), async (uow) => {
          await uow.tx.execute(sql`SELECT 1`);
          secondUnit = true;
        }),
      );
    const pass = worker.tasks.runOnce("probe.task");
    try {
      await expect.poll(() => holding).toBe(true);
      // From outside the task's unit: the outbox's own units need their connections beside it.
      const cycle = await Promise.race([worker.worker.runOnce(), sleep(20_000, "stuck", { ref: false })]);
      expect(cycle).toEqual({ claimed: 1 });
      expect(secondUnit).toBe(true);
      expect(delivered).toContain(eventId);
    } finally {
      release();
      subscriberHold = undefined;
    }
    await expect(pass).resolves.toMatchObject({ failed: [] });
  });

  it.each(["inside a unit", "outside a unit"])("stops, and the outbox still delivers, while a task hangs %s", async (where) => {
    await clearOutbox(pools);
    const worker = await start({ taskStopTimeoutMs: 200 });
    let release!: () => void;
    const hang = new Promise<void>((done) => (release = done));
    let eventId = "";
    let hanging = false;
    body = async (job) => {
      if (job.companyId !== first) return;
      await job.runInTransaction(job.context, async (uow) => {
        eventId = await uow.events.record({ eventType: "TaskProbed", sourceObjectType: "company", sourceObjectId: job.companyId, payload: {} });
      });
      const wait = async () => {
        hanging = true;
        await hang;
      };
      await (where === "inside a unit" ? job.runInTransaction(job.context, wait) : wait());
    };
    const pass = worker.tasks.runOnce("probe.task");
    await expect.poll(() => hanging).toBe(true);

    await worker.worker.runOnce();
    expect(delivered).toContain(eventId);

    const stopped = await Promise.race([worker.stop().then(() => "stopped"), sleep(10_000, "stuck", { ref: false })]);
    expect(stopped).toBe("stopped");
    release();
    await pass.catch(() => undefined);
  });
});
