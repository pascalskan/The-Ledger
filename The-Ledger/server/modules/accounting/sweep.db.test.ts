import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type WorkerTaskJob,
  buildRegistries,
  createLogger,
  noProviderEmailTransport,
  toCompanyId,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import { createAccountingModule } from "./index";
import { BUDGET_MS, createSweepTask, SWEEP_PAGE } from "./application/sweep";
import { AUDIT_CATALOGUE } from "./domain/catalogue";
import type { SweepRepository } from "./domain/sweep-store";
import { sweepRepository } from "./infrastructure/sweep-repository";
import type { AuditEntryInput, UnitOfWork } from "../../platform";

// The task `accounting.sweep` on the database, as the worker runs it (Phase 6 spec §4.4). Each test has a
// company of its own. The financial rows are made with triggers off: how a record comes to be is tested
// with that module.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** The history's entries of each company, as the audit writer was given them, of units that committed. */
const written = new Map<string, AuditEntryInput[]>();
const audits = (of: Company) => written.get(of.id) ?? [];

const catalogue = new Map(
  Object.values(AUDIT_CATALOGUE).map(({ type, jobRequired }) => [type, { owner: "accounting", jobRequired }]),
);

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[]): Promise<T[]> =>
  pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);

interface Company {
  readonly id: string;
  readonly userId: string;
  readonly jobId: string;
}

/** A company that has chosen `send_from` and, unless `provider` is null, a default provider. */
async function company(provider: string | null = "simulated", sendFrom = "2026-01-01"): Promise<Company> {
  const made = { id: randomUUID(), userId: randomUUID(), jobId: randomUUID() };
  await seedCompanies(pools.owner, made.id);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [
    made.id,
    made.userId,
  ]);
  await seeded(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5)`,
    [made.id, made.jobId, randomUUID(), randomUUID(), made.userId],
  );
  await seeded("INSERT INTO accounting.settings (company_id, send_from, version, updated_by) VALUES ($1, $2, 1, $3)", [
    made.id,
    sendFrom,
    made.userId,
  ]);
  if (provider !== null) await choose(made, provider);
  return made;
}

async function choose(of: Company, provider: string): Promise<void> {
  await rows(
    `INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, $2, true, $3)
     ON CONFLICT (company_id, provider) DO UPDATE SET enabled = true`,
    [of.id, provider, of.userId],
  );
  await rows("UPDATE accounting.settings SET default_provider = $2 WHERE company_id = $1", [of.id, provider]);
}

interface Entry {
  readonly approvedAt?: string;
  readonly type?: "expense_entry" | "timesheet_entry";
  readonly status?: "normalized" | "voided";
}

async function entry(of: Company, over: Entry = {}): Promise<string> {
  const { approvedAt = "2026-03-02T10:00:00Z", type = "expense_entry", status = "normalized" } = over;
  const recordId = randomUUID();
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, status, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, 0, $6, $6, false, 12, 'GBP', $7, $6, $8)`,
    [of.id, recordId, type, of.jobId, randomUUID(), of.userId, status, approvedAt],
  );
  if (type === "expense_entry") {
    await seeded(
      `INSERT INTO financial.expense_entries (company_id, record_id, category, date_incurred, description,
         billable_to_client) VALUES ($1, $2, 'travel', '2026-02-01', 'Train', false)`,
      [of.id, recordId],
    );
  }
  return recordId;
}

/** A correction approved now, so that the recent pass of corrections sees it. */
async function correct(of: Company, recordId: string, sequence: number, amount: string): Promise<string> {
  const correctionId = randomUUID();
  await seeded(
    `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
       job_id, currency, previous_amount, corrected_amount, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, 'adjustment', $6, 'GBP', 12, $7, $8, clock_timestamp())`,
    [of.id, correctionId, randomUUID(), recordId, sequence, of.jobId, amount, of.userId],
  );
  return correctionId;
}

interface Run {
  readonly elapsed?: () => number;
  readonly store?: SweepRepository<UnitOfWork>;
  readonly stopSignal?: AbortSignal;
  /** The platform gives a task's units 5 seconds. */
  readonly lockTimeoutMs?: number;
}

async function sweep(of: Company, given: Run = {}): Promise<string[]> {
  const warned: string[] = [];
  const runner = createUnitOfWorkRunner({ pool: pools.worker, auditCatalogue: catalogue });
  const context = createSystemContext(of.id, "accounting.sweep");
  const job: WorkerTaskJob = {
    companyId: context.companyId,
    context,
    runInTransaction: async (unit, work) => {
      const entries: AuditEntryInput[] = [];
      const listening = (uow: UnitOfWork) =>
        work({
          ...uow,
          audit: {
            append: (entry) => {
              entries.push(entry);
              return uow.audit.append(entry);
            },
          },
        });
      const result = await runner.run("accounting", unit, listening, { lockTimeoutMs: given.lockTimeoutMs ?? 5000 });
      written.set(of.id, [...audits(of), ...entries]);
      return result;
    },
    stopSignal: given.stopSignal ?? new AbortController().signal,
  };
  const task = createSweepTask({
    rows: given.store ?? sweepRepository,
    logger: { warn: (details: unknown) => void warned.push((details as { recordId: string }).recordId) },
    elapsed: given.elapsed ?? (() => 0),
  });
  await task.run(job);
  return warned;
}

const rowOf = async (of: Company, recordId: string) =>
  (await rows("SELECT * FROM accounting.sync_records WHERE company_id = $1 AND record_id = $2", [of.id, recordId]))[0];
const queued = async (of: Company) =>
  (await rows<{ record_id: string }>("SELECT record_id FROM accounting.sync_records WHERE company_id = $1", [of.id]))
    .map((row) => row.record_id)
    .sort();
const trail = (of: Company) => audits(of).map((entry) => entry.entryType.replace("accounting_sync_", ""));
const state = async (of: Company) =>
  (await rows("SELECT * FROM accounting.sweep_state WHERE company_id = $1", [of.id]))[0];

/** The row as a provider's acceptance of its current value would leave it. */
const hold = (of: Company, recordId: string, status = "synced") =>
  seeded(
    `UPDATE accounting.sync_records SET status = $3, held_state = 'present', held_amount = current_amount,
       held_entry_date = current_entry_date, held_category = current_category, held_sequence = current_sequence,
       confirmed_how = 'provider', confirmed_at = now(), external_id = 'X1'
     WHERE company_id = $1 AND record_id = $2`,
    [of.id, recordId, status],
  );

describe("what is queued", () => {
  it("is every expense entry from the start date, once", async () => {
    const own = await company();
    const wanted = [await entry(own), await entry(own, { approvedAt: "2026-01-01T00:00:00Z" })].sort();
    await entry(own, { approvedAt: "2025-12-31T23:59:59Z" });
    await entry(own, { type: "timesheet_entry" });
    await entry(own, { status: "voided" });
    await sweep(own);
    await sweep(own);
    expect(await queued(own)).toEqual(wanted);
    expect(trail(own)).toEqual(["queued", "queued"]);
    expect(await rowOf(own, wanted[0]!)).toMatchObject({
      status: "pending",
      provider: "simulated",
      reference: `ledger:${wanted[0]}`,
      current_amount: "12.00",
      job_id: own.jobId,
    });
  });

  it("is nothing before a start date, and nothing without a default, which finds all at once when enabled", async () => {
    const never = await company(null);
    await rows("UPDATE accounting.settings SET send_from = NULL WHERE company_id = $1", [never.id]);
    await entry(never);
    await sweep(never);
    expect(await state(never)).toBeUndefined();

    const own = await company(null);
    const old = await entry(own, { approvedAt: "2026-02-01T00:00:00Z" });
    const newer = await entry(own);
    await sweep(own);
    expect(await queued(own)).toEqual([]);
    expect(await state(own)).toMatchObject({ records_recent_watermark: new Date("2026-01-01T00:00:00Z") });
    await choose(own, "simulated");
    await sweep(own);
    expect(await queued(own)).toEqual([old, newer].sort());
    expect(await state(own)).toMatchObject({ records_recent_watermark: new Date("2026-03-02T10:00:00Z") });
  });

  it("finds by the full pass what was committed late with an old time", async () => {
    const own = await company();
    await entry(own);
    await sweep(own);
    const late = await entry(own, { approvedAt: "2026-02-01T00:00:00Z" });
    // The first run ended the full pass too, so this one starts it again.
    await sweep(own);
    expect(await queued(own)).toContain(late);
  });
});

describe("what a sweep does to a row", () => {
  it("brings one back once the start date is earlier again", async () => {
    const own = await company();
    const id = await entry(own);
    await sweep(own);
    await rows("UPDATE accounting.settings SET send_from = '2026-04-01' WHERE company_id = $1", [own.id]);
    await rows(
      "UPDATE accounting.sync_records SET status = 'not_needed', failure_code = 'before_send_from' WHERE company_id = $1",
      [own.id],
    );
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ status: "not_needed" });
    await rows("UPDATE accounting.settings SET send_from = '2026-01-01' WHERE company_id = $1", [own.id]);
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ status: "pending", failure_code: null });
    expect(trail(own)).toEqual(["queued", "queue_changed"]);
  });

  it("stores a new value of a waiting row without an entry", async () => {
    const own = await company();
    const id = await entry(own);
    await sweep(own);
    const correctionId = await correct(own, id, 1, "14");
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({
      current_amount: "14.00",
      current_sequence: 1,
      current_correction_id: correctionId,
      correction_required_for: null,
    });
    expect(trail(own)).toEqual(["queued"]);
  });

  it("reports a correction of what is held once, and closes it when nothing differs", async () => {
    const own = await company();
    const id = await entry(own);
    await sweep(own);
    await hold(own, id);
    const first = await correct(own, id, 1, "14");
    await sweep(own);
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ status: "pending", correction_required_for: first });
    expect((trail(own)).sort()).toEqual(["correction_required", "queue_changed", "queued"]);
    const required = audits(own).find((found) => found.entryType === "accounting_sync_correction_required");
    expect(required).toMatchObject({
      sourceObjectId: id,
      destinationObjectType: "correction_record",
      destinationObjectId: first,
      jobId: own.jobId,
    });

    // A correction that changes nothing that is sent is stored and says nothing.
    await correct(own, id, 2, "14");
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ current_sequence: 2, correction_required_for: first });
    expect(trail(own)).toHaveLength(3);

    await correct(own, id, 3, "12");
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ status: "synced", correction_required_for: null });
    expect((trail(own)).slice(-1)).toEqual(["queue_changed"]);
  });

  it("closes on a row it may not change the status of, and says so", async () => {
    const own = await company();
    const id = await entry(own);
    await sweep(own);
    await hold(own, id, "needs_attention");
    // Flagged by a late answer: the sweep reports the correction and leaves the status.
    await rows("UPDATE accounting.sync_records SET needs_check = true WHERE company_id = $1", [own.id]);
    await correct(own, id, 1, "14");
    await sweep(own);
    await correct(own, id, 2, "12");
    await sweep(own);
    expect(await rowOf(own, id)).toMatchObject({ status: "needs_attention", correction_required_for: null });
    expect((trail(own)).sort()).toEqual(["correction_required", "queue_changed", "queued"]);
  });

  it("moves a row holding nothing to the default, and no row that holds something", async () => {
    const own = await company("xero");
    const [free, held] = [await entry(own), await entry(own)];
    await sweep(own);
    await hold(own, held);
    await choose(own, "simulated");
    await sweep(own);
    expect(await rowOf(own, free)).toMatchObject({ provider: "simulated", status: "pending" });
    expect(await rowOf(own, held)).toMatchObject({ provider: "xero" });
  });
});

describe("a run", () => {
  it("saves its cursor when the time is spent, and the next goes on; the watermark moves at the end", async () => {
    const own = await company();
    const all: string[] = [];
    for (let day = 1; day <= 5; day += 1) all.push(await entry(own, { approvedAt: `2026-03-0${day}T00:00:00Z` }));
    // The full pass is put past the last entry, so that only what the recent pass wrote shows.
    await rows(
      `INSERT INTO accounting.sweep_state (company_id, records_recent_watermark, records_full_cursor_at,
         records_full_cursor_id, corrections_recent_watermark) VALUES ($1, '2026-01-01Z', '2100-01-01Z', $1, '2026-01-01Z')`,
      [own.id],
    );
    // Time passes beyond the budget once two records are written.
    let asked = 0;
    await sweep(own, { elapsed: () => ((asked += 1) > 5 ? BUDGET_MS : 0) });
    expect(await queued(own)).toEqual(all.slice(0, 2).sort());
    expect(await state(own)).toMatchObject({
      records_recent_watermark: new Date("2026-01-01T00:00:00Z"),
      records_recent_cursor_id: all[1],
    });
    await sweep(own);
    expect(await queued(own)).toEqual([...all].sort());
    expect(await state(own)).toMatchObject({
      records_recent_watermark: new Date("2026-03-05T00:00:00Z"),
      records_recent_cursor_id: null,
    });
  });

  it("goes past a page", { timeout: 60_000 }, async () => {
    const own = await company();
    await seeded(
      `WITH made AS (
         INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
           submitted_by, is_direct, amount, currency, approved_by, approved_at)
         SELECT $1, gen_random_uuid(), 'expense_entry', $2, gen_random_uuid(), 0, $3, $3, false, 12, 'GBP', $3,
                '2026-03-02T10:00:00Z' FROM generate_series(1, ${SWEEP_PAGE + 3})
         RETURNING company_id, record_id)
       INSERT INTO financial.expense_entries (company_id, record_id, category, date_incurred, description, billable_to_client)
       SELECT company_id, record_id, 'travel', '2026-02-01', 'Train', false FROM made`,
      [own.id, own.jobId, own.userId],
    );
    await sweep(own);
    expect(await queued(own)).toHaveLength(SWEEP_PAGE + 3);
    // The full pass takes one page a run, and goes round.
    expect(await state(own)).toMatchObject({ records_recent_cursor_id: null, records_full_cursor_id: expect.any(String) });
    await sweep(own);
    expect(await state(own)).toMatchObject({ records_full_cursor_id: null });
  });

  it("starts nothing once the worker is stopping", async () => {
    const own = await company();
    await entry(own);
    await sweep(own, { stopSignal: AbortSignal.abort() });
    expect(await queued(own)).toEqual([]);
  });

  it("writes nothing back once the state was reset after it was read, even to the same values", async () => {
    const own = await company();
    await entry(own);
    const reset: SweepRepository<UnitOfWork> = {
      ...sweepRepository,
      async lockRow(uow, recordId) {
        await rows(
          `UPDATE accounting.sweep_state SET records_recent_watermark = records_recent_watermark,
             records_recent_cursor_at = NULL, records_recent_cursor_id = NULL, records_full_cursor_at = NULL,
             records_full_cursor_id = NULL WHERE company_id = $1`,
          [own.id],
        );
        return sweepRepository.lockRow(uow, recordId);
      },
    };
    await sweep(own, { store: reset });
    expect(await state(own)).toMatchObject({
      records_recent_watermark: new Date("2026-01-01T00:00:00Z"),
      records_recent_cursor_id: null,
      records_full_cursor_id: null,
    });
  });

  it("writes the others when one record cannot be written, and then fails", async () => {
    const own = await company();
    const bad = await entry(own, { approvedAt: "2026-03-01T00:00:00Z" });
    const good = await entry(own);
    const failing: SweepRepository<UnitOfWork> = {
      ...sweepRepository,
      async insert(uow, row) {
        if (row.recordId === bad) throw new Error("no");
        return sweepRepository.insert(uow, row);
      },
    };
    await expect(sweep(own, { store: failing })).rejects.toThrow("could not write");
    expect(await queued(own)).toEqual([good]);
  });

  it("makes one row and one entry when two run at once", async () => {
    const own = await company();
    for (let i = 0; i < 10; i += 1) await entry(own);
    await Promise.all([sweep(own), sweep(own)]);
    expect(await queued(own)).toHaveLength(10);
    expect(trail(own)).toHaveLength(10);
  });

  it("ends quietly at the first record that times out on a lock, and the next run does it", async () => {
    const own = await company();
    const all = [await entry(own), await entry(own), await entry(own)].sort();
    let release: () => void = () => {};
    let switching = Promise.resolve();
    let asked = 0;
    /** A switch of providers begins once the run has read the state: the first record's unit meets it. */
    const switched: SweepRepository<UnitOfWork> = {
      ...sweepRepository,
      async lockProvidersShared(uow) {
        asked += 1;
        if (asked === 2) {
          await new Promise<void>((held) => {
            switching = pools.owner.inTransaction(async (client) => {
              await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${own.id}`]);
              held();
              await new Promise<void>((resolve) => (release = resolve));
            });
          });
        }
        return sweepRepository.lockProvidersShared(uow);
      },
    };
    try {
      expect(await sweep(own, { store: switched, lockTimeoutMs: 200 })).toEqual([]);
      // The state's unit and the first record's.
      expect(asked).toBe(2);
      expect(await state(own)).toMatchObject({ records_recent_watermark: new Date("2026-01-01T00:00:00Z") });
    } finally {
      release();
      await switching;
    }
    await sweep(own);
    expect(await queued(own)).toEqual(all);
  });

  it("leaves the provider of a row with any unsettled send, not only of the one it names", async () => {
    const own = await company();
    const id = await entry(own);
    await sweep(own);
    await seeded(
      `INSERT INTO accounting.sync_attempts (company_id, attempt_id, sync_id, attempt_no, provider, reference, operation,
         send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction, simulated, prior, called_at, outcome)
       SELECT company_id, gen_random_uuid(), sync_id, 1, provider, reference, 'create', gen_random_uuid(), 12, 'GBP',
         '2026-02-01', 'travel', job_id, 0, false, true, '{}', now(), 'unknown' FROM accounting.sync_records
       WHERE company_id = $1`,
      [own.id],
    );
    await rows(
      "UPDATE accounting.settings SET default_provider = 'xero' WHERE company_id = $1",
      [own.id],
    );
    await seeded("INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, 'xero', true, $2)", [
      own.id,
      own.userId,
    ]);
    expect(await sweep(own)).toEqual([]);
    expect(await queued(own)).toEqual([id]);
    expect(await rows("SELECT provider FROM accounting.sync_records WHERE company_id = $1", [own.id])).toEqual([
      { provider: "simulated" },
    ]);
  });

  it("ends quietly when the state itself is held, and the next run saves it", async () => {
    const own = await company();
    await sweep(own);
    let release!: () => void;
    let held!: () => void;
    const locked = new Promise<void>((resolve) => (held = resolve));
    const holding = pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM accounting.sweep_state WHERE company_id = $1 FOR UPDATE", [own.id]);
      held();
      await new Promise<void>((resolve) => (release = resolve));
    });
    await locked;
    expect(await sweep(own, { lockTimeoutMs: 200 })).toEqual([]);
    release();
    await holding;
  });

  it("runs as the worker registers it", async () => {
    const own = await company();
    const id = await entry(own);
    const logger = createLogger({ service: "worker", level: "fatal" });
    const registries = buildRegistries({
      modules: [createIdentityModule(), tenantModule, createAccountingModule()],
      process: "worker",
      pool: pools.worker,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    });
    const task = registries.workerTasks.find((found) => found.task.name === "accounting.sweep")!.task;
    await task.run({
      companyId: toCompanyId(own.id),
      context: createSystemContext(toCompanyId(own.id), "accounting.sweep"),
      runInTransaction: (unit, work) => registries.runner.run("accounting", unit, work),
      stopSignal: new AbortController().signal,
    });
    expect(await queued(own)).toEqual([id]);
  });

  it("reads the start date of its first run after a change that was under way", async () => {
    const own = await company("simulated", "2026-06-01");
    let release!: () => void;
    let held!: () => void;
    const locked = new Promise<void>((resolve) => (held = resolve));
    const changing = pools.owner.inTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${own.id}`]);
      await client.query("UPDATE accounting.settings SET send_from = '2026-02-01' WHERE company_id = $1", [own.id]);
      held();
      await new Promise<void>((resolve) => (release = resolve));
    });
    await locked;
    const running = sweep(own);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await changing;
    await running;
    expect(await state(own)).toMatchObject({ records_recent_watermark: new Date("2026-02-01T00:00:00Z") });
  });

  it("moves the watermark when a resumed pass finds nothing more", async () => {
    const own = await company();
    await sweep(own);
    await rows(
      `UPDATE accounting.sweep_state SET records_recent_cursor_at = '2026-05-01T00:00:00Z',
         records_recent_cursor_id = gen_random_uuid() WHERE company_id = $1`,
      [own.id],
    );
    await sweep(own);
    expect(await state(own)).toMatchObject({
      records_recent_watermark: new Date("2026-05-01T00:00:00Z"),
      records_recent_cursor_id: null,
    });
  });

  it("waits while the providers are switched, and takes the new default", async () => {
    const own = await company("xero");
    const id = await entry(own);
    let release!: () => void;
    const switching = pools.owner.inTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${own.id}`]);
      await new Promise<void>((resolve) => (release = resolve));
      await client.query(
        "INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, 'simulated', true, $2)",
        [own.id, own.userId],
      );
      await client.query("UPDATE accounting.settings SET default_provider = 'simulated' WHERE company_id = $1", [own.id]);
    });
    const run = sweep(own);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await queued(own)).toEqual([]);
    release();
    await Promise.all([switching, run]);
    expect(await rowOf(own, id)).toMatchObject({ provider: "simulated" });
  });
});
