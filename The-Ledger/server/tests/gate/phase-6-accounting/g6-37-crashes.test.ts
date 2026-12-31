/** G6-37, G6-38 and G6-63 (PHASE-6 9.2): where the process stops, late answers, a failed audit write; and a person's `nothing` against an old accepted send. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entryOf, Stage } from '../../support/phase6/send.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { ACCEPT, ARRIVED_UNKNOWN, LOST, NOT_REACHED, REFUSE, type Script } from '../../support/phase6/provider.ts';
import { footprint6 } from '../../support/phase6/app.ts';
import { at } from '../../support/phase6/expenses.ts';
import { heldFrom, update } from '../../support/phase6/seeds.ts';
import type { Company } from '../../support/phase6/send.ts';

let h: Harness;
let s: Stage;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await Stage.open(h);
}, 90_000);
afterEach(async () => {
  await s?.tidy();
});
afterAll(async () => {
  await s?.close();
  await h?.close();
});

const unsettled = { status: 'needs_attention', failure_code: 'outcome_unknown' };
/** Nothing more goes, whatever is asked and however often the task runs; a retry is refused. */
async function frozen(c: Company) {
  const calls = s.books.callsOf(c.reference).length;
  await s.sendAll(c);
  for (const worker of [s.a, s.b]) {
    await worker.sweep();
    await worker.send();
  }
  expect(s.books.callsOf(c.reference)).toHaveLength(calls);
  await s.refusedWith(s.post(`/records/${c.record}/retry`, c.t.c1), 409, 'SETTLE_FIRST');
}
const outcomes = async (c: Company) => (await s.attempts(c)).map((a) => a.outcome);

describe('G6-37 (d, e) the process stops', () => {
  it('G6-37 (d): after the provider accepted a `create`, before it was recorded: unknown, and never sent again', async () => {
    const c = await s.company();
    const restore = await s.crashAt('outcome', c);
    await s.ask(c);
    await s.a.crashing();
    await restore();
    await s.restart();
    expect(await s.row(c)).toMatchObject({ status: 'syncing', held_state: 'nothing' });
    await s.expire(c);
    await s.b.send();
    expect(await s.row(c)).toMatchObject(unsettled);
    expect(await outcomes(c)).toEqual(['unknown']);
    await frozen(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect(await s.audit(c, 'accounting_sync_outcome_unknown')).toHaveLength(1);
    expect(await s.events(c, 'AccountingSyncFailed')).toHaveLength(1);
  });

  it('G6-37 (d): the same for a `void`', async () => {
    const c = await s.company();
    await s.sendAll(c);
    await s.correct(c, 'void');
    await s.a.sweep();
    const restore = await s.crashAt('outcome', c);
    await s.ask(c);
    await s.a.crashing();
    await restore();
    await s.restart();
    await s.expire(c);
    await s.b.send();
    expect(await s.row(c)).toMatchObject({ ...unsettled, held_state: 'present' });
    await frozen(c);
    await s.booksHold(c, null, ['create', 'void']);
  });

  it('G6-37: stopped in the claim: nothing written, nothing called; the next run sends once', async () => {
    const c = await s.company();
    const restore = await s.crashAt('claim', c);
    await s.ask(c);
    await s.a.crashing();
    await restore();
    expect([await outcomes(c), (await s.row(c)).status]).toEqual([[], 'pending']);
    await s.b.send();
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-37 (e): stopped between claim and call: `not_made` once the lease passed, its move audited, sent once, no failure', async () => {
    const c = await s.company();
    const restore = await s.crashAt('called', c);
    await s.ask(c);
    await s.a.crashing();
    await restore();
    expect(s.books.callsOf(c.reference)).toEqual([]);
    expect((await s.row(c)).status).toBe('syncing');
    await s.b.send();
    expect(s.books.callsOf(c.reference)).toEqual([]); // the lease has not passed
    await s.expire(c);
    await s.b.send();
    await s.b.send();
    expect(await outcomes(c)).toEqual(['not_made', 'accepted']);
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect((await s.audit(c, 'accounting_sync_queue_changed')).length).toBeGreaterThan(0);
    expect(await s.audit(c, 'accounting_sync_failed')).toEqual([]);
    expect(await s.events(c, 'AccountingSyncFailed')).toEqual([]);
  });
});

/** The answer comes after the lease passed and the row was recorded unknown. */
async function late(script: Script) {
  const c = await s.company();
  await s.ask(c);
  const answer = await s.unknownWithAnswerPending(c, script);
  expect(await s.row(c)).toMatchObject(unsettled);
  return { c, answer, first: (await s.attempts(c))[0]!.attempt_id as string };
}
const flag = async (c: Company) => {
  const r = await s.row(c);
  return [r.status, r.needs_check, r.check_attempt_id];
};

describe('G6-38 a late answer', () => {
  it('G6-38: `accepted` to the unsettled send is its answer: recorded, no person needed', async () => {
    const { c, answer } = await late(ACCEPT);
    await answer();
    expect(await s.row(c)).toMatchObject({ status: 'synced', needs_check: false });
    expect((await s.attempts(c))[0]).toMatchObject({ outcome: 'unknown', late_outcome: 'accepted' });
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect(await s.events(c, 'AccountingSyncSucceeded')).toHaveLength(1);
  });

  it.each([['refused', REFUSE], ['not_reached', NOT_REACHED]] as const)('G6-38: `%s` to the unsettled send is its answer: a known failure', async (name, script) => {
    const { c, answer } = await late(script);
    await answer();
    expect(await s.row(c)).toMatchObject({ status: 'failed', needs_check: false, attempt_count: 1 });
    expect((await s.attempts(c))[0]!.late_outcome).toBe(name);
    await s.booksHold(c, null, ['create']);
  });

  it('G6-38: a late `unknown` changes nothing, and the person’s answer is still taken', async () => {
    const { c, answer, first } = await late(LOST);
    const before = await s.row(c);
    const entries = (await s.audit(c, 'accounting_sync_late_answer')).length;
    await answer();
    expect(await s.row(c)).toEqual(before);
    expect((await s.attempts(c))[0]!.late_outcome).toBeNull();
    expect(await s.audit(c, 'accounting_sync_late_answer')).toHaveLength(entries);
    await s.answered(c, { answer: 'attempt', attemptId: first });
  });

  it('G6-38: `accepted` against a person’s `nothing`: flagged, the flag survives a sweep, no second `create`', async () => {
    const { c, answer, first } = await late(ACCEPT);
    await s.answered(c, { answer: 'nothing' });
    await answer();
    expect(await flag(c)).toEqual(['needs_attention', true, first]);
    expect((await s.shown(c)).accountingStatus).toBe('needs_attention');
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await s.sendAll(c);
    await s.b.send();
    expect(await flag(c)).toEqual(['needs_attention', true, first]);
    await s.booksHold(c, entryOf(c.w), ['create']);
    await s.answered(c, { answer: 'attempt', attemptId: first });
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w, { amount: '20.00' }), ['create', 'update']);
  });

  it('G6-38: `accepted` agreeing with a person’s `attempt`: only kept, no flag', async () => {
    const { c, answer, first } = await late(ACCEPT);
    await s.answered(c, { answer: 'attempt', attemptId: first });
    await answer();
    expect(await s.row(c)).toMatchObject({ status: 'synced', needs_check: false });
    expect((await s.attempts(c))[0]!.late_outcome).toBe('accepted');
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-38: `refused` against a person’s `attempt`: flagged', async () => {
    const { c, answer, first } = await late(REFUSE);
    await s.answered(c, { answer: 'attempt', attemptId: first });
    await answer();
    expect(await flag(c)).toEqual(['needs_attention', true, first]);
  });

  it.each([['accepted', ACCEPT], ['refused', REFUSE], ['unknown', LOST]] as const)(
    'G6-38: the old send answers while a newer one is out; the newer ends `%s`: recorded, flagged, never `syncing`', async (_name, script) => {
      const { c, answer, first } = await late(ACCEPT);
      await s.answered(c, { answer: 'nothing' });
      await s.ask(c);
      const newer = s.held(script);
      s.books.plan(c.reference, newer.script);
      const run = s.b.send();
      run.catch(() => undefined);
      await newer.latch.reached;
      await answer();
      expect(await flag(c)).toEqual(['syncing', true, first]);
      newer.latch.release();
      await run;
      expect(await flag(c)).toEqual(['needs_attention', true, first]);
      expect((await s.attempts(c))[1]!.outcome).toBe(script.answer);
      await s.a.sweep();
      await s.sendAll(c);
      expect(await flag(c)).toEqual(['needs_attention', true, first]);
      expect(s.books.callsOf(c.reference)).toHaveLength(2);
    });

  it('G6-38: a flag raised between claim and step 2: `not_made`, no second `create`', async () => {
    const { c, answer, first } = await late(ACCEPT);
    await s.answered(c, { answer: 'nothing' });
    await s.ask(c);
    const release = await s.pause('sync_attempts', `INSERT WHEN (NEW.company_id = '${c.id}')`);
    const run = s.b.send();
    run.catch(() => undefined);
    await s.waiting(1);
    // the late answer queues for the row the claim holds, before step 2 can
    const recorded = answer();
    recorded.catch(() => undefined);
    await s.waiting(2);
    await release();
    await recorded;
    await run;
    expect(await outcomes(c)).toEqual(['unknown', 'not_made']);
    expect(await flag(c)).toEqual(['needs_attention', true, first]);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-38: `attempt` on a flagged row that has moved to another provider puts it back on the old one', async () => {
    const { c, answer, first } = await late(ACCEPT);
    await s.rows(`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', true, $2, $3)`, [c.id, c.w.ceo.userId, at(0)]);
    await s.answered(c, { answer: 'nothing' });
    expect((await s.post('/providers/xero/default', c.t.c1)).status).toBe(200);
    expect((await s.row(c)).provider).toBe('xero');
    await answer();
    await s.answered(c, { answer: 'attempt', attemptId: first });
    expect(await s.row(c)).toMatchObject({ provider: 'simulated', status: 'synced', needs_check: false });
  });
});

describe('an answer given on what was seen before the provider answered', () => {
  it('the CEO reads an unsettled send, the late `accepted` arrives, `nothing` with the old version is refused', async () => {
    const { c, answer } = await late(ACCEPT);
    const seen = await s.version(c);
    await answer();
    await s.refusedWith(s.answer(c, { answer: 'nothing', version: seen }), 409, 'RECORD_CHANGED');
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect((await s.row(c)).status).toBe('synced');
  });

  it('two CEOs: one says it arrived while the other’s `nothing`, on what they both read, waits: refused', async () => {
    const c = await s.company();
    s.books.plan(c.reference, ARRIVED_UNKNOWN);
    await s.sendAll(c);
    const seen = await s.version(c, c.record, c.t.c2);
    const attemptId = (await s.attempts(c))[0]!.attempt_id;
    const release = await s.pause('sync_records', `UPDATE WHEN (NEW.company_id = '${c.id}')`);
    const first = Promise.resolve(s.answer(c, { answer: 'attempt', attemptId }));
    first.catch(() => undefined);
    await s.waiting(1);
    const second = s.answer(c, { answer: 'nothing', version: seen }, c.record, c.t.c2);
    second.catch(() => undefined);
    await s.waiting(2);
    await release();
    expect((await first).status).toBe(200);
    await s.refusedWith(second, 409, 'RECORD_CHANGED');
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('a person’s `nothing` and the old accepted create', () => {
  it('after `nothing`, the worker cannot take up the old send again, and nothing is entered twice', async () => {
    const c = await s.company();
    await s.sendAll(c);
    // the date as text: a `Date` would carry this machine's time zone into the statement
    const attempt = { ...(await s.attempts(c))[0]!, ...(await s.rows('SELECT entry_date::text AS entry_date FROM accounting.sync_attempts WHERE company_id = $1', [c.id]))[0] };
    const sentId = (await s.row(c)).external_id;
    s.books.delete(c.reference); // the person removed it there
    await s.answered(c, { answer: 'nothing' });
    const row = await s.row(c);
    expect([row.held_state, row.confirmed_how, row.confirmed_at !== null]).toEqual(['nothing', 'by_hand', true]);
    // exactly what the accepted send would have made the books hold
    const held = heldFrom(attempt.attempt_id, sentId, {
      held_amount: attempt.amount, held_entry_date: attempt.entry_date, held_category: attempt.category, held_sequence: attempt.sequence,
    });
    const asWorker = (set: Record<string, unknown>) => asRole(h, 'ledger_worker', ...update('sync_records', set, { sync_id: row.sync_id }));
    const takeUp = { status: 'needs_attention', attempt_id: attempt.attempt_id };
    expect((await asWorker(takeUp)).ok).toBe(true);
    // the trial is rolled back: the step is put in place for good
    await s.rows(...update('sync_records', takeUp, { sync_id: row.sync_id }));
    const taken = await asWorker(held);
    expect([taken.ok, taken.constraint]).toEqual([false, 'sync_records_held_needs_evidence']);
    // the control: with the row's confirmation as it was before the send, the same statement is taken
    await s.rows(`UPDATE accounting.sync_records SET confirmed_how = $2::jsonb->>'confirmed_how', confirmed_by = NULL,
      confirmed_at = ($2::jsonb->>'confirmed_at')::timestamptz WHERE sync_id = $1`, [row.sync_id, JSON.stringify(attempt.prior)]);
    expect((await asWorker(held)).ok).toBe(true);
    expect(s.books.callsOf(c.reference)).toHaveLength(1);
    expect(s.books.entries(c.reference)).toEqual([]);
  });
});

describe('the answer is in hand and the row is locked', () => {
  it('recorded again after the lock timeout, never sent again', async () => {
    const c = await s.company();
    let released: Promise<void> | undefined;
    s.books.onCall = async () => {
      const release = await s.holding('SELECT 1 FROM accounting.sync_records WHERE company_id = $1 FOR UPDATE', [c.id]);
      // longer than the worker's lock timeout, well inside the lease
      released = new Promise((done) => setTimeout(done, 8_000)).then(release);
    };
    await s.ask(c);
    await s.a.crashing();
    await released;
    s.books.onCall = undefined;
    expect(await outcomes(c)).toEqual(['accepted']);
    await s.b.send();
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect((await s.row(c)).status).toBe('synced');
  }, 90_000);
});

describe('G6-63 the audit write fails', () => {
  it('G6-63: of an outcome: nothing of it is kept; the send then ends as (e)', async () => {
    const c = await s.company();
    let restore: (() => Promise<void>) | undefined;
    s.books.onCall = async () => {
      restore = await s.failAudit(c);
    };
    await s.ask(c);
    await s.a.crashing();
    await restore!();
    await s.restart();
    s.books.onCall = undefined;
    expect(await s.row(c)).toMatchObject({ status: 'syncing', held_state: 'nothing' });
    expect(await outcomes(c)).toEqual([null]);
    expect(await s.events(c, 'AccountingSyncSucceeded')).toEqual([]);
    await s.expire(c);
    await s.b.send();
    expect(await s.row(c)).toMatchObject(unsettled);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it.each(['held', 'retry', 'do-not-send', 'request'])('G6-63: of the command `%s`: `500`, nothing changes', async (command) => {
    const c = await s.company();
    s.books.plan(c.reference, command === 'held' ? ARRIVED_UNKNOWN : REFUSE);
    await s.sendAll(c);
    const before = await footprint6(h, c.id);
    const restore = await s.failAudit(c);
    const res = command === 'held' ? await s.answer(c, { answer: 'nothing' })
      : command === 'retry' ? await s.post(`/records/${c.record}/retry`, c.t.c1)
      : command === 'do-not-send' ? await s.post('/do-not-send', c.t.c1, { recordIds: [c.record], reason: 'Gate exclusion reason' })
      : await s.post('/send-requests', c.t.c1, { requestId: '6b8a1c2e-0000-4000-8000-000000000063', all: true });
    expect(res.status).toBe(500);
    await restore();
    expect(await footprint6(h, c.id)).toEqual(before);
  });
});
