/**
 * The stage of G3: the Phase 5 chain with Accounting and the scripted provider, two workers stepped by hand, a company
 * with one approved expense, the owner's crash points and pauses, and what each row checks at its end.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect } from 'vitest';
import { createAccountingModule } from '../../../modules/accounting/index.ts';
import type { Harness } from '../harness.ts';
import { bounded, Latch, pollUntil } from '../latch.ts';
import { auditEntries } from '../phase3/part-1.ts';
import { appModules, company5, eventsOf, gate5, type Gate5, type Tokens } from '../phase5/app.ts';
import { correctedByRoute, type Values } from '../phase5/corrections.ts';
import type { World } from '../phase5/world.ts';
import { testUrls } from '../test-env.ts';
import { acct, enable, good, putSettings } from './app.ts';
import { cost, day } from './expenses.ts';
import { FakeBooks, type Script } from './provider.ts';
import { setOthersAside, startTasks } from './tasks.ts';

export interface Row {
  [column: string]: any;
}
export interface Company {
  readonly w: World;
  readonly t: Tokens;
  readonly id: string;
  readonly record: string;
  readonly reference: string;
}
export interface Worker {
  sweep(): Promise<void>;
  send(): Promise<void>;
  /** A run in which errors are expected: the crash rows. */
  crashing(task?: 'accounting.send' | 'accounting.sweep'): Promise<void>;
  stop(): Promise<void>;
}

/** The cost every company starts with (`pendingExpense`'s values). */
export const entryOf = (w: World, over: Record<string, string> = {}) => ({
  jobId: w.j1, amount: '12.50', currency: 'GBP', category: 'travel', entryDate: '2026-01-05', ...over,
});

export class Stage {
  readonly books = new FakeBooks();
  g!: Gate5;
  a!: Worker;
  b!: Worker;
  private readonly companies: string[] = [];
  private readonly latches: Latch[] = [];
  private readonly cleanups: Array<() => Promise<void>> = [];

  private constructor(readonly h: Harness) {}

  static async open(h: Harness): Promise<Stage> {
    await setOthersAside(h);
    const stage = new Stage(h);
    stage.g = await gate5(h, [stage.module()]);
    stage.a = await stage.worker();
    stage.b = await stage.worker();
    return stage;
  }

  module() {
    return createAccountingModule({ simulatedProvider: this.books.adapter });
  }

  async worker(): Promise<Worker> {
    const made = await startTasks([...(await appModules()), this.module()], { startLoop: false });
    if (!made.running) throw new Error('gate: the worker did not start');
    const { running, capture } = made;
    const clean = (task: string) => async () => {
      const seen = capture.lines().length;
      await running.tasks.runOnce(task);
      const failed = capture.lines().slice(seen).filter((l) => l.level === 'error' || l.level === 'fatal');
      if (failed.length > 0) throw new Error(`gate: an error was logged during ${task}: ${JSON.stringify(failed[0])}`);
    };
    return {
      sweep: clean('accounting.sweep'),
      send: clean('accounting.send'),
      crashing: async (task = 'accounting.send') => {
        await running.tasks.runOnce(task).catch(() => undefined);
      },
      stop: () => running.stop(),
    };
  }

  /** After each row: latches open, triggers gone, and the row's companies suspended, so that no later run touches them. */
  async tidy(): Promise<void> {
    for (const latch of this.latches.splice(0)) latch.release();
    for (const cleanup of this.cleanups.splice(0).reverse()) await cleanup();
    this.books.onCall = undefined;
    this.books.adapter.canUpdate = true;
    this.books.adapter.canVoid = true;
    for (const id of this.companies.splice(0)) await this.suspend(id);
  }

  async close(): Promise<void> {
    await this.tidy();
    await this.a?.stop();
    await this.b?.stop();
    await this.g?.worker.stop();
    this.g?.close();
  }

  latch(): Latch {
    const latch = new Latch({ boundMs: 20_000 });
    this.latches.push(latch);
    return latch;
  }

  /** A script whose call stays out until `release`. */
  held(script: Script): { script: Script; latch: Latch } {
    const latch = this.latch();
    return { script: { ...script, hold: latch }, latch };
  }

  /** A company with the provider on and one expense swept into `pending`; `ask` then names nothing yet. */
  async company(options: { auto?: boolean; sweep?: boolean } = {}): Promise<Company> {
    const { w, t } = await company5(this.h);
    this.companies.push(w.companyId);
    await enable(this.g, t.c1, day(-1));
    if (options.auto) await putSettings(this.g, t.c1, { syncMode: 'automatic' });
    const record = await cost(this.h, { w });
    if (options.sweep !== false) await this.a.sweep();
    return { w, t, id: w.companyId, record, reference: `ledger:${record}` };
  }

  async expense(c: Company): Promise<{ record: string; reference: string }> {
    const record = await cost(this.h, { w: c.w });
    return { record, reference: `ledger:${record}` };
  }

  // --- the person's commands -----------------------------------------------------------------------------------------

  async ask(c: Company, body: Record<string, unknown> = { all: true }, token = c.t.c1) {
    const requestId = (body.requestId as string | undefined) ?? randomUUID();
    const res = await acct(this.g, 'post', '/send-requests', token, { ...body, requestId });
    expect([res.status, res.body.error?.code]).toEqual([200, undefined]);
    return requestId;
  }
  /** Asks for everything and runs the task. */
  async sendAll(c: Company, worker: Worker = this.a) {
    await this.ask(c);
    await worker.send();
  }
  post(path: string, token: string, body: unknown = {}) {
    return acct(this.g, 'post', path, token, body);
  }
  async answer(c: Company, body: Record<string, unknown>, record = c.record, token = c.t.c1) {
    const note = body.answer === 'attempt' ? {} : { note: 'Gate answer note' };
    // `current` and `nothing` name the record as the person saw it: by default as it is now
    const seen = (body.answer === 'current' || body.answer === 'nothing') && !('version' in body) ? { version: await this.version(c, record) } : {};
    return this.post(`/records/${record}/held`, token, { ...note, ...seen, ...body });
  }
  async version(c: Company, record = c.record, token = c.t.c1): Promise<string | number> {
    return (await good(this.g, 'get', `/records/${record}`, token)).version;
  }
  async answered(c: Company, body: Record<string, unknown>, record = c.record) {
    const res = await this.answer(c, body, record);
    expect([res.status, res.body.error?.code]).toEqual([200, undefined]);
    return res.body.data;
  }
  async refusedWith(request: PromiseLike<any>, status: number, code: string) {
    const res = await request;
    expect([res.status, res.body.error?.code]).toEqual([status, code]);
  }
  shown(c: Company, record = c.record) {
    return good(this.g, 'get', `/records/${record}`, c.t.c1);
  }
  requests(c: Company) {
    return this.rows('SELECT * FROM accounting.send_requests WHERE company_id = $1 ORDER BY created_at, request_id', [c.id]);
  }

  /** A correction asked and approved by the second CEO, who did not write the cost. */
  async correct(c: Company, values: Values, record = c.record) {
    return correctedByRoute(this.g, c.t.c2, c.t.c2, record, values);
  }

  // --- what is stored ------------------------------------------------------------------------------------------------

  async rows(text: string, values: unknown[] = []): Promise<Row[]> {
    return (await this.h.ownerQuery<Row>(text, values)).rows;
  }
  async row(c: Company, record = c.record): Promise<Row> {
    const found = await this.rows('SELECT * FROM accounting.sync_records WHERE company_id = $1 AND record_id = $2', [c.id, record]);
    expect(found).toHaveLength(1);
    return found[0]!;
  }
  attempts(c: Company, record = c.record): Promise<Row[]> {
    return this.rows(
      `SELECT a.* FROM accounting.sync_attempts a JOIN accounting.sync_records r USING (company_id, sync_id)
        WHERE a.company_id = $1 AND r.record_id = $2 ORDER BY a.attempt_no`,
      [c.id, record],
    );
  }
  async audit(c: Company, type: string, record?: string) {
    return auditEntries(this.h, c.id, { type, ...(record ? { sourceObjectId: record } : {}) });
  }
  events(c: Company, type: string) {
    return eventsOf(this.h, c.id, type);
  }

  /**
   * The books hold exactly this for the record, once (or nothing), after exactly these operations, with no send that a
   * provider could not have taken. Where the row says it knows (`synced`), it says the same.
   */
  async booksHold(c: Company, expected: Record<string, string> | null, operations: string[], record = c.record): Promise<void> {
    const reference = `ledger:${record}`;
    expect(this.books.entries(reference).map(({ externalId: _, ...entry }) => entry)).toEqual(expected === null ? [] : [expected]);
    expect(this.books.callsOf(reference).map((call) => call.operation)).toEqual(operations);
    expect(this.books.anomalies.filter((a) => a.reference === reference)).toEqual([]);
    const row = await this.row(c, record);
    if (row.status !== 'synced') return;
    if (expected === null) expect([row.held_state, row.held_amount]).toEqual(['removed', '0.00']);
    else {
      expect([row.held_state, row.held_amount, row.held_category]).toEqual(['present', expected.amount, expected.category]);
      // what a person confirmed may carry no id
      if (row.confirmed_how !== 'by_hand') expect(row.external_id).toBe(this.books.entries(reference)[0]!.externalId);
    }
  }

  // --- the owner: time, the asker, the company -----------------------------------------------------------------------

  /** The first worker's process ends, and with it whatever answer it still held; another starts. */
  async restart(): Promise<void> {
    await this.a.stop();
    this.a = await this.worker();
  }

  /** The lease of the record's send has passed. */
  async expire(c: Company, record = c.record): Promise<void> {
    await this.rows(`UPDATE accounting.sync_records SET leased_until = clock_timestamp() - interval '1 second' WHERE company_id = $1 AND record_id = $2`, [c.id, record]);
  }
  async demote(c: Company, userId = c.w.ceo.userId): Promise<void> {
    await this.rows(`UPDATE identity.user_roles SET role = 'pm' WHERE company_id = $1 AND user_id = $2`, [c.id, userId]);
  }
  async suspend(companyId: string): Promise<void> {
    await this.rows(
      `UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp()
        WHERE company_id = $1 AND status = 'active'`, [companyId],
    );
  }

  // --- the owner: crash points and pauses ----------------------------------------------------------------------------

  private async trigger(table: string, when: string, body: string, timing = 'BEFORE'): Promise<() => Promise<void>> {
    const name = `gate_${randomUUID().replaceAll('-', '')}`;
    await this.rows(`CREATE FUNCTION accounting.${name}() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
      BEGIN ${body}; RETURN NEW; END $$`);
    const [event, condition] = when.split(' WHEN ') as [string, string];
    await this.rows(`CREATE TRIGGER aaa_${name} ${timing} ${event} ON ${table} FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION accounting.${name}()`);
    let gone = false;
    const drop = async () => {
      if (gone) return;
      gone = true;
      await this.rows(`DROP TRIGGER aaa_${name} ON ${table}`);
      await this.rows(`DROP FUNCTION accounting.${name}()`);
    };
    this.cleanups.push(drop);
    return drop;
  }
  /** The unit that does this write dies. Returns what lets it through again. */
  crashAt(point: 'claim' | 'called' | 'outcome' | 'late', c: Company): Promise<() => Promise<void>> {
    const when = {
      claim: `INSERT WHEN (NEW.company_id = '${c.id}')`,
      called: `UPDATE WHEN (NEW.company_id = '${c.id}' AND OLD.called_at IS NULL AND NEW.called_at IS NOT NULL)`,
      outcome: `UPDATE WHEN (NEW.company_id = '${c.id}' AND OLD.outcome IS NULL AND NEW.outcome IS NOT NULL)`,
      late: `UPDATE WHEN (NEW.company_id = '${c.id}' AND OLD.late_outcome IS NULL AND NEW.late_outcome IS NOT NULL)`,
    }[point];
    return this.trigger('accounting.sync_attempts', when, `RAISE EXCEPTION 'gate: the process stops here'`);
  }
  /** Fails every audit entry of the company, until the returned call. */
  failAudit(c: Company): Promise<() => Promise<void>> {
    return this.trigger('audit.audit_entries', `INSERT WHEN (NEW.company_id = '${c.id}')`, `RAISE EXCEPTION 'gate: this write fails'`);
  }
  /**
   * The statement that does this waits, with every lock its unit has taken, until `release`. The key is held on a
   * connection of its own: the owner pool has two.
   */
  async pause(table: 'sync_attempts' | 'sync_records' | 'providers', when: string, timing = 'AFTER') {
    const key = Math.floor(Math.random() * 1e9);
    const drop = await this.trigger(`accounting.${table}`, when, `PERFORM pg_catalog.pg_advisory_xact_lock_shared(${key})`, timing);
    const holder = await this.holding(`SELECT pg_advisory_xact_lock(${key})`);
    const release = async () => {
      await holder();
      await drop();
    };
    this.cleanups.push(holder);
    return release;
  }
  /** The owner inside a transaction of its own, for the bulk copy; the caller commits and ends it. */
  async holdingOpen(): Promise<pg.Client> {
    const client = new pg.Client({ connectionString: testUrls().owner });
    await client.connect();
    await client.query('BEGIN');
    return client;
  }
  /** Takes a lock on a connection of its own and keeps it until the returned call. */
  async holding(text: string, values: unknown[] = []): Promise<() => Promise<void>> {
    const client = new pg.Client({ connectionString: testUrls().owner });
    await client.connect();
    await client.query('BEGIN');
    await bounded(client.query(text, values), 10_000, 'taking a lock');
    let done = false;
    const release = async () => {
      if (done) return;
      done = true;
      await client.query('ROLLBACK');
      await client.end();
    };
    this.cleanups.push(release);
    return release;
  }
  async waiting(count: number): Promise<void> {
    await pollUntil(
      async () => (await this.rows("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))[0]!.n >= count,
      { label: `${count} lock waiter(s)`, timeoutMs: 4_000 },
    );
  }

  /**
   * Runs the send task with the claim paused, does `between` while it is (the owner's write does not wait for it), then
   * lets the claim commit: step 2 starts after the change.
   */
  async betweenClaimAndCall(c: Company, between: () => Promise<void>): Promise<void> {
    const release = await this.pause('sync_attempts', `INSERT WHEN (NEW.company_id = '${c.id}')`);
    const run = this.a.send();
    run.catch(() => undefined);
    await this.waiting(1);
    const done = between();
    done.catch(() => undefined);
    const queued = this.waiting(2);
    queued.catch(() => undefined);
    await Promise.race([done, queued]);
    await release();
    await done;
    await run;
  }

  /** The same place, for a command that takes the provider lock alone: it queues behind the claim and goes before step 2. */
  async commandBetweenClaimAndCall(c: Company, command: () => PromiseLike<{ status: number }>): Promise<void> {
    const release = await this.pause('sync_attempts', `INSERT WHEN (NEW.company_id = '${c.id}')`);
    const run = this.a.send();
    run.catch(() => undefined);
    await this.waiting(1);
    const done = Promise.resolve(command());
    done.catch(() => undefined);
    await this.waiting(2);
    await release();
    expect((await done).status).toBeLessThan(300);
    await run;
  }

  /** Worker A's call is held; the lease passes and worker B records it as unknown. Returns what lets A's answer come. */
  async unknownWithAnswerPending(c: Company, script: Script, record = c.record): Promise<() => Promise<void>> {
    const out = this.held(script);
    this.books.plan(`ledger:${record}`, out.script);
    const run = this.a.send();
    run.catch(() => undefined);
    await out.latch.reached;
    await this.expire(c, record);
    await this.b.send();
    return async () => {
      out.latch.release();
      await run;
    };
  }
}
