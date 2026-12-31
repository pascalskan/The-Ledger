/**
 * G6-03 and G6-04: the triggers of PHASE-6-accounting-integration.md 3.3, attacked as each database role. A role's grant
 * stops many attacks first (`byGrant`); each of those is run again as the owner, so that the trigger itself answers.
 * The roles that matter to a trigger are the real connections, never `SET ROLE`. Every attack is rolled back.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner, asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { asRuntime, byGrant, trial } from '../../support/phase4a/db.ts';
import { seedBooks, type Books } from '../../support/phase5/books.ts';
import {
  attemptRow, heldFrom, NOTHING, priorOf, seedAttempt, seedRecord, update, type Held, type SyncRow,
} from '../../support/phase6/seeds.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

type Who = 'ledger_app' | 'ledger_worker' | 'owner';
type Query = [string, unknown[]];
const as = (who: Who, [sql, values]: Query): Promise<Outcome> => (who === 'owner' ? asOwner(h, sql, values) : asRole(h, who, sql, values));

/** Refused by the named rule, not by a missing grant. A trigger answers 42501 (Phase 5 3.1), a check 23514. */
const byRule = (o: Outcome, rule: string | RegExp, label: string) => {
  expect([label, o.ok, ['42501', '23514'].includes(o.code ?? ''), /permission denied/.test(o.message ?? '')]).toEqual([label, false, true, false]);
  expect(o.constraint, label).toMatch(typeof rule === 'string' ? new RegExp(`^${rule}$`) : rule);
};
const allowed = (o: Outcome, label: string) => expect([label, o]).toEqual([label, { ok: true }]);

/** A company of its own for each use: its two expense entries give two rows. */
const books = async (): Promise<Books> => seedBooks(h);

const set = (r: SyncRow, changes: Record<string, unknown>): Query => update('sync_records', changes, { company_id: r.companyId, sync_id: r.syncId });
const setAttempt = (r: SyncRow, id: string, changes: Record<string, unknown>): Query =>
  update('sync_attempts', changes, { company_id: r.companyId, attempt_id: id });
const commit = async ([sql, values]: Query) => {
  const done = await h.ownerQuery(sql, values);
  expect(done.rowCount).toBe(1);
};

describe('G6-03 `sync_records_held_needs_evidence`', () => {
  let r: SyncRow;
  let second: SyncRow;
  let accepted: string;
  const bad: Record<string, string> = {};
  let others: string;

  beforeAll(async () => {
    const b = await books();
    r = await seedRecord(h, b, 'expense');
    second = await seedRecord(h, b, 'direct');
    accepted = await seedAttempt(h, r, { outcome: 'accepted', external_id: 'ext-1' });
    others = await seedAttempt(h, second, { outcome: 'accepted', external_id: 'ext-1' });
    let no = 2;
    for (const outcome of ['refused', 'not_reached', 'unknown', 'not_made', null]) {
      bad[String(outcome)] = await seedAttempt(h, r, { attempt_no: no++, outcome, external_id: 'ext-1' });
    }
  });

  it.each(['ledger_worker', 'ledger_app', 'owner'] as const)('G6-03 (control): %s records what an accepted attempt of the row says', async (who) => {
    allowed(await as(who, set(r, heldFrom(accepted))), who);
  });

  const EVIDENCE: Array<[string, () => Held]> = [
    ['no attempt', () => heldFrom(randomUUID())],
    ['no attempt named', () => heldFrom(accepted, 'ext-1', { held_attempt_id: null })],
    ['an accepted attempt of another row', () => heldFrom(others)],
    ['a refused attempt', () => heldFrom(bad.refused!)],
    ['an attempt not reached', () => heldFrom(bad.not_reached!)],
    ['an unknown attempt', () => heldFrom(bad.unknown!)],
    ['an attempt never made', () => heldFrom(bad.not_made!)],
    ['an attempt with no outcome', () => heldFrom(bad.null!)],
    ['another amount', () => heldFrom(accepted, 'ext-1', { held_amount: '40.01' })],
    ['another date', () => heldFrom(accepted, 'ext-1', { held_entry_date: '2026-01-06' })],
    ['another category', () => heldFrom(accepted, 'ext-1', { held_category: 'meals_subsistence' })],
    ['another sequence', () => heldFrom(accepted, 'ext-1', { held_sequence: 1 })],
    ['removed for a create', () => heldFrom(accepted, 'ext-1', { held_state: 'removed', held_amount: '0.00' })],
    ['another external id', () => heldFrom(accepted, 'ext-2')],
    ['a person as confirmer of the provider', () => heldFrom(accepted, 'ext-1', { confirmed_by: r.ceo })],
  ];

  it.each(['ledger_worker', 'ledger_app', 'owner'] as const)('G6-03: %s cannot record a send that the attempt does not prove', async (who) => {
    for (const [label, held] of EVIDENCE) byRule(await as(who, set(r, held())), /^sync_records_/, `${who}: ${label}`);
  });

  it('G6-03: the worker can write neither `by_hand` nor `nothing` nor a prior state', async () => {
    const held = heldFrom(accepted);
    await commit(set(r, held));
    for (const [label, change] of [
      ['by hand', { confirmed_how: 'by_hand', confirmed_by: r.ceo, held_amount: '99.00' }],
      ['nothing', NOTHING],
      ['only the external id', { external_id: 'ext-9' }],
      ['only the confirmation', { confirmed_at: '2027-01-01' }],
    ] as Array<[string, Held]>) {
      byRule(await as('ledger_worker', set(r, change)), 'sync_records_held_needs_evidence', `worker: ${label}`);
    }
    // a prior that a person confirmed: rule (a) cannot reach it, so only the person's role restores it
    const byHand: Held = { ...held, held_amount: '33.00', confirmed_how: 'by_hand', confirmed_by: r.ceo };
    await seedAttempt(h, r, { attempt_no: 10, operation: 'update', outcome: 'unknown', prior: priorOf(byHand) });
    byRule(await as('ledger_worker', set(r, byHand)), 'sync_records_held_needs_evidence', 'worker: the prior of its attempt');
    allowed(await as('ledger_app', set(r, byHand)), 'app: the prior of its attempt');
    // controls: the person's role may
    allowed(await as('ledger_app', set(r, { confirmed_how: 'by_hand', confirmed_by: r.ceo, held_amount: '99.00' })), 'app by hand');
    allowed(await as('ledger_app', set(r, NOTHING)), 'app nothing');
    await commit(set(r, NOTHING));
  });

  it('G6-03: an accepted send without an external id keeps the row’s, and no other', async () => {
    const noId = await seedAttempt(h, r, { attempt_no: 20, operation: 'update', outcome: 'accepted' });
    await commit(set(r, heldFrom(accepted)));
    allowed(await as('ledger_worker', set(r, heldFrom(noId))), 'keeps ext-1');
    byRule(await as('ledger_worker', set(r, heldFrom(noId, 'ext-2'))), 'sync_records_held_needs_evidence', 'takes another id');
    byRule(await as('ledger_worker', set(r, heldFrom(noId, null))), 'sync_records_held_needs_evidence', 'drops the id');
    await commit(set(r, NOTHING));
  });

  it('G6-03: a late `accepted` is evidence, and a `void` holds 0.00 as removed', async () => {
    const late = await seedAttempt(h, r, { attempt_no: 21, outcome: 'unknown', late_outcome: 'accepted', late_external_id: 'ext-1' });
    allowed(await as('ledger_worker', set(r, heldFrom(late))), 'late accepted');
    const lateNo = await seedAttempt(h, r, { attempt_no: 22, outcome: 'unknown', late_outcome: 'refused', late_external_id: 'ext-1' });
    byRule(await as('ledger_worker', set(r, heldFrom(lateNo))), 'sync_records_held_needs_evidence', 'late refused');
    const voided = await seedAttempt(h, r, { attempt_no: 23, operation: 'void', outcome: 'accepted', external_id: 'ext-1' });
    allowed(await as('ledger_worker', set(r, heldFrom(voided, 'ext-1', { held_state: 'removed', held_amount: '0.00' }))), 'removed');
    byRule(await as('ledger_worker', set(r, heldFrom(voided))), 'sync_records_held_needs_evidence', 'present after a void');
  });

  it('G6-03: the app restores a prior state exactly, and nothing near it', async () => {
    const before = heldFrom(accepted);
    const later = await seedAttempt(h, r, { attempt_no: 30, operation: 'update', amount: '55.00', outcome: 'accepted', external_id: 'ext-1', prior: priorOf(before) });
    await commit(set(r, heldFrom(later, 'ext-1', { held_amount: '55.00' })));
    allowed(await as('ledger_app', set(r, before)), 'exactly the prior');
    for (const [label, change] of [
      ['amount', { held_amount: '41.00' }], ['date', { held_entry_date: '2026-02-01' }], ['category', { held_category: 'other' }],
      ['sequence', { held_sequence: 3 }], ['external id', { external_id: 'ext-7' }], ['attempt', { held_attempt_id: bad.refused }],
    ] as Array<[string, Held]>) {
      byRule(await as('ledger_app', set(r, { ...before, ...change })), 'sync_records_held_needs_evidence', `prior with another ${label}`);
    }
    // another row's attempt has this state as its prior: it is not this row's
    const elsewhere = { ...before, held_amount: '12.34' };
    await seedAttempt(h, second, { attempt_no: 2, prior: priorOf(elsewhere) });
    byRule(await as('ledger_app', set(r, elsewhere)), 'sync_records_held_needs_evidence', 'the prior of another row');
    await commit(set(r, NOTHING));
  });

  it('G6-03: no row is born holding what nothing proves', async () => {
    const b = await books();
    const born = async (who: Who, held: Held, status: string) => {
      const row = { company_id: b.w.companyId, sync_id: randomUUID(), record_id: b.expense.recordId, job_id: b.w.j1, approved_on: '2026-01-05',
        reference: `ledger:${b.expense.recordId}`, provider: 'simulated', status, current_sequence: 0, current_amount: '40.00', currency: 'EUR',
        current_voided: false, current_entry_date: '2026-01-05', current_category: 'travel', queued_at: '2026-01-05', attempt_count: 0,
        needs_check: false, created_at: '2026-01-05', updated_at: '2026-01-05', ...held };
      const names = Object.keys(row);
      return as(who, [`INSERT INTO accounting.sync_records (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row)]);
    };
    for (const who of ['ledger_worker', 'owner'] as const) {
      allowed(await born(who, NOTHING, 'pending'), `${who}: a row that holds nothing`);
      byRule(await born(who, heldFrom(randomUUID()), 'synced'), /^sync_records_/, `${who}: an inserted send with no evidence`);
    }
  });

  it('G6-03: the runtime role reaches none of it', async () => {
    const [sql, values] = set(r, heldFrom(accepted));
    byGrant(await asRuntime(h, sql.replace(/\$\d+/g, 'NULL')), `runtime ${values.length}`);
  });

  it('G6-03 (control, the guard removed): with the trigger off a send that never happened is recorded', async () => {
    const fabricated = set(r, heldFrom(bad.refused!));
    byRule(await as('owner', fabricated), 'sync_records_held_needs_evidence', 'on');
    allowed(await trial(h, async (c) => {
      await c.query('ALTER TABLE accounting.sync_records DISABLE TRIGGER sync_records_held_needs_evidence');
      expect((await c.query(...fabricated)).rowCount).toBe(1);
    }), 'off');
  });
});

describe('G6-03 `sync_attempts_frozen`', () => {
  let r: SyncRow;
  let open: string;
  let unsure: string;
  let done: string;
  const PAYLOAD: Array<[string, unknown]> = [
    ['amount', '1.00'], ['currency', 'USD'], ['entry_date', '2026-02-02'], ['category', 'other'], ['job_id', randomUUID()], ['sequence', 9],
    ['correction_id', randomUUID()], ['prior', priorOf({ held_state: 'present' })],
  ];
  const IDENTITY: Array<[string, unknown]> = [
    ['attempt_no', 9], ['provider', 'xero'], ['reference', 'ledger:x'], ['operation', 'void'], ['send_key', randomUUID()], ['sync_id', randomUUID()],
    ['requested_by', randomUUID()], ['request_id', randomUUID()], ['simulated', false],
  ];

  beforeAll(async () => {
    r = await seedRecord(h, await books(), 'expense');
    open = await seedAttempt(h, r);
    unsure = await seedAttempt(h, r, { attempt_no: 3, outcome: 'unknown', finished_at: '2026-01-06' });
    done = await seedAttempt(h, r, {
      attempt_no: 2, outcome: 'unknown', finished_at: '2026-01-06', late_outcome: 'refused', late_at: '2026-01-07',
      settled_as: 'nothing', settled_by: r.ceo, settled_at: '2026-01-08',
    });
  });

  it('G6-03: the payload is never changed, by the owner either, and neither role holds a grant to', async () => {
    for (const [column, value] of PAYLOAD) {
      const change = setAttempt(r, open, { [column]: value });
      byRule(await as('owner', change), 'sync_attempts_frozen', `owner ${column}`);
      for (const who of ['ledger_app', 'ledger_worker'] as const) byGrant(await as(who, change), `${who} ${column}`);
    }
    for (const [column, value] of IDENTITY) {
      for (const who of ['ledger_app', 'ledger_worker'] as const) byGrant(await as(who, setAttempt(r, open, { [column]: value })), `${who} ${column}`);
    }
  });

  it('G6-03: the first outcome, late outcome and answer are written, the second refused', async () => {
    allowed(await as('ledger_worker', setAttempt(r, open, { called_at: '2026-01-06' })), 'called');
    allowed(await as('ledger_worker', setAttempt(r, open, { outcome: 'accepted', external_id: 'e', finished_at: '2026-01-06' })), 'outcome');
    allowed(await as('ledger_worker', setAttempt(r, unsure, { late_outcome: 'accepted', late_external_id: 'e', late_at: '2026-01-06' })), 'late');
    allowed(await as('ledger_app', setAttempt(r, unsure, { settled_as: 'attempt', settled_by: r.ceo, settled_at: '2026-01-06' })), 'settled');
    for (const who of ['ledger_worker', 'owner'] as const) {
      byRule(await as(who, setAttempt(r, done, { outcome: 'accepted' })), 'sync_attempts_frozen', `${who}: a second outcome`);
      byRule(await as(who, setAttempt(r, done, { outcome: null })), 'sync_attempts_frozen', `${who}: the outcome taken back`);
      byRule(await as(who, setAttempt(r, done, { late_outcome: 'accepted' })), 'sync_attempts_frozen', `${who}: a second late outcome`);
      byRule(await as(who, setAttempt(r, done, { late_outcome: null })), 'sync_attempts_frozen', `${who}: the late outcome taken back`);
    }
    for (const who of ['ledger_app', 'owner'] as const) {
      byRule(await as(who, setAttempt(r, done, { settled_as: 'attempt' })), 'sync_attempts_frozen', `${who}: a second answer`);
      byRule(await as(who, setAttempt(r, done, { settled_as: null })), 'sync_attempts_frozen', `${who}: the answer taken back`);
    }
    byGrant(await as('ledger_app', setAttempt(r, open, { outcome: 'accepted' })), 'the app writes no outcome');
    byGrant(await as('ledger_worker', setAttempt(r, open, { settled_as: 'attempt' })), 'the worker answers nothing');
  });

  it('G6-03 (control, the guard removed): with the trigger off the payload changes', async () => {
    const change = setAttempt(r, open, { amount: '1.00' });
    allowed(await trial(h, async (c) => {
      await c.query('ALTER TABLE accounting.sync_attempts DISABLE TRIGGER sync_attempts_frozen');
      expect((await c.query(...change)).rowCount).toBe(1);
    }), 'off');
  });
});

describe('G6-03 `sync_records_status_check`', () => {
  let r: SyncRow;
  let id: string;
  beforeAll(async () => {
    r = await seedRecord(h, await books(), 'expense');
    id = await seedAttempt(h, r);
  });

  it.each(['ledger_app', 'ledger_worker', 'owner'] as const)('G6-03: as %s, no `synced` with nothing held, `syncing` without attempt and lease, or flag elsewhere', async (who) => {
    const lease = '2027-01-01';
    // `leased_until` is the worker's alone: the app's attempts use the columns it holds.
    const cases: Array<[string, Record<string, unknown>]> = [
      ['synced holding nothing', { status: 'synced' }],
      ['syncing with neither', { status: 'syncing' }],
      ['syncing without a lease', { status: 'syncing', attempt_id: id }],
      ...(who === 'ledger_app' ? [] : [['syncing without an attempt', { status: 'syncing', leased_until: lease }] as [string, Record<string, unknown>]]),
      ...['pending', 'failed', 'not_needed'].map((status): [string, Record<string, unknown>] => [`flag on ${status}`, { status, needs_check: true }]),
    ];
    for (const [label, change] of cases) byRule(await as(who, set(r, change)), 'sync_records_status_check', `${who}: ${label}`);
    allowed(await as(who, set(r, { status: 'needs_attention', needs_check: true })), `${who}: flagged, needs attention`);
    if (who !== 'ledger_app') allowed(await as(who, set(r, { status: 'syncing', attempt_id: id, leased_until: lease, needs_check: true })), `${who}: syncing`);
  });
});

describe('G6-03 `sync_records_fixed`', () => {
  /** A row that holds an entry sent to `simulated`, with an attempt of it at `xero`. */
  async function held(over: Record<string, unknown> = {}) {
    const b = await books();
    const r = await seedRecord(h, b, 'expense');
    const id = await seedAttempt(h, r, { outcome: 'accepted', external_id: 'ext-1' });
    await seedAttempt(h, r, { attempt_no: 2, provider: 'xero', outcome: 'refused', simulated: false });
    await commit(set(r, heldFrom(id)));
    if (Object.keys(over).length > 0) await commit(set(r, over));
    return { r, b };
  }

  it('G6-03: record_id and reference never change', async () => {
    const { r, b } = await held();
    for (const [column, value] of [['record_id', b.direct.recordId], ['reference', `ledger:${b.direct.recordId}`]] as const) {
      const change = set(r, { [column]: value });
      byRule(await as('owner', change), 'sync_records_fixed', `owner ${column}`);
      for (const who of ['ledger_app', 'ledger_worker'] as const) byGrant(await as(who, change), `${who} ${column}`);
    }
  });

  it('G6-03: a row that holds an entry stays with its provider, except back to one of its own attempts', async () => {
    const { r } = await held();
    for (const who of ['ledger_app', 'ledger_worker', 'owner'] as const) byRule(await as(who, set(r, { provider: 'zoho' })), 'sync_records_fixed', `${who} to a stranger`);
    byRule(await as('ledger_worker', set(r, { provider: 'xero' })), 'sync_records_fixed', 'the worker restores nothing');
    allowed(await as('ledger_app', set(r, { provider: 'xero' })), 'the app restores an attempt’s provider');
  });

  it.each(['ledger_app', 'ledger_worker', 'owner'] as const)('G6-03: as %s, a row syncing, unsettled or flagged does not move', async (who) => {
    const b = await books();
    const r = await seedRecord(h, b, 'expense');
    const id = await seedAttempt(h, r, { outcome: 'unknown' });
    const inHand = await seedAttempt(h, r, { attempt_no: 2 });
    const states: Array<[string, (r: SyncRow, id: string) => Record<string, unknown>]> = [
      ['syncing', () => ({ status: 'syncing', attempt_id: inHand, leased_until: '2027-01-01' })],
      ['unsettled', (_r, id) => ({ status: 'needs_attention', attempt_id: id, failure_code: 'outcome_unknown' })],
      ['flagged', (_r, id) => ({ status: 'needs_attention', needs_check: true, check_attempt_id: id })],
    ];
    // control: holding nothing and settled, it moves
    allowed(await as(who, set(r, { provider: 'xero' })), `${who}: free`);
    for (const [label, state] of states) {
      await commit(set(r, state(r, id)));
      byRule(await as(who, set(r, { provider: 'zoho' })), 'sync_records_fixed', `${who}: ${label}`);
      await commit(set(r, { status: 'pending', attempt_id: null, leased_until: null, needs_check: false, check_attempt_id: null, failure_code: null }));
    }
  });
});

describe('G6-03 and G6-04 the simulated provider and the database name', () => {
  it('G6-04: only a database whose name ends in `_test`', async () => {
    const found = await h.ownerQuery<{ a: boolean; b: boolean; c: boolean; d: boolean; e: boolean }>(
      `SELECT accounting.is_test_database('ledger') AS a, accounting.is_test_database('ledger_test_x') AS b,
              accounting.is_test_database('ledger_test') AS c, accounting.is_test_database('ledgertest') AS d,
              accounting.is_test_database('ledger_TEST') AS e`,
    );
    expect(found.rows[0]).toEqual({ a: false, b: false, c: true, d: false, e: false });
  });

  it('G6-03: on a database that is no test database neither a provider nor an attempt is the simulated one', async () => {
    const b = await books();
    const r = await seedRecord(h, b, 'expense');
    const provider: Query = [`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'simulated', true, $2, now())`, [r.companyId, r.ceo]];
    const row = attemptRow(r);
    const names = Object.keys(row);
    const attempt: Query = [`INSERT INTO accounting.sync_attempts (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row)];
    // control: this database ends in _test
    allowed(await as('ledger_app', provider), 'app, test database');
    allowed(await as('ledger_worker', attempt), 'worker, test database');
    // As on a real company's database: the name test answers no. Rolled back.
    const elsewhere = (statement: Query, triggerOff?: string): Promise<Outcome> => h.ownerTransaction(async (c: pg.PoolClient) => {
      const args = (await c.query<{ args: string }>(`SELECT pg_get_function_arguments('accounting.is_test_database'::regproc) AS args`)).rows[0]!.args;
      await c.query(`CREATE OR REPLACE FUNCTION accounting.is_test_database(${args}) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT false'`);
      if (triggerOff) await c.query(`ALTER TABLE accounting.${triggerOff} DISABLE TRIGGER USER`);
      try {
        await c.query(...statement);
        return { ok: true };
      } catch (error) {
        const e = error as { code?: string; constraint?: string; message?: string };
        return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
      }
    });
    byRule(await elsewhere(provider), 'providers_simulated_test_only', 'provider');
    byRule(await elsewhere(attempt), /simulated_test_only$/, 'attempt');
    allowed(await elsewhere(provider, 'providers'), 'control, the guard removed');
  });
});
