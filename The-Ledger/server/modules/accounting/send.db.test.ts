import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createLogger,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  startWorker,
  readTestDatabaseInputs,
  type TestPools,
  type WorkerTaskJob,
} from "../../platform/testing/index";
import type { AuditEntryInput, DomainEventInput, UnitOfWork } from "../../platform";
import { getUserContexts, createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import { createSendTask, type SendLimits } from "./application/send";
import { createSweepTask } from "./application/sweep";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import type { SendResult } from "./domain/providers";
import { createAccountingModule, type AccountingAdapter } from "./index";
import { sendRepository } from "./infrastructure/send-repository";
import { settingsRepository } from "./infrastructure/settings-repository";
import { sweepRepository } from "./infrastructure/sweep-repository";

// The task `accounting.send` on the database, as the worker's role (Phase 6 spec §4.5). Each test has a
// company of its own. Rows are made with triggers off, as the sweep would have made them.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

const catalogueOf = (of: Record<string, { type: string; jobRequired: boolean }>) =>
  new Map(Object.values(of).map(({ type, jobRequired }) => [type, { owner: "accounting", jobRequired }]));
const auditCatalogue = catalogueOf(AUDIT_CATALOGUE);
const eventCatalogue = catalogueOf(EVENT_CATALOGUE);

async function sql<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const seeded = (text: string, values: unknown[]) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });

// The entries and events of units that committed, by company.
const written = new Map<string, AuditEntryInput[]>();
const published = new Map<string, DomainEventInput[]>();

interface Company {
  readonly id: string;
  readonly ceo: string;
  readonly jobId: string;
}
const audits = (of: Company) => written.get(of.id) ?? [];
const trail = (of: Company) => audits(of).map((entry) => entry.entryType.replace("accounting_sync_", ""));
const events = (of: Company) => published.get(of.id) ?? [];
const newValueOf = (of: Company, type: string) =>
  audits(of).find((entry) => entry.entryType === `accounting_sync_${type}`)?.newValue as Record<string, unknown>;

async function person(companyId: string, role: string): Promise<string> {
  const userId = randomUUID();
  await sql(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, 'Ada', 'active', now())`,
    [companyId, userId],
  );
  await sql("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return userId;
}

async function company(syncMode: "manual" | "automatic" = "automatic"): Promise<Company> {
  const id = randomUUID();
  await seedCompanies(pools.owner, id);
  const made = { id, ceo: await person(id, "ceo"), jobId: randomUUID() };
  await seeded(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5)`,
    [id, made.jobId, randomUUID(), randomUUID(), made.ceo],
  );
  await sql(
    `INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, 'simulated', true, $2)`,
    [id, made.ceo],
  );
  await sql(
    `INSERT INTO accounting.settings (company_id, default_provider, sync_mode, send_from, version, updated_by)
     VALUES ($1, 'simulated', $2, '2026-01-01', 1, $3)`,
    [id, syncMode, made.ceo],
  );
  return made;
}

/** The CEO becomes a manager; another takes over, since a company keeps one. */
async function demote(of: Company): Promise<void> {
  await person(of.id, "ceo");
  await sql("UPDATE identity.user_roles SET updated_at = now(), role = 'pm' WHERE user_id = $1", [of.ceo]);
}

/** An expense entry of 12.00 and its row, waiting. `age` seconds older, to order the queue. */
async function waiting(of: Company, age = 0): Promise<string> {
  const recordId = randomUUID();
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, status, approved_by, approved_at)
     VALUES ($1, $2, 'expense_entry', $3, $4, 0, $5, $5, false, 12, 'GBP', 'normalized', $5, '2026-03-02T10:00:00Z')`,
    [of.id, recordId, of.jobId, randomUUID(), of.ceo],
  );
  await seeded(
    `INSERT INTO financial.expense_entries (company_id, record_id, category, date_incurred, description,
       billable_to_client) VALUES ($1, $2, 'travel', '2026-02-01', 'Train', false)`,
    [of.id, recordId],
  );
  await sql(
    `INSERT INTO accounting.sync_records (sync_id, company_id, record_id, job_id, approved_on, reference, provider,
       current_sequence, current_amount, currency, current_voided, current_entry_date, current_category, queued_at)
     VALUES ($1, $2, $3, $4, '2026-03-02', 'ledger:' || $3::uuid::text, 'simulated', 0, 12, 'GBP', false,
       '2026-02-01', 'travel', clock_timestamp() - make_interval(secs => $5))`,
    [randomUUID(), of.id, recordId, of.jobId, age],
  );
  return recordId;
}

async function correct(of: Company, recordId: string, sequence: number, amount: string): Promise<string> {
  const correctionId = randomUUID();
  await seeded(
    `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
       job_id, currency, previous_amount, corrected_amount, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, 'adjustment', $6, 'GBP', 12, $7, $8, clock_timestamp())`,
    [of.id, correctionId, randomUUID(), recordId, sequence, of.jobId, amount, of.ceo],
  );
  return correctionId;
}

async function request(of: Company, records: readonly string[] | "all", ageSeconds = 0): Promise<string> {
  const requestId = randomUUID();
  await sql(
    `INSERT INTO accounting.send_requests (request_id, company_id, provider, requested_by, scope, cutoff,
       record_count, created_at, record_ids)
     VALUES ($1, $2, 'simulated', $3, $4, clock_timestamp(), $5, clock_timestamp() - make_interval(secs => $6), $7)`,
    [
      requestId,
      of.id,
      of.ceo,
      records === "all" ? "all" : "records",
      records === "all" ? 0 : records.length,
      ageSeconds,
      records === "all" ? null : records,
    ],
  );
  if (records !== "all") {
    await sql(
      "UPDATE accounting.sync_records SET send_request_id = $3 WHERE company_id = $1 AND record_id = ANY($2)",
      [of.id, records, requestId],
    );
  }
  return requestId;
}

const rowOf = async (of: Company, recordId: string) =>
  (await sql("SELECT * FROM accounting.sync_records WHERE company_id = $1 AND record_id = $2", [of.id, recordId]))[0]!;
const attemptsOf = (of: Company, recordId: string) =>
  sql(
    `SELECT a.* FROM accounting.sync_attempts AS a JOIN accounting.sync_records AS r USING (company_id, sync_id)
      WHERE a.company_id = $1 AND r.record_id = $2 ORDER BY a.attempt_no`,
    [of.id, recordId],
  );
const requestOf = async (of: Company, requestId: string) =>
  (await sql("SELECT ended_how FROM accounting.send_requests WHERE company_id = $1 AND request_id = $2", [
    of.id,
    requestId,
  ]))[0]!.ended_how;
const expire = (of: Company) =>
  sql("UPDATE accounting.sync_records SET leased_until = now() - interval '1 second' WHERE company_id = $1 AND status = 'syncing'", [
    of.id,
  ]);

/** No path may leave a row that is not `syncing` with a call that has no outcome. */
async function sound(of: Company): Promise<void> {
  expect(
    await sql(
      `SELECT r.record_id, r.status FROM accounting.sync_records AS r
         JOIN accounting.sync_attempts AS a USING (company_id, sync_id)
        WHERE r.company_id = $1 AND r.status <> 'syncing' AND a.called_at IS NOT NULL AND a.outcome IS NULL`,
      [of.id],
    ),
  ).toEqual([]);
}

// The scripted adapter. Each send takes the next step; with none left it accepts.
type Step =
  | SendResult
  | "throw"
  | "hang"
  | ((reference: string) => Promise<SendResult>)
  | Promise<SendResult>;

const accepted = (externalId: string | null = "X1"): SendResult => ({ outcome: "accepted", externalId });
const refused = (code = "bad_account"): SendResult => ({ outcome: "refused", code });

function scripted(steps: Step[] = [], abilities: { canUpdate?: boolean; canVoid?: boolean } = {}) {
  const calls: { operation: string; reference: string; sendKey: string; amount: string; externalId: string | null }[] = [];
  const adapter: AccountingAdapter = {
    provider: "simulated",
    availability: "available",
    canUpdate: abilities.canUpdate ?? true,
    canVoid: abilities.canVoid ?? true,
    send: (operation, reference, sendKey, payload, externalId) => {
      calls.push({ operation, reference, sendKey, amount: payload.amount, externalId });
      const step = steps.shift() ?? accepted();
      if (step === "throw") throw new Error("the adapter threw");
      if (step === "hang") return new Promise<SendResult>(() => undefined);
      if (typeof step === "function") return step(reference);
      return Promise.resolve(step);
    },
  };
  return { adapter, calls, steps };
}

/** A promise a test settles when it wants the provider to answer. */
function later() {
  let answer!: (result: SendResult) => void;
  const promise = new Promise<SendResult>((resolve) => (answer = resolve));
  return { promise, answer };
}

interface Run {
  /** Called before the nth unit of the run; `after` once it has committed. Throwing stops the process. */
  readonly before?: (unit: number) => Promise<void> | void;
  readonly after?: (unit: number) => Promise<void> | void;
  readonly stopSignal?: AbortSignal;
  readonly lockTimeoutMs?: number;
  /** The history refuses this entry: the unit that writes it fails, for no reason of a lock. */
  readonly refuses?: (entry: AuditEntryInput) => boolean;
  /** The nth unit commits and its reply is lost, once: the process goes on. */
  readonly lostReply?: number;
}

/** A worker process: one task instance, run as often as a test likes. */
function worker(adapter: AccountingAdapter | undefined, limits: Partial<SendLimits> = {}, elapsed = () => performance.now()) {
  const warned: string[] = [];
  const logged: unknown[] = [];
  const task = createSendTask({
    settings: settingsRepository,
    store: sendRepository,
    simulated: adapter,
    tenantStatus: {
      getStatus: async (uow) => {
        const result = await uow.tx.execute(
          // The table the tenant module's port reads; the real port is used in the last test.
          (await import("drizzle-orm")).sql`SELECT status FROM tenant.companies WHERE company_id = ${uow.context.companyId}`,
        );
        return (result.rows[0] as { status: "active" | "suspended" }).status;
      },
      getStatusAndVersion: async () => null,
    },
    users: getUserContexts,
    logger: {
      warn: (about: unknown, message?: string) => {
        logged.push(about);
        warned.push(String(message ?? about));
      },
    },
    elapsed,
    limits: { retryPauseMs: 20, ...limits },
  });
  const run = async (of: Company, given: Run = {}) => {
    const runner = createUnitOfWorkRunner({ pool: pools.worker, auditCatalogue, eventCatalogue });
    const context = createSystemContext(of.id, "accounting.send");
    let count = 0;
    let dead: Error | undefined;
    const job: WorkerTaskJob = {
      companyId: context.companyId,
      context,
      runInTransaction: async (unit, work) => {
        const unitNumber = ++count;
        if (dead) throw dead;
        try {
          await given.before?.(unitNumber);
        } catch (error) {
          dead = error as Error;
          throw error;
        }
        const entries: AuditEntryInput[] = [];
        const sent: DomainEventInput[] = [];
        const listening = (uow: UnitOfWork) =>
          work({
            ...uow,
            audit: {
              append: (entry) => {
                if (given.refuses?.(entry)) throw new Error("the history refused it");
                entries.push(entry);
                return uow.audit.append(entry);
              },
            },
            events: {
              record: (event) => {
                sent.push(event);
                return uow.events.record(event);
              },
            },
          });
        const result = await runner.run("accounting", unit, listening, { lockTimeoutMs: given.lockTimeoutMs ?? 5000 });
        written.set(of.id, [...audits(of), ...entries]);
        published.set(of.id, [...events(of), ...sent]);
        try {
          await given.after?.(unitNumber);
        } catch (error) {
          dead = error as Error;
          throw error;
        }
        if (unitNumber === given.lostReply) throw new Error("the reply was lost");
        return result;
      },
      stopSignal: given.stopSignal ?? new AbortController().signal,
    };
    try {
      await task.run(job);
    } finally {
      // Whatever a test does, short of stopping the process, this holds.
      if (!dead) await sound(of);
    }
  };
  return { run, warned, logged };
}

/** The sweep, as it runs beside the sending. */
async function sweep(of: Company): Promise<void> {
  const runner = createUnitOfWorkRunner({ pool: pools.worker, auditCatalogue });
  const context = createSystemContext(of.id, "accounting.sweep");
  await createSweepTask({ rows: sweepRepository, logger: { warn: () => undefined }, elapsed: () => 0 }).run({
    companyId: context.companyId,
    context,
    runInTransaction: async (unit, work) => {
      const entries: AuditEntryInput[] = [];
      const result = await runner.run(
        "accounting",
        unit,
        (uow) => work({ ...uow, audit: { append: (entry) => (entries.push(entry), uow.audit.append(entry)) } }),
        { lockTimeoutMs: 5000 },
      );
      written.set(of.id, [...audits(of), ...entries]);
      return result;
    },
    stopSignal: new AbortController().signal,
  });
}

// The units of a run with one waiting row, automatic mode and no open request.
const CLAIM = 3;
const CONFIRM = 4;
const RECORD = 5;

function stops(): void {
  throw new Error("the process stopped");
}

describe("a send", () => {
  it("is accepted: held, synced, and said once", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted([accepted("EXT-7")]);
    await worker(adapter).run(own);

    expect(calls).toMatchObject([
      { operation: "create", reference: `ledger:${recordId}`, amount: "12.00", externalId: null },
    ]);
    const row = await rowOf(own, recordId);
    expect(row).toMatchObject({
      status: "synced",
      held_state: "present",
      held_amount: "12.00",
      external_id: "EXT-7",
      confirmed_how: "provider",
      confirmed_by: null,
      attempt_count: 0,
      leased_until: null,
      next_attempt_at: null,
    });
    expect(row.first_attempt_at).not.toBeNull();
    const [attempt] = await attemptsOf(own, recordId);
    expect(row.held_attempt_id).toBe(attempt!.attempt_id);
    expect(attempt).toMatchObject({
      attempt_no: 1,
      outcome: "accepted",
      simulated: true,
      request_id: null,
      amount: "12.00",
      prior: { held_state: "nothing", held_amount: null, external_id: null, confirmed_how: null },
    });
    expect(trail(own)).toEqual(["started", "succeeded"]);
    expect(newValueOf(own, "succeeded")).toMatchObject({ externalId: "EXT-7", simulated: true });
    expect(events(own)).toEqual([
      {
        eventType: "AccountingSyncSucceeded",
        sourceObjectType: "expense_entry",
        sourceObjectId: recordId,
        jobId: own.jobId,
        payload: { recordId, jobId: own.jobId, provider: "simulated", operation: "create", sequence: 0, simulated: true },
      },
    ]);
    await worker(adapter).run(own);
    expect(calls).toHaveLength(1);
  });

  it("refused is retried after the interval, and the fifth time needs a person", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls, steps } = scripted([refused(), { outcome: "not_reached" }]);
    const process = worker(adapter);
    await process.run(own);
    let row = await rowOf(own, recordId);
    expect(row).toMatchObject({ status: "failed", failure_code: "bad_account", attempt_count: 1, held_state: "nothing" });
    const minutes = (row.next_attempt_at as Date).getTime() - Date.now();
    expect(minutes).toBeGreaterThan(59 * 60_000);
    expect(trail(own)).toEqual(["started", "failed", "retry_queued"]);
    expect(events(own).map((event) => [event.eventType, event.payload.failureCode, event.payload.willRetry])).toEqual([
      ["AccountingSyncFailed", "bad_account", true],
      ["AccountingSyncRetryQueued", undefined, undefined],
    ]);
    // Not before its time.
    await process.run(own);
    expect(calls).toHaveLength(1);

    const due = () => sql("UPDATE accounting.sync_records SET next_attempt_at = now() WHERE company_id = $1", [own.id]);
    await due();
    await process.run(own);
    row = await rowOf(own, recordId);
    expect(row).toMatchObject({ status: "failed", failure_code: "not_reached", attempt_count: 2 });

    steps.push(refused(), refused(), refused());
    for (let i = 0; i < 3; i += 1) {
      await due();
      await process.run(own);
    }
    row = await rowOf(own, recordId);
    expect(row).toMatchObject({
      status: "needs_attention",
      failure_code: "max_retries",
      attempt_count: 5,
      next_attempt_at: null,
    });
    await due();
    await process.run(own);
    expect(calls).toHaveLength(5);
    expect(new Set(calls.map((call) => call.sendKey)).size).toBe(5);
    expect(events(own).at(-1)!.payload).toMatchObject({ failureCode: "bad_account", willRetry: false });
  });

  it.each([
    ["answers unknown", { outcome: "unknown" } as Step],
    ["throws", "throw" as Step],
    ["does not answer in time", "hang" as Step],
  ])("that %s is never sent again by the system", async (_, step) => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted([step]);
    const process = worker(adapter, { callTimeoutMs: 40 });
    await process.run(own);
    await process.run(own);
    expect(calls).toHaveLength(1);
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "needs_attention",
      failure_code: "outcome_unknown",
      held_state: "nothing",
    });
    expect((await attemptsOf(own, recordId))[0]).toMatchObject({ outcome: "unknown", late_outcome: null });
    expect(trail(own)).toEqual(["started", "outcome_unknown"]);
    expect(events(own)).toMatchObject([{ payload: { failureCode: "outcome_unknown", willRetry: false } }]);
    await sound(own);
  });

  it("keeps an acceptance whose id or code cannot be stored", async () => {
    const own = await company();
    const first = await waiting(own, 2);
    const second = await waiting(own, 1);
    const { adapter } = scripted([accepted("a\nb"), refused("x".repeat(101))]);
    await worker(adapter).run(own);
    expect(await rowOf(own, first)).toMatchObject({ status: "synced", external_id: null });
    expect(await rowOf(own, second)).toMatchObject({ status: "failed", failure_code: "refused" });
  });
});

describe("a late answer", () => {
  it("to the send the row is unsettled on is the answer, without a person", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const slow = later();
    const { adapter, calls } = scripted([slow.promise]);
    const process = worker(adapter, { callTimeoutMs: 40 });
    await process.run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ failure_code: "outcome_unknown" });
    slow.answer(accepted("LATE-1"));
    await sleep(10);
    await process.run(own);

    expect(await rowOf(own, recordId)).toMatchObject({
      status: "synced",
      held_state: "present",
      external_id: "LATE-1",
      needs_check: false,
      failure_code: null,
    });
    expect((await attemptsOf(own, recordId))[0]).toMatchObject({
      outcome: "unknown",
      late_outcome: "accepted",
      late_external_id: "LATE-1",
    });
    expect(trail(own)).toEqual(["started", "outcome_unknown", "late_answer", "succeeded"]);
    expect(events(own).map((event) => event.eventType)).toEqual(["AccountingSyncFailed", "AccountingSyncSucceeded"]);
    expect(calls).toHaveLength(1);
  });

  it("that refuses sets the retry, and a late unknown says nothing", async () => {
    const own = await company();
    const recordId = await waiting(own, 2);
    const other = await waiting(own, 1);
    const slow = later();
    const silent = later();
    const { adapter } = scripted([slow.promise, silent.promise]);
    const process = worker(adapter, { callTimeoutMs: 40 });
    await process.run(own);
    slow.answer(refused("late_no"));
    silent.answer({ outcome: "unknown" });
    await sleep(10);
    await process.run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "failed", failure_code: "late_no", attempt_count: 1 });
    expect((await attemptsOf(own, other))[0]).toMatchObject({ late_outcome: null });
    expect(await rowOf(own, other)).toMatchObject({ failure_code: "outcome_unknown" });
  });

  it("that contradicts what a person said flags the row", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const slow = later();
    const { adapter, calls } = scripted([slow.promise]);
    const process = worker(adapter, { callTimeoutMs: 40 });
    await process.run(own);
    // A person said the other books hold nothing: the row waits again.
    await sql(
      `UPDATE accounting.sync_attempts SET settled_as = 'nothing', settled_by = $2, settled_at = now()
        WHERE company_id = $1`,
      [own.id, own.ceo],
    );
    await sql(
      `UPDATE accounting.sync_records SET status = 'pending', failure_code = NULL, next_attempt_at = now() + interval '1 day'
        WHERE company_id = $1`,
      [own.id],
    );
    slow.answer(accepted());
    await sleep(10);
    await process.run(own);
    const [attempt] = await attemptsOf(own, recordId);
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "needs_attention",
      failure_code: "late_answer",
      needs_check: true,
      check_attempt_id: attempt!.attempt_id,
      next_attempt_at: null,
      held_state: "nothing",
    });
    expect(trail(own).slice(2)).toEqual(["late_answer"]);
    expect(calls).toHaveLength(1);
  });
});

describe("a late answer to an older send", () => {
  it("flags the row and leaves what the newer one did", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const slow = later();
    const { adapter } = scripted([slow.promise, accepted("NEW-1")]);
    const process = worker(adapter, { callTimeoutMs: 40 });
    await process.run(own);
    await sql(
      `UPDATE accounting.sync_attempts SET settled_as = 'nothing', settled_by = $2, settled_at = now()
        WHERE company_id = $1`,
      [own.id, own.ceo],
    );
    await sql("UPDATE accounting.sync_records SET status = 'pending', failure_code = NULL WHERE company_id = $1", [own.id]);
    await process.run(own);
    slow.answer(accepted("OLD-1"));
    await sleep(10);
    await process.run(own);
    const [older] = await attemptsOf(own, recordId);
    expect(older).toMatchObject({ late_outcome: "accepted", late_external_id: "OLD-1" });
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "needs_attention",
      needs_check: true,
      check_attempt_id: older!.attempt_id,
      external_id: "NEW-1",
      held_state: "present",
    });
    expect(trail(own).at(-1)).toBe("late_answer");
  });
});

describe("a correction after what was sent", () => {
  /** The books hold the first value, and a correction of the record is approved. */
  async function corrected(amount: string) {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls, steps } = scripted([accepted("E1")]);
    const process = worker(adapter);
    await process.run(own);
    const correctionId = await correct(own, recordId, 1, amount);
    await sql("UPDATE accounting.sync_records SET status = 'pending', queued_at = now() WHERE company_id = $1", [own.id]);
    return { own, recordId, process, calls, steps, correctionId };
  }

  it("is reported at the claim, and a refused update says it failed", async () => {
    const { own, recordId, process, steps, correctionId } = await corrected("15");
    steps.push(refused("closed_period"));
    await process.run(own);
    expect(trail(own).slice(2)).toEqual([
      "correction_required",
      "started",
      "failed",
      "correction_failed",
      "retry_queued",
    ]);
    expect((await attemptsOf(own, recordId))[1]).toMatchObject({
      operation: "update",
      follows_correction: true,
      prior: { held_state: "present", external_id: "E1", confirmed_how: "provider" },
    });
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "failed",
      held_amount: "12.00",
      correction_required_for: correctionId,
    });
  });

  it("is closed by the claim when a later one takes it back", async () => {
    const { own, recordId, process, calls, steps, correctionId } = await corrected("15");
    steps.push(refused());
    await process.run(own);
    await correct(own, recordId, 2, "12");
    await sql("UPDATE accounting.sync_records SET next_attempt_at = now() WHERE company_id = $1", [own.id]);
    await process.run(own);
    expect(calls).toHaveLength(2);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "synced", correction_required_for: null });
    expect(audits(own).at(-1)).toMatchObject({
      entryType: "accounting_sync_queue_changed",
      metadata: { why: "claim", correctionClosed: correctionId },
    });
  });
});

describe("when the process stops", () => {
  it.each([
    ["after the claim", { after: (unit: number) => { if (unit === CLAIM) stops(); } }, 0, "not_made"],
    ["after step 2", { after: (unit: number) => { if (unit === CONFIRM) stops(); } }, 0, "unknown"],
    ["before the answer is recorded", { before: (unit: number) => { if (unit === RECORD) stops(); } }, 1, "unknown"],
  ] as const)("%s, the passed lease says what happened", async (_, crash, called, outcome) => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted();
    await worker(adapter).run(own, crash).catch(() => undefined);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "syncing" });
    expect(calls).toHaveLength(called);

    // Another process, before the lease has passed: it leaves the row alone.
    await worker(adapter).run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "syncing" });
    await expire(own);
    await worker(adapter).run(own);
    await sound(own);

    const attempts = await attemptsOf(own, recordId);
    expect(attempts[0]).toMatchObject({ outcome });
    if (outcome === "not_made") {
      // Nothing was sent, so it is sent now, once.
      expect(calls).toHaveLength(1);
      expect(attempts.map((attempt) => attempt.outcome)).toEqual(["not_made", "accepted"]);
      expect(trail(own)).toEqual(["queue_changed", "started", "succeeded"]);
    } else {
      expect(calls).toHaveLength(called);
      expect(attempts).toHaveLength(1);
      expect(await rowOf(own, recordId)).toMatchObject({ status: "needs_attention", failure_code: "outcome_unknown" });
      expect(trail(own)).toEqual(["started", "outcome_unknown"]);
    }
  });

  it("during the call, nothing is sent again", async () => {
    const own = await company();
    const recordId = await waiting(own);
    let dies = false;
    const { adapter, calls } = scripted([
      async () => {
        dies = true;
        return accepted();
      },
    ]);
    await worker(adapter)
      .run(own, { before: () => { if (dies) stops(); } })
      .catch(() => undefined);
    await expire(own);
    await worker(adapter).run(own);
    await worker(adapter).run(own);
    expect(calls).toHaveLength(1);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "needs_attention", failure_code: "outcome_unknown" });
    await sound(own);
  });
});

describe("what changes between the claim and the call", () => {
  /** Runs the change after the claim has committed. */
  const between = (change: () => Promise<unknown>) => ({
    after: async (unit: number) => {
      if (unit === claimUnit) await change();
    },
  });
  // Manual mode with one open request: open requests, its own unit, leases, claim.
  const claimUnit = 4;

  it.each([
    [
      "the asker is demoted",
      (of: Company) => demote(of),
      "lapsed",
    ],
    [
      "the asker is deactivated",
      async (of: Company) => {
        await person(of.id, "ceo");
        await sql("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [of.ceo]);
      },
      "lapsed",
    ],
    [
      "the company is suspended",
      (of: Company) =>
        sql("UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = now() WHERE company_id = $1", [of.id]),
      null,
    ],
    [
      "the provider is switched off",
      (of: Company) => sql("UPDATE accounting.providers SET enabled = false WHERE company_id = $1", [of.id]),
      null,
    ],
    [
      "the request is withdrawn",
      (of: Company) =>
        sql("UPDATE accounting.send_requests SET ended_at = now(), ended_how = 'withdrawn' WHERE company_id = $1", [of.id]),
      "withdrawn",
    ],
  ])("%s: no call, and nothing says one", async (_, change, how) => {
    const own = await company("manual");
    const recordId = await waiting(own);
    const requestId = await request(own, [recordId]);
    const { adapter, calls } = scripted();
    await worker(adapter).run(own, between(() => change(own)));
    expect(calls).toEqual([]);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending", leased_until: null, attempt_count: 0 });
    expect((await attemptsOf(own, recordId))[0]).toMatchObject({ outcome: "not_made", called_at: null });
    expect(await requestOf(own, requestId)).toBe(how);
    expect(trail(own).filter((entry) => entry !== "request_ended")).toEqual(["queue_changed"]);
    expect(events(own)).toEqual([]);
  });

  it("a flag from a late answer stops the call", async () => {
    const own = await company("manual");
    const recordId = await waiting(own);
    await request(own, [recordId]);
    const { adapter, calls } = scripted();
    await worker(adapter).run(
      own,
      between(() => sql("UPDATE accounting.sync_records SET needs_check = true WHERE company_id = $1", [own.id])),
    );
    expect(calls).toEqual([]);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "needs_attention", needs_check: true });
  });

  it("manual mode chosen in between stops a send no request asked for", async () => {
    const own = await company("automatic");
    const recordId = await waiting(own);
    const { adapter, calls } = scripted();
    await worker(adapter).run(own, {
      after: async (unit) => {
        if (unit === CLAIM) await sql("UPDATE accounting.settings SET sync_mode = 'manual' WHERE company_id = $1", [own.id]);
      },
    });
    expect(calls).toEqual([]);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending" });
  });

  it("a correction lets the old value go out, and the row waits with the new one", async () => {
    const own = await company();
    const recordId = await waiting(own);
    let correctionId = "";
    const { adapter, calls } = scripted([
      async () => {
        correctionId = await correct(own, recordId, 1, "15");
        return accepted("E1");
      },
    ]);
    const process = worker(adapter, { maxSends: 1 });
    await process.run(own);
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "pending",
      held_amount: "12.00",
      current_amount: "15.00",
      correction_required_for: correctionId,
    });
    expect(trail(own)).toEqual(["started", "succeeded", "correction_required"]);

    await process.run(own);
    expect(calls.at(-1)).toMatchObject({ operation: "update", amount: "15.00", externalId: "E1" });
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "synced",
      held_amount: "15.00",
      external_id: "X1",
      correction_required_for: null,
    });
    expect(trail(own).slice(3)).toEqual(["started", "succeeded", "correction_succeeded"]);
    expect(audits(own).at(-1)).toMatchObject({
      destinationObjectType: "correction_record",
      destinationObjectId: correctionId,
    });
  });

  it("a correction the sweep stores during a first create is reported when the answer is recorded", async () => {
    const own = await company();
    const recordId = await waiting(own);
    let correctionId = "";
    const { adapter } = scripted([
      async () => {
        correctionId = await correct(own, recordId, 1, "15");
        await sweep(own);
        // Nothing is held yet, so the sweep stores the value and reports nothing.
        expect(await rowOf(own, recordId)).toMatchObject({ current_amount: "15.00", correction_required_for: null });
        return accepted("E1");
      },
    ]);
    await worker(adapter, { maxSends: 1 }).run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending", correction_required_for: correctionId });
    expect(trail(own)).toEqual(["started", "succeeded", "correction_required"]);
  });

  it("a correction taken back during a refused send is closed, and the queue says so", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, steps } = scripted([accepted("E1")]);
    const process = worker(adapter, { maxSends: 1 });
    await process.run(own);
    const first = await correct(own, recordId, 1, "15");
    await sweep(own);
    expect(await rowOf(own, recordId)).toMatchObject({ correction_required_for: first });
    steps.push(async () => {
      await correct(own, recordId, 2, "12");
      return refused();
    });
    await process.run(own);
    // Refused, and the books hold what the record says again.
    expect(await rowOf(own, recordId)).toMatchObject({ status: "synced", correction_required_for: null });
    expect(trail(own).slice(-2)).toEqual(["correction_failed", "queue_changed"]);
  });

  it("a correction and a refusal: the new value goes next, counted afresh", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter } = scripted([
      async () => {
        await correct(own, recordId, 1, "15");
        return refused();
      },
    ]);
    await worker(adapter, { maxSends: 1 }).run(own);
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "pending",
      attempt_count: 0,
      next_attempt_at: null,
      current_amount: "15.00",
    });
  });

  it("a corrected value not yet swept starts the count again at the claim", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter } = scripted([refused(), refused()]);
    const process = worker(adapter);
    await process.run(own);
    await correct(own, recordId, 1, "15");
    await sql(
      "UPDATE accounting.sync_records SET attempt_count = 4, next_attempt_at = now() WHERE company_id = $1",
      [own.id],
    );
    await process.run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "failed", attempt_count: 1, current_amount: "15.00" });
  });

  it("a default changed during the call moves a refused row, to wait afresh", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter } = scripted([
      async () => {
        await sql("INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, 'xero', true, $2)", [
          own.id,
          own.ceo,
        ]);
        await sql("UPDATE accounting.settings SET default_provider = 'xero' WHERE company_id = $1", [own.id]);
        return refused();
      },
    ]);
    await worker(adapter).run(own);
    expect(await rowOf(own, recordId)).toMatchObject({
      status: "pending",
      provider: "xero",
      attempt_count: 0,
      next_attempt_at: null,
      failure_code: null,
    });
    expect(audits(own).at(-1)).toMatchObject({
      entryType: "accounting_sync_queue_changed",
      previousValue: { status: "syncing", provider: "simulated" },
      newValue: { status: "pending", provider: "xero" },
    });
    expect(events(own).map((event) => event.eventType)).toEqual(["AccountingSyncFailed"]);
    expect(events(own)[0]!.payload).toMatchObject({ provider: "simulated", willRetry: false });
  });
});

describe("what changes while the call is out", () => {
  it.each([
    ["the asker is demoted", (of: Company) => demote(of)],
    [
      "the company is suspended",
      (of: Company) =>
        sql(
          "UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = now() WHERE company_id = $1",
          [of.id],
        ),
    ],
    [
      "the provider is switched off",
      (of: Company) => sql("UPDATE accounting.providers SET enabled = false WHERE company_id = $1", [of.id]),
    ],
    [
      "the request is withdrawn",
      (of: Company) =>
        sql("UPDATE accounting.send_requests SET ended_at = now(), ended_how = 'withdrawn' WHERE company_id = $1", [of.id]),
    ],
  ])("%s: the send out is recorded truthfully and no other is made", async (_, change) => {
    const own = await company("manual");
    const first = await waiting(own, 2);
    const second = await waiting(own, 1);
    await request(own, [first, second]);
    const { adapter, calls } = scripted([
      async () => {
        await change(own);
        return accepted("OUT-1");
      },
    ]);
    const process = worker(adapter);
    await process.run(own);
    await process.run(own);
    expect(calls).toHaveLength(1);
    expect(await rowOf(own, first)).toMatchObject({ status: "synced", external_id: "OUT-1", provider: "simulated" });
    expect(await rowOf(own, second)).toMatchObject({ status: "pending" });
    // A demotion also shows the next row claimed and not made: step 2 is where the request lapses.
    expect(trail(own).filter((entry) => entry === "started" || entry === "succeeded")).toEqual(["started", "succeeded"]);
    expect(events(own).map((event) => event.eventType)).toEqual(["AccountingSyncSucceeded"]);
  });

  it("an excluded row is never sent, automatic mode included", async () => {
    const own = await company("automatic");
    const recordId = await waiting(own);
    await sql(
      "UPDATE accounting.sync_records SET excluded_at = now(), excluded_by = $2, exclude_reason = 'Not for the books' WHERE record_id = $1",
      [recordId, own.ceo],
    );
    const { adapter, calls } = scripted();
    await worker(adapter).run(own);
    expect(calls).toEqual([]);
    expect(await attemptsOf(own, recordId)).toEqual([]);
  });

  it("a correction between the claim and the call lets the frozen value go, and the row waits", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted();
    await worker(adapter, { maxSends: 1 }).run(own, {
      after: async (unit) => {
        if (unit === CLAIM) await correct(own, recordId, 1, "15");
      },
    });
    expect(calls).toMatchObject([{ amount: "12.00" }]);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending", held_amount: "12.00", current_amount: "15.00" });
  });
});

describe("a switch holding the providers' lock", () => {
  /** A switch that takes the lock, turns the provider off and commits a little later, having looked. */
  async function switchingOff(of: Company, look: () => Promise<void>) {
    let held!: () => void;
    const locked = new Promise<void>((resolve) => (held = resolve));
    const done = pools.owner.inTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${of.id}`]);
      await client.query("UPDATE accounting.providers SET enabled = false WHERE company_id = $1", [of.id]);
      held();
      await sleep(400);
      await look();
    });
    await locked;
    return { done };
  }

  it.each([
    ["the claim", CLAIM, [] as string[]],
    ["step 2", CONFIRM, ["not_made"]],
  ])("is waited for by %s, and nothing is called", async (_, at, outcomes) => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted();
    let holding: Promise<unknown> = Promise.resolve();
    let seen: unknown;
    await worker(adapter).run(own, {
      before: async (unit) => {
        if (unit !== at) return;
        const { done } = await switchingOff(own, async () => {
          seen = { calls: calls.length, attempts: (await attemptsOf(own, recordId)).map((a) => a.called_at) };
        });
        holding = done;
      },
    });
    await holding;
    expect(seen).toEqual({ calls: 0, attempts: outcomes.map(() => null) });
    expect(calls).toEqual([]);
    expect((await attemptsOf(own, recordId)).map((attempt) => attempt.outcome)).toEqual(outcomes);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending" });
  });
});

describe("a unit that fails", () => {
  it("after the answer is recorded leaves it as it was: the same answer again is not a late one", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted([accepted("ONCE")]);
    const process = worker(adapter);
    await expect(process.run(own, { lostReply: RECORD })).rejects.toThrow("could not finish");
    await process.run(own);
    expect(calls).toHaveLength(1);
    expect((await attemptsOf(own, recordId))[0]).toMatchObject({ outcome: "accepted", late_outcome: null });
    expect(trail(own)).toEqual(["started", "succeeded"]);
    expect(events(own)).toHaveLength(1);
  });

  it("for one request stops no send", async () => {
    const own = await company("automatic");
    const recordId = await waiting(own);
    await request(own, "all");
    const { adapter, calls } = scripted();
    await expect(worker(adapter).run(own, { lostReply: 2 })).rejects.toThrow("could not finish");
    expect(calls.map((call) => call.reference)).toEqual([`ledger:${recordId}`]);
  });
});

describe("what the claim decides without a send", () => {
  it("done when the books already hold it, and on to the next row", async () => {
    const own = await company();
    const same = await waiting(own, 2);
    const next = await waiting(own, 1);
    await seeded(
      `UPDATE accounting.sync_records SET held_state = 'present', held_amount = 12, held_entry_date = '2026-02-01',
         held_category = 'travel', held_sequence = 0, confirmed_how = 'provider', confirmed_at = now()
       WHERE company_id = $1 AND record_id = $2`,
      [own.id, same],
    );
    const { adapter, calls } = scripted();
    await worker(adapter).run(own);
    expect(await rowOf(own, same)).toMatchObject({ status: "synced" });
    expect(await rowOf(own, next)).toMatchObject({ status: "synced" });
    expect(calls).toHaveLength(1);
    expect(trail(own)).toEqual(["queue_changed", "started", "succeeded"]);
  });

  it.each([
    ["the provider cannot update", { canUpdate: false }, "X9"],
    ["a person typed the entry", {}, null],
  ])("a person is needed when %s", async (_, abilities, externalId) => {
    const own = await company();
    const recordId = await waiting(own);
    await seeded(
      `UPDATE accounting.sync_records SET held_state = 'present', held_amount = 10, held_entry_date = '2026-02-01',
         held_category = 'travel', held_sequence = 0, external_id = $2, confirmed_how = 'by_hand',
         confirmed_by = $3, confirmed_at = now()
       WHERE company_id = $1`,
      [own.id, externalId, own.ceo],
    );
    const { adapter, calls } = scripted([], abilities);
    await worker(adapter).run(own);
    expect(calls).toEqual([]);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "needs_attention", failure_code: "cannot_correct" });
    expect(await attemptsOf(own, recordId)).toEqual([]);
    expect(trail(own)).toEqual(["blocked", "queue_changed"]);
    expect(newValueOf(own, "blocked")).toEqual({ operation: "update", simulated: true });
  });
});

describe("which rows go, and the requests", () => {
  it("in manual mode only what was asked: by id, or queued before an `all`", async () => {
    const own = await company("manual");
    const named = await waiting(own, 30);
    const unasked = await waiting(own, 20);
    const { adapter, calls } = scripted();
    const process = worker(adapter);
    await process.run(own);
    expect(calls).toEqual([]);

    const byId = await request(own, [named]);
    await process.run(own);
    expect(calls.map((call) => call.reference)).toEqual([`ledger:${named}`]);
    expect((await attemptsOf(own, named))[0]).toMatchObject({ request_id: byId, requested_by: own.ceo });

    const all = await request(own, "all");
    const younger: string = await waiting(own, -5);
    await process.run(own);
    expect(calls.map((call) => call.reference)).toEqual([`ledger:${named}`, `ledger:${unasked}`]);
    expect((await attemptsOf(own, unasked))[0]).toMatchObject({ request_id: all });
    expect(await rowOf(own, younger)).toMatchObject({ status: "pending" });
    expect(audits(own).filter((entry) => entry.metadata !== undefined)[0]!.metadata).toEqual({ requestedBy: own.ceo });
  });

  it("lapse when the asker may no longer send, and end as done when nothing is left a minute on", async () => {
    const own = await company("manual");
    const recordId = await waiting(own);
    const { adapter } = scripted([refused()]);
    const process = worker(adapter);
    const fresh = await request(own, "all");
    const old = await request(own, [recordId], 120);
    await process.run(own);
    // The refused row is still to be sent: both stand.
    expect(await requestOf(own, old)).toBeNull();
    expect(await requestOf(own, fresh)).toBeNull();

    await sql("UPDATE accounting.sync_records SET status = 'not_needed', next_attempt_at = NULL WHERE company_id = $1", [own.id]);
    await process.run(own);
    expect(await requestOf(own, old)).toBe("done");
    expect(await requestOf(own, fresh)).toBeNull();
    expect(audits(own).at(-1)).toMatchObject({
      entryType: "accounting_sync_request_ended",
      sourceObjectId: old,
      newValue: { endedHow: "done", scope: "records", simulated: true },
    });

    await demote(own);
    await worker(undefined).run(own);
    expect(await requestOf(own, fresh)).toBe("lapsed");
  });

  it("a request whose records a newer one took over ends as done", async () => {
    const own = await company("manual");
    const recordId = await waiting(own);
    const first = await request(own, [recordId], 120);
    const second = await request(own, [recordId]);
    await worker(undefined).run(own);
    expect(await requestOf(own, first)).toBe("done");
    expect(await requestOf(own, second)).toBeNull();
  });

  it("a row excluded or flagged does not keep a request open", async () => {
    const own = await company("manual");
    const excluded = await waiting(own);
    const flagged = await waiting(own);
    const requestId = await request(own, [excluded, flagged], 120);
    await sql(
      "UPDATE accounting.sync_records SET excluded_at = now(), excluded_by = $2, exclude_reason = 'Not for the books' WHERE record_id = $1",
      [excluded, own.ceo],
    );
    await sql("UPDATE accounting.sync_records SET needs_check = true, status = 'needs_attention' WHERE record_id = $1", [flagged]);
    const { adapter, calls } = scripted();
    await worker(adapter).run(own);
    expect(await requestOf(own, requestId)).toBe("done");
    expect(calls).toEqual([]);
  });

  it("without the simulated option nothing is claimed", async () => {
    const own = await company();
    const recordId = await waiting(own);
    await worker(undefined).run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending" });
    expect(await attemptsOf(own, recordId)).toEqual([]);
  });
});

describe("the limits of a run", () => {
  it("at most the most sends, oldest first", async () => {
    const own = await company();
    const oldest = await waiting(own, 30);
    const middle = await waiting(own, 20);
    await waiting(own, 10);
    const { adapter, calls } = scripted();
    await worker(adapter, { maxSends: 2 }).run(own);
    expect(calls.map((call) => call.reference)).toEqual([`ledger:${oldest}`, `ledger:${middle}`]);
  });

  it("nothing new after the budget", async () => {
    const own = await company();
    await waiting(own, 2);
    await waiting(own, 1);
    let time = 0;
    const { adapter, calls } = scripted([
      async () => {
        time = 30_000;
        return accepted();
      },
    ]);
    await worker(adapter, {}, () => time).run(own);
    expect(calls).toHaveLength(1);
  });

  it("the budget starts with the sending, not with the housekeeping", async () => {
    const own = await company();
    await waiting(own);
    let time = 0;
    const { adapter, calls } = scripted();
    await worker(adapter, {}, () => time).run(own, {
      before: (unit) => {
        if (unit === 1) time = 100_000;
      },
    });
    expect(calls).toHaveLength(1);
  });

  it("starts no call when the stop comes between the claim and the call", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const stop = new AbortController();
    const { adapter, calls } = scripted();
    await worker(adapter).run(own, {
      stopSignal: stop.signal,
      after: (unit) => {
        if (unit === CLAIM) stop.abort();
      },
    });
    expect(calls).toHaveLength(0);
    await expire(own);
    await worker(undefined).run(own);
    expect((await attemptsOf(own, recordId)).map((attempt) => attempt.outcome)).toEqual(["not_made"]);
  });

  it("logs nothing of what a provider threw", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter, calls } = scripted([
      () => Promise.reject(new Error("token sk-SECRET-9 of Ada Lovelace was refused")),
    ]);
    const process = worker(adapter);
    await process.run(own);
    expect(calls).toHaveLength(1);
    expect(process.warned).toContain("A provider's send threw");
    const everything = JSON.stringify(process.logged, (_, value: unknown) =>
      value instanceof Error ? `${value.message} ${value.stack}` : value,
    );
    expect(everything + process.warned.join()).not.toMatch(/SECRET|Lovelace/);
    expect(process.logged).toContainEqual({ attemptId: (await attemptsOf(own, recordId))[0]!.attempt_id });
  });

  it.each([
    ["a sentence", "Account of Ada Lovelace is closed", "refused"],
    ["too long", "x".repeat(65), "refused"],
    ["a code", "bad.account-4_b", "bad.account-4_b"],
  ])("keeps a refusal code that is %s as such", async (_, code, kept) => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter } = scripted([{ outcome: "refused", code }]);
    await worker(adapter).run(own);
    expect((await attemptsOf(own, recordId))[0]).toMatchObject({ error_code: kept });
    expect(await rowOf(own, recordId)).toMatchObject({ failure_code: kept });
  });

  it("leaves the passed leases for the next run while the providers are being switched", async () => {
    const own = await company();
    const recordId = await waiting(own);
    const { adapter } = scripted();
    await worker(adapter)
      .run(own, { after: (unit) => { if (unit === CLAIM) stops(); } })
      .catch(() => undefined);
    await expire(own);
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${own.id}`]);
      await worker(adapter).run(own, { lockTimeoutMs: 100 });
    });
    expect(await rowOf(own, recordId)).toMatchObject({ status: "syncing" });
  });

  it("counts one try of an answer a run, however often the run tries it", async () => {
    const own = await company();
    const first = await waiting(own, 20);
    for (let i = 12; i > 0; i -= 1) await waiting(own, i);
    const { adapter } = scripted();
    const process = worker(adapter);
    const refuses = (entry: AuditEntryInput) =>
      entry.entryType === AUDIT_CATALOGUE.syncSucceeded.type && entry.sourceObjectId === first;
    await expect(process.run(own, { refuses })).rejects.toThrow("could not finish");
    expect(await rowOf(own, first)).toMatchObject({ status: "syncing" });
    await process.run(own);
    expect(await rowOf(own, first)).toMatchObject({ status: "synced" });
  });

  it("an old request for all does not send a new value of a row that had stopped", async () => {
    const own = await company("manual");
    const recordId = await waiting(own, 120);
    await sql(
      `UPDATE accounting.sync_records SET status = 'needs_attention', failure_code = 'max_retries', attempt_count = 5
        WHERE record_id = $1`,
      [recordId],
    );
    await request(own, "all");
    await correct(own, recordId, 1, "15");
    await sweep(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "pending", attempt_count: 0 });
    const { adapter, calls } = scripted();
    await worker(adapter).run(own);
    expect(calls).toEqual([]);
  });

  it("a stop finishes the send in hand and starts no other", async () => {
    const own = await company();
    const first = await waiting(own, 2);
    await waiting(own, 1);
    const stop = new AbortController();
    const { adapter, calls } = scripted([
      async () => {
        stop.abort();
        return accepted();
      },
    ]);
    await worker(adapter).run(own, { stopSignal: stop.signal });
    expect(calls).toHaveLength(1);
    expect(await rowOf(own, first)).toMatchObject({ status: "synced" });
  });
});

describe("two workers and locks held", () => {
  it("send each row once", async () => {
    const own = await company();
    const records = [];
    for (let i = 0; i < 6; i += 1) records.push(await waiting(own, 10 - i));
    const slowly = () => sleep(15).then(() => accepted(null));
    const { adapter, calls } = scripted(Array.from({ length: 12 }, () => slowly));
    await Promise.all([worker(adapter).run(own), worker(adapter).run(own)]);
    expect(calls.map((call) => call.reference).sort()).toEqual(records.map((id) => `ledger:${id}`).sort());
    for (const id of records) expect(await rowOf(own, id)).toMatchObject({ status: "synced" });
  });

  it("a row someone holds is passed over", async () => {
    const own = await company();
    const held = await waiting(own, 2);
    const free = await waiting(own, 1);
    const { adapter } = scripted();
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM accounting.sync_records WHERE record_id = $1 FOR UPDATE", [held]);
      await worker(adapter).run(own, { lockTimeoutMs: 200 });
    });
    expect(await rowOf(own, held)).toMatchObject({ status: "pending" });
    expect(await rowOf(own, free)).toMatchObject({ status: "synced" });
  });

  it.each([
    ["the row", (of: Company) => ["SELECT 1 FROM accounting.sync_records WHERE company_id = $1 FOR UPDATE", [of.id]] as const],
    [
      "the providers",
      (of: Company) =>
        ["SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`accounting.provider:${of.id}`]] as const,
    ],
  ])("an answer in hand waits for %s and is recorded, without a second call", async (_, lock) => {
    const own = await company();
    const recordId = await waiting(own);
    let release!: () => void;
    let holding: Promise<unknown> = Promise.resolve();
    let seenWhileHeld: unknown = "not looked";
    const { adapter, calls } = scripted([
      async () => {
        let held!: () => void;
        const locked = new Promise<void>((resolve) => (held = resolve));
        holding = pools.owner.inTransaction(async (client) => {
          const [text, values] = lock(own);
          await client.query(text, [...values]);
          held();
          await new Promise<void>((resolve) => (release = resolve));
        });
        await locked;
        // While it is held, nothing of the answer is written.
        setTimeout(() => {
          void attemptsOf(own, recordId).then(([attempt]) => {
            seenWhileHeld = attempt!.outcome;
            release();
          });
        }, 500);
        return accepted("HELD-1");
      },
    ]);
    await worker(adapter).run(own, { lockTimeoutMs: 100 });
    await holding;
    expect(seenWhileHeld).toBeNull();
    expect(await rowOf(own, recordId)).toMatchObject({ status: "synced", external_id: "HELD-1" });
    expect(calls).toHaveLength(1);
  });

  it("an answer that outlives its lease is recorded as late by the next run", async () => {
    const own = await company();
    const recordId = await waiting(own);
    let release!: () => void;
    let holding: Promise<unknown> = Promise.resolve();
    const { adapter, calls } = scripted([
      async () => {
        let held!: () => void;
        const locked = new Promise<void>((resolve) => (held = resolve));
        holding = pools.owner.inTransaction(async (client) => {
          await client.query("SELECT 1 FROM accounting.sync_records WHERE company_id = $1 FOR UPDATE", [own.id]);
          held();
          await new Promise<void>((resolve) => (release = resolve));
        });
        await locked;
        return accepted("LONG-1");
      },
    ]);
    const process = worker(adapter, { leaseMs: 400 });
    await expect(process.run(own, { lockTimeoutMs: 100 })).rejects.toThrow("could not finish");
    release();
    await holding;
    expect(await rowOf(own, recordId)).toMatchObject({ status: "syncing" });
    await process.run(own);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "synced", external_id: "LONG-1" });
    expect(calls).toHaveLength(1);
  });
});

describe("as the worker runs it", () => {
  it("is registered, and sends with the worker's own rights and the real ports", async () => {
    const own = await company("manual");
    const recordId = await waiting(own);
    await request(own, [recordId]);
    const { adapter, calls } = scripted();
    const running = (await startWorker({
      modules: [createIdentityModule(), tenantModule, createAccountingModule({ simulatedProvider: adapter })],
      env: {
        NODE_ENV: "test",
        LEDGER_WORKER_DATABASE_URL: readTestDatabaseInputs().workerTestUrl,
        APP_ORIGIN: "http://localhost:5000",
      },
      loadOptions: { loadDotEnv: false },
      logger: createLogger({ service: "worker", level: "fatal" }),
      exit: () => undefined,
      installRunner: () => undefined,
      registerCrashHandlers: () => undefined,
      handleSignals: false,
      startLoop: false,
    }))!;
    try {
      await running.tasks.runOnce("accounting.send");
    } finally {
      await running.stop();
    }
    // The pass is over every active company, the other tests' included.
    expect(calls.filter((call) => call.reference === `ledger:${recordId}`)).toHaveLength(1);
    expect(await rowOf(own, recordId)).toMatchObject({ status: "synced" });
  }, 60_000);
});
