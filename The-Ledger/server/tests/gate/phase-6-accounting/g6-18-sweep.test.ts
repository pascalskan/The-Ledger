/** G6-18 to G6-23 (PHASE-6 9.2): the sweep (4.4), the provider and settings changes (4.3, 5), tasks stepped by hand. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries } from '../../support/phase3/part-1.ts';
import { sent, tokenFor } from '../../support/phase4/intake.ts';
import { sentExpense, type Bench } from '../../support/phase4/review.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { insert } from '../../support/phase4a/seeds.ts';
import { approved, type Gate5 } from '../../support/phase5/app.ts';
import { seedBooks } from '../../support/phase5/books.ts';
import { correctedByRoute, type Values } from '../../support/phase5/corrections.ts';
import { acct, company6, enable, footprint6, gate6, good, putSettings, sweeper, syncRow, syncRows } from '../../support/phase6/app.ts';
import { seedAttempt, seedRecord } from '../../support/phase6/seeds.ts';
import { setOthersAside } from '../../support/phase6/tasks.ts';
import { at, cost, day, expenseIds, manyCosts, voidCost } from '../../support/phase6/expenses.ts';

let h: Harness;
let g: Gate5;
let sweep: () => Promise<void>;
let other: () => Promise<void>;
const stops: Array<() => Promise<void>> = [];
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate6(h);
  const [first, second] = [await sweeper(), await sweeper()];
  [sweep, other] = [first.sweep, second.sweep];
  stops.push(first.stop, second.stop);
});
afterAll(async () => {
  for (const stop of stops) await stop();
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

async function books() {
  const b = await seedBooks(h);
  return { b, ceo: await tokenFor(h, b.w.ceo), ceo2: await tokenFor(h, b.w.ceo2) };
}
const ids = async (companyId: string) => (await syncRows(h, companyId)).map((r) => r.record_id).sort();
const queued = async (companyId: string) => ({
  queued: (await auditEntries(h, companyId, { type: 'accounting_sync_queued' })).length,
  changed: (await auditEntries(h, companyId, { type: 'accounting_sync_queue_changed' })).length,
});
const statusOf = async (companyId: string, recordId: string) => {
  const r = await syncRow(h, companyId, recordId);
  return r === undefined ? null : [r.status, r.failure_code];
};

describe('G6-18 which records get a row', () => {
  it('G6-18: expenses from `sendFrom` only, never time, stock, equipment, a charge or one voided before; dropped, then back', async () => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    const old = await cost(h, b, at(-10));
    const recent = await cost(h, b, at(-2));
    const voided = await cost(h, b);
    await voidCost(h, b, voided);
    await enable(g, ceo, day(-5));
    await sweep();
    const [now1, now2] = [b.expense.recordId, b.direct.recordId];
    expect(await ids(company)).toEqual([now1, now2, recent].sort());
    for (const r of await syncRows(h, company)) expect([r.status, r.held_state, r.provider]).toEqual(['pending', 'nothing', 'simulated']);
    expect((await good(g, 'get', `/records/${old}`, ceo)).accountingStatus).toBe('not_queued');

    // later: the never-attempted row before it is dropped
    await putSettings(g, ceo, { sendFrom: day(0) });
    await sweep();
    expect(await statusOf(company, recent)).toEqual(['not_needed', 'before_send_from']);
    expect(await statusOf(company, now1)).toEqual(['pending', null]);
    expect(await ids(company)).toEqual([now1, now2, recent].sort());

    // earlier: back, and the older one gets its row
    await putSettings(g, ceo, { sendFrom: day(-20) });
    await sweep();
    expect(await ids(company)).toEqual([now1, now2, recent, old].sort());
    for (const id of [now1, now2, recent, old]) expect(await statusOf(company, id)).toEqual(['pending', null]);
    expect(await syncRow(h, company, voided)).toBeUndefined();
  });
});

describe('G6-19 no provider, then one', () => {
  it('G6-19: nothing without a provider; then old records, one whose event is gone and one made while suspended are queued', async () => {
    const { w, t } = await company6(h);
    // approved through the route, and its events thrown away: nothing ever delivers them
    const byRoute = await sentExpense(g as unknown as Bench, t.w1, w.j1);
    await approved(g, t.c1, 'expenses', byRoute);
    await h.ownerQuery(`DELETE FROM intelligence.event_outbox WHERE company_id = $1 AND status <> 'delivered'`, [w.companyId]);
    const b = await seedBooks(h);
    const old = await cost(h, b, at(-40));
    await h.ownerQuery(`UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`, [b.w.companyId]);
    const whileSuspended = await cost(h, b);
    await sweep();
    await h.ownerQuery(`UPDATE tenant.companies SET status = 'active', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`, [b.w.companyId]);
    await sweep();
    for (const company of [w.companyId, b.w.companyId]) {
      expect(await syncRows(h, company)).toEqual([]);
      expect(await queued(company)).toEqual({ queued: 0, changed: 0 });
    }

    const ceoAgain = await tokenFor(h, b.w.ceo);
    await enable(g, t.c1, day(-60));
    await enable(g, ceoAgain, day(-60));
    expect((await good(g, 'get', '/settings', ceoAgain)).defaultProvider).toBe('simulated');
    await sweep();
    expect(await ids(w.companyId)).toEqual(await expenseIds(h, w.companyId));
    expect((await ids(w.companyId)).length).toBe(1);
    expect(await ids(b.w.companyId)).toEqual(await expenseIds(h, b.w.companyId));
    expect(await ids(b.w.companyId)).toEqual(expect.arrayContaining([old, whileSuspended, b.expense.recordId, b.direct.recordId]));
    for (const r of await syncRows(h, b.w.companyId)) expect([r.status, r.provider]).toEqual(['pending', 'simulated']);
  });
});

const state = async (companyId: string) =>
  (await h.ownerQuery<{ mark: Date; cursor: string | null; at: Date | null }>(
    `SELECT records_recent_watermark AS mark, records_recent_cursor_id AS cursor, records_recent_cursor_at AS at FROM accounting.sweep_state WHERE company_id = $1`,
    [companyId],
  )).rows[0];

describe('G6-20 late rows and a long window', () => {
  it('G6-20: a record approved more than 15 minutes behind the watermark is found by the full pass', async () => {
    const { b, ceo } = await books();
    await enable(g, ceo, day(-30));
    await sweep();
    await sweep();
    const late = await cost(h, b, at(-2));
    expect((await state(b.w.companyId))!.mark.getTime() - Date.parse(at(-2))).toBeGreaterThan(15 * 60_000);
    // the full pass goes round: the next run or the one after it reaches the row
    await sweep();
    await sweep();
    expect(await statusOf(b.w.companyId, late)).toEqual(['pending', null]);
  });

  it('G6-20: with more than 500 recent rows and the time spent, the recent pass goes on from its cursor, ends, and the watermark moves', async () => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-30));
    await sweep();
    const before = (await state(company))!;
    await manyCosts(h, b, 1_200, at(0));
    const total = (await expenseIds(h, company)).length;
    // each new row takes 25 ms, so a run's 10 s cannot hold them
    await h.ownerQuery(`CREATE FUNCTION accounting.gate_slow() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
      BEGIN PERFORM pg_catalog.pg_sleep(0.025); RETURN NEW; END $$`);
    await h.ownerQuery(`CREATE TRIGGER aaa_gate_slow BEFORE INSERT ON accounting.sync_records FOR EACH ROW
      WHEN (NEW.company_id = '${company}') EXECUTE FUNCTION accounting.gate_slow()`);
    try {
      await sweep();
      const first = (await state(company))!;
      expect((await syncRows(h, company)).length).toBeLessThan(total);
      expect([first.mark, first.cursor !== null]).toEqual([before.mark, true]);
      let last = first;
      for (let run = 0; run < 8 && last.mark.getTime() === before.mark.getTime(); run += 1) {
        await sweep();
        const next = (await state(company))!;
        // while the pass goes on its cursor only goes forward
        if (next.mark.getTime() === before.mark.getTime()) expect(next.at!.getTime()).toBeGreaterThanOrEqual(last.at!.getTime());
        if (next.mark.getTime() === before.mark.getTime()) expect(next.cursor).not.toBe(last.cursor);
        last = next;
      }
      expect(last.mark.getTime()).toBeGreaterThan(before.mark.getTime());
      expect([last.cursor, (await syncRows(h, company)).length]).toEqual([null, total]);
    } finally {
      await h.ownerQuery('DROP TRIGGER aaa_gate_slow ON accounting.sync_records');
      await h.ownerQuery('DROP FUNCTION accounting.gate_slow()');
    }
  }, 180_000);
});

describe('G6-20 the recent pass goes on from its cursor', () => {
  it('G6-20: with a saved cursor the next run starts after it, not at the watermark', async () => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-30));
    await sweep();
    const known = await ids(company);
    await manyCosts(h, b, 1_200, at(0));
    const added = (await h.ownerQuery<{ record_id: string; approved_at: Date }>(
      `SELECT r.record_id, r.approved_at FROM financial.records r JOIN financial.expense_entries e USING (company_id, record_id)
        WHERE r.company_id = $1 AND NOT r.record_id = ANY($2::uuid[]) ORDER BY r.approved_at, r.record_id`,
      [company, known],
    )).rows;
    expect(added).toHaveLength(1_200);
    // as a run that spent its time at the 600th leaves them, both passes: more than 500 remain, so the full pass cannot come round
    await h.ownerQuery(
      `UPDATE accounting.sweep_state s SET records_recent_cursor_at = r.approved_at, records_recent_cursor_id = r.record_id,
              records_full_cursor_at = r.approved_at, records_full_cursor_id = r.record_id
         FROM financial.records r WHERE s.company_id = $1 AND r.company_id = $1 AND r.record_id = $2`,
      [company, added[599]!.record_id],
    );
    await sweep();
    const made = new Set(await ids(company));
    expect(added.slice(0, 600).filter((r) => made.has(r.record_id))).toEqual([]);
    expect(added.slice(600).filter((r) => made.has(r.record_id)).length).toBeGreaterThan(0);
  }, 120_000);
});

describe('G6-21 twice is once', () => {
  it('G6-21: a second sweep changes no row and writes no entry', async () => {
    const { b, ceo } = await books();
    await enable(g, ceo, day(-1));
    await sweep();
    const rows = await syncRows(h, b.w.companyId);
    expect(rows.length).toBe((await expenseIds(h, b.w.companyId)).length);
    const entries = await queued(b.w.companyId);
    expect(entries).toEqual({ queued: rows.length, changed: 0 });
    await sweep();
    await sweep();
    expect(await syncRows(h, b.w.companyId)).toEqual(rows);
    expect(await queued(b.w.companyId)).toEqual(entries);
  });

  it('G6-21: two sweeps against one held row: one change, one entry', async () => {
    const { b, ceo, ceo2 } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-1));
    await sweep();
    const row = (await syncRow(h, company, b.direct.recordId))!;
    // recorded by hand, so that the correction moves it to waiting again: a change of status is audited (8)
    await h.ownerQuery(
      `UPDATE accounting.sync_records SET status = 'synced', held_state = 'present', held_amount = current_amount, held_entry_date = current_entry_date,
         held_category = current_category, held_sequence = current_sequence, confirmed_how = 'by_hand', confirmed_by = $2, confirmed_at = now()
       WHERE sync_id = $1`, [row.sync_id, b.w.ceo.userId],
    );
    await correctedByRoute(g, ceo2, ceo2, b.direct.recordId, { amount: '77.00' });
    const before = await queued(company);
    const held = await holdRowLock(h, 'SELECT 1 FROM accounting.sync_records WHERE sync_id = $1 FOR UPDATE', [row.sync_id]);
    const both = [sweep(), other()];
    try {
      await waitForLockWaiters(h, 2, { timeoutMs: 20_000 });
    } finally {
      await held.release();
    }
    await Promise.all(both);
    expect((await syncRow(h, company, b.direct.recordId))!.current_amount).toBe('77.00');
    expect(await queued(company)).toEqual({ queued: before.queued, changed: before.changed + 1 });
    expect((await syncRow(h, company, b.direct.recordId))!.status).toBe('pending');
    expect(await auditEntries(h, company, { type: 'accounting_sync_correction_required' })).toHaveLength(1);
    expect((await syncRows(h, company)).length).toBe(before.queued);
  });

  it('G6-21: two sweeps that both find a new record, the first paused while it makes the row: one row, one entry', async () => {
    // no other company on the second's way: it must come while the first waits
    await setOthersAside(h);
    const { b, ceo } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-1));
    await sweep();
    const fresh = await cost(h, b);
    const before = await queued(company);
    const KEY = 6_021_001;
    await h.ownerQuery(`CREATE FUNCTION accounting.gate_pause() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
      BEGIN PERFORM pg_catalog.pg_advisory_xact_lock_shared(${KEY}); RETURN NEW; END $$`);
    // after the row is made, so that the first holds its unique key while the second tries
    await h.ownerQuery(`CREATE TRIGGER aaa_gate_pause AFTER INSERT ON accounting.sync_records FOR EACH ROW
      WHEN (NEW.record_id = '${fresh}') EXECUTE FUNCTION accounting.gate_pause()`);
    try {
      const held = await holdRowLock(h, `SELECT pg_advisory_xact_lock(${KEY})`);
      // The second starts once the first is paused: started together, one may find the state saved by the other after it
      // read it, and rightly ends its run before the record. A unit waits 5 s at most (4.1).
      const both = [sweep()];
      try {
        await waitForLockWaiters(h, 1, { timeoutMs: 4_000 });
        both.push(other());
        await waitForLockWaiters(h, 2, { timeoutMs: 4_000 });
      } finally {
        await held.release();
      }
      await Promise.all(both);
    } finally {
      await h.ownerQuery('DROP TRIGGER aaa_gate_pause ON accounting.sync_records');
      await h.ownerQuery('DROP FUNCTION accounting.gate_pause()');
    }
    expect((await syncRows(h, company)).filter((r) => r.record_id === fresh)).toHaveLength(1);
    expect(await queued(company)).toEqual({ queued: before.queued + 1, changed: before.changed });
  });
});

describe('G6-22 the view says what the records route says', () => {
  it('G6-22: equal after each correction of a chain, in the view and in the row the sweep keeps', async () => {
    const { b, ceo, ceo2 } = await books();
    const company = b.w.companyId;
    const id = b.direct.recordId;
    await enable(g, ceo, day(-1));
    const chain: Array<Values | null> = [
      null, { amount: '21.37' }, { category: 'other' }, { dateIncurred: '2026-01-02' }, 'void', { amount: '8.05' },
    ];
    for (const [step, values] of chain.entries()) {
      if (values !== null) await correctedByRoute(g, ceo2, ceo2, id, values);
      const shown = sent(await call(g.gate, 'get', `/financial/records/${id}`, ceo), 200);
      const want = {
        amount: shown.currentAmount, currency: shown.currency, entryDate: shown.current.dateIncurred,
        category: shown.current.category, voided: shown.status === 'voided', sequence: shown.sequence,
      };
      const view = await h.ownerTransaction(async (c) => {
        await c.query(`SELECT set_config('app.company_id', $1, true)`, [company]);
        return (await c.query(
          `SELECT amount::text AS amount, currency, entry_date::text AS "entryDate", category, voided, sequence
             FROM financial.accounting_expenses WHERE record_id = $1`, [id],
        )).rows[0];
      });
      expect([step, view]).toEqual([step, want]);
      await sweep();
      expect([step, (await good(g, 'get', `/records/${id}`, ceo)).current]).toEqual([step, want]);
    }
  });
});

describe('G6-23 settings and the default (without the attempted rows)', () => {
  it('G6-23: a stale `version` is `409 RECORD_CHANGED` and changes nothing', async () => {
    const { w, t } = await company6(h);
    const body = { version: 0, syncMode: 'manual', retryEnabled: true, retryMinutes: 60, sendFrom: null };
    const saved = await good(g, 'put', '/settings', t.c1, { ...body, retryMinutes: 30 });
    const res = await acct(g, 'put', '/settings', t.c2, { ...body, syncMode: 'automatic' });
    expect([res.status, res.body.error?.code]).toEqual([409, 'RECORD_CHANGED']);
    expect(await good(g, 'get', '/settings', t.c1)).toEqual(saved);
    expect((await h.ownerQuery(`SELECT 1 FROM accounting.settings WHERE company_id = $1 AND sync_mode = 'automatic'`, [w.companyId])).rowCount).toBe(0);
  });

  it('G6-23: with no default the rows that exist are refreshed, shown blocked, and no new one is made', async () => {
    const { b, ceo, ceo2 } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-1));
    await sweep();
    await good(g, 'post', '/providers/simulated/disable', ceo);
    expect((await good(g, 'get', '/settings', ceo)).defaultProvider).toBeNull();
    await correctedByRoute(g, ceo2, ceo2, b.direct.recordId, { amount: '64.00' });
    const fresh = await cost(h, b);
    await sweep();
    expect(await syncRow(h, company, fresh)).toBeUndefined();
    expect(await syncRow(h, company, b.direct.recordId)).toMatchObject({ current_amount: '64.00', provider: 'simulated', status: 'pending' });
    expect(await good(g, 'get', `/records/${b.direct.recordId}`, ceo)).toMatchObject({ blocked: 'provider_off', provider: 'simulated' });
  });

  it('G6-23 route: a new default takes the rows holding nothing, their request cleared, and no row that holds something', async () => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    const extra = await cost(h, b);
    await enable(g, ceo, day(-1));
    // the rows as a sweep would leave them, and no other provider is available: a second enabled one; all by the owner
    await seedRecord(h, b, 'direct');
    await seedRecord(h, b, 'expense');
    await seedRecord(h, b, 'direct', { record_id: extra, reference: `ledger:${extra}` });
    await insert(h, 'accounting.providers', { company_id: company, provider: 'xero', enabled: true, changed_by: b.w.ceo.userId, changed_at: at(0) });
    const notEnabled = await acct(g, 'post', '/providers/zoho/default', ceo, {});
    expect([notEnabled.status, notEnabled.body.error?.code]).toEqual([409, 'PROVIDER_NOT_ENABLED']);
    const request = randomUUID();
    await insert(h, 'accounting.send_requests', {
      company_id: company, request_id: request, provider: 'simulated', requested_by: b.w.ceo.userId, scope: 'records', record_count: 1, record_ids: [b.direct.recordId],
    });
    const set = (recordId: string, sql: string, values: unknown[] = []) =>
      h.ownerQuery(`UPDATE accounting.sync_records SET ${sql} WHERE company_id = $1 AND record_id = $2`, [company, recordId, ...values]);
    const [waiting, held, dropped] = [b.direct.recordId, b.expense.recordId, extra];
    await set(waiting, 'send_request_id = $3', [request]);
    await set(held, `status = 'synced', held_state = 'present', held_amount = current_amount, held_entry_date = current_entry_date,
      held_category = current_category, held_sequence = current_sequence, confirmed_how = 'by_hand', confirmed_by = $3, confirmed_at = now()`, [b.w.ceo.userId]);
    await set(dropped, `status = 'not_needed', failure_code = 'before_send_from'`);
    const before = (await syncRow(h, company, held))!;
    // one that is on the new default already, named in a request of it (1.0.5)
    const there = await cost(h, b);
    await seedRecord(h, b, 'direct', { record_id: there, reference: `ledger:${there}`, provider: 'xero' });
    const theirs = randomUUID();
    await insert(h, 'accounting.send_requests', {
      company_id: company, request_id: theirs, provider: 'xero', requested_by: b.w.ceo.userId, scope: 'records', record_count: 1, record_ids: [there],
    });
    await set(there, 'send_request_id = $3', [theirs]);
    const already = (await syncRow(h, company, there))!;
    // one that holds an entry and waits to be sent again: waiting rows move, but not this one
    const corrected = await cost(h, b);
    await seedRecord(h, b, 'direct', { record_id: corrected, reference: `ledger:${corrected}` });
    await set(corrected, `held_state = 'present', held_amount = current_amount + 1, held_entry_date = current_entry_date,
      held_category = current_category, held_sequence = current_sequence, confirmed_how = 'by_hand', confirmed_by = $3, confirmed_at = now()`, [b.w.ceo.userId]);
    const holding = (await syncRow(h, company, corrected))!;

    await good(g, 'post', '/providers/xero/default', ceo);
    expect((await good(g, 'get', '/settings', ceo)).defaultProvider).toBe('xero');
    expect(await syncRow(h, company, waiting)).toMatchObject({ provider: 'xero', status: 'pending', send_request_id: null });
    expect((await syncRow(h, company, dropped))).toMatchObject({ provider: 'xero', status: 'not_needed' });
    expect(await syncRow(h, company, held)).toEqual(before);
    expect(await syncRow(h, company, there)).toEqual(already);
    expect(await syncRow(h, company, corrected)).toEqual(holding);
  });
});

describe('G6-23 what the lists and the summary say', () => {
  /** A swept company whose rows the owner then puts into the states of 4.3 that need no send. */
  async function inEveryState() {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    const added: string[] = [];
    for (let i = 0; i < 6; i += 1) added.push(await cost(h, b));
    await enable(g, ceo, day(-1));
    await sweep();
    const [retry, hand, stale, dropped, excluded, attention] = added as [string, string, string, string, string, string];
    const set = (recordId: string, sql: string, values: unknown[] = []) =>
      h.ownerQuery(`UPDATE accounting.sync_records SET ${sql} WHERE company_id = $1 AND record_id = $2`, [company, recordId, ...values]);
    const byHand = (amount: string) => `status = 'synced', held_state = 'present', held_amount = ${amount}, held_entry_date = current_entry_date,
      held_category = current_category, held_sequence = current_sequence, confirmed_how = 'by_hand', confirmed_by = $3, confirmed_at = now()`;
    await set(retry, `status = 'failed', failure_code = 'gate', attempt_count = 1`);
    await set(hand, byHand('current_amount'), [b.w.ceo.userId]);
    await set(stale, byHand('current_amount + 1'), [b.w.ceo.userId]);
    await set(dropped, `status = 'not_needed', failure_code = 'before_send_from'`);
    await set(excluded, `excluded_at = now(), excluded_by = $3, exclude_reason = 'Gate exclusion reason'`, [b.w.ceo.userId]);
    await set(attention, `status = 'needs_attention', failure_code = 'max_retries', attempt_count = 5`);
    const waiting = b.direct.recordId;
    return { b, ceo, company, waiting, retry, hand, stale, dropped, excluded, attention };
  }
  const shown = async (ceo: string, recordId: string) => good(g, 'get', `/records/${recordId}`, ceo);

  it('G6-23: each record answers its status, and the summary counts them', async () => {
    const x = await inEveryState();
    const want: Array<[string, string, boolean]> = [
      [x.waiting, 'waiting', false], [x.b.expense.recordId, 'waiting', false], [x.retry, 'retry_required', false],
      [x.hand, 'recorded_by_hand', false], [x.stale, 'recorded_by_hand', true], [x.dropped, 'not_needed', false],
      [x.excluded, 'do_not_send', false], [x.attention, 'needs_attention', false],
    ];
    for (const [id, status, correction] of want) {
      const r = await shown(x.ceo, id);
      expect([id, r.accountingStatus, r.correctionRequired, r.blocked]).toEqual([id, status, correction, null]);
    }
    const summary = await good(g, 'get', '/summary', x.ceo);
    expect(summary.counts).toEqual({
      waiting: 2, sending: 0, sent: 0, recorded_by_hand: 2, retry_required: 1, needs_attention: 1, not_needed: 1, do_not_send: 1,
    });
    expect(summary.correctionRequired).toBe(1);
    expect([typeof summary.correctionRequired, typeof summary.simulated, summary.simulated > 0]).toEqual(['number', 'number', true]);
  });

  it('G6-23: with the provider off, the waiting and retried rows are `blocked: provider_off`, and one never sent for is not', async () => {
    const x = await inEveryState();
    await good(g, 'post', '/providers/simulated/disable', x.ceo);
    for (const id of [x.waiting, x.retry]) expect([id, (await shown(x.ceo, id)).blocked]).toEqual([id, 'provider_off']);
    expect((await shown(x.ceo, x.dropped)).blocked).toBeNull();
  });

  it('G6-23: with the provider off, a waiting correction of a held row is `blocked: provider_off`, a sent row is not (4.5 g)', async () => {
    const x = await inEveryState();
    // the same held entry twice: once waiting to be corrected, once sent with nothing differing
    await h.ownerQuery(`UPDATE accounting.sync_records SET status = 'pending' WHERE company_id = $1 AND record_id = $2`, [x.company, x.stale]);
    await good(g, 'post', '/providers/simulated/disable', x.ceo);
    expect(await shown(x.ceo, x.stale)).toMatchObject({
      provider: 'simulated', accountingStatus: 'waiting', correctionRequired: true, blocked: 'provider_off',
    });
    expect(await shown(x.ceo, x.hand)).toMatchObject({ provider: 'simulated', accountingStatus: 'recorded_by_hand', blocked: null });
  });
});

describe('G6-18 and G6-19 on the settings and provider routes', () => {
  it('G6-19 route: the first provider enabled is the default and sets `sendFrom` to today; a repeat changes nothing', async () => {
    const { w, t } = await company6(h);
    await enable(g, t.c1);
    expect(await good(g, 'get', '/settings', t.c1)).toMatchObject({ defaultProvider: 'simulated', sendFrom: day(0) });
    const before = await footprint6(h, w.companyId);
    await enable(g, t.c2);
    expect(await footprint6(h, w.companyId)).toEqual(before);
  });

  it('G6-19 route: another `sendFrom` than the one set is `400` and writes nothing, the provider on or off', async () => {
    const { w, t } = await company6(h);
    await enable(g, t.c1, day(-5));
    const refused = async (label: string) => {
      const before = await footprint6(h, w.companyId);
      for (const sendFrom of [day(-6), day(-4)]) {
        const res = await acct(g, 'post', '/providers/simulated/enable', t.c1, { sendFrom });
        expect([label, sendFrom, res.status]).toEqual([label, sendFrom, 400]);
      }
      expect(await footprint6(h, w.companyId)).toEqual(before);
    };
    await refused('on');
    await enable(g, t.c1, day(-5));
    await good(g, 'post', '/providers/simulated/disable', t.c1);
    await refused('off');
    await enable(g, t.c1, day(-5));
  });

  it.each(['enable', 'default'] as const)('G6-19: a default set by `%s` where there was none restarts the sweep from `sendFrom`', async (by) => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, day(-30));
    await insert(h, 'accounting.providers', { company_id: company, provider: 'xero', enabled: true, changed_by: b.w.ceo.userId, changed_at: at(0) });
    await sweep();
    await sweep();
    await good(g, 'post', '/providers/simulated/disable', ceo);
    const started = Date.parse(`${day(-30)}T00:00:00Z`);
    expect((await state(company))!.mark.getTime()).toBeGreaterThan(started + 86_400_000);
    if (by === 'enable') await enable(g, ceo);
    else await good(g, 'post', '/providers/xero/default', ceo);
    const restarted = (await state(company))!;
    expect([restarted.mark.getTime() <= started + 86_400_000, restarted.cursor]).toEqual([true, null]);
  });

  it('G6-18 route: `sendFrom` moved later drops the never-attempted rows before it, and only those, the count audited', async () => {
    const { b, ceo } = await books();
    const company = b.w.companyId;
    await enable(g, ceo, '2026-01-01');
    const extra = await cost(h, b);
    const attempted = await cost(h, b);
    // approved_on 2026-01-05 unless said otherwise
    await seedRecord(h, b, 'direct');
    await seedRecord(h, b, 'expense');
    await seedRecord(h, b, 'direct', { record_id: extra, reference: `ledger:${extra}`, approved_on: day(0) });
    const tried = await seedRecord(h, b, 'direct', { record_id: attempted, reference: `ledger:${attempted}` });
    await seedAttempt(h, tried, { outcome: 'not_made' });
    await putSettings(g, ceo, { sendFrom: day(-1) });
    for (const id of [b.direct.recordId, b.expense.recordId]) expect(await statusOf(company, id)).toEqual(['not_needed', 'before_send_from']);
    for (const id of [extra, attempted]) expect(await statusOf(company, id)).toEqual(['pending', null]);
    const written = await auditEntries(h, company, { type: 'accounting_settings_updated' });
    const last = written.at(-1)!;
    // 8 names no key for the count: the two rows are the only 2 once the version is left out
    expect(JSON.stringify([last.new_value, last.metadata], (key, value) => (/version/i.test(key) ? undefined : value))).toMatch(/:2[,}\]]/);
  });
});
