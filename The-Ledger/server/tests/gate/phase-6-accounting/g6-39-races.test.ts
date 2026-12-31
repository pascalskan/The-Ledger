/** G6-39, G6-40, G6-42 and G6-46 (PHASE-6 9.2): races with the first party’s locks held, switching off mid-way, the asker and the company, no transaction around a call. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entryOf, Stage, type Company } from '../../support/phase6/send.ts';
import { ACCEPT, LOST } from '../../support/phase6/provider.ts';
import { putSettings } from '../../support/phase6/app.ts';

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

const outcomes = async (c: Company) => (await s.attempts(c)).map((a) => a.outcome);
const providerOff = (c: Company) => () => s.post('/providers/simulated/disable', c.t.c1);
/** A call that never began: no `_started`, no event, and the books are untouched. */
async function notMade(c: Company) {
  expect(await outcomes(c)).toEqual(['not_made']);
  expect((await s.attempts(c))[0]!.called_at).toBeNull();
  expect(await s.audit(c, 'accounting_sync_started')).toEqual([]);
  for (const type of ['AccountingSyncSucceeded', 'AccountingSyncFailed']) expect(await s.events(c, type)).toEqual([]);
  await s.booksHold(c, null, []);
}
/** A request for everything, and the asked row's call held. */
async function callOut(c: Company) {
  const out = s.held(ACCEPT);
  s.books.plan(c.reference, out.script);
  const request = await s.ask(c);
  const run = s.a.send();
  run.catch(() => undefined);
  await out.latch.reached;
  return { request, finish: async () => {
    out.latch.release();
    await run;
  } };
}
const ended = async (c: Company) => (await s.requests(c)).map((r) => r.ended_how);

describe('G6-39 (f) one row, two takers', () => {
  it('G6-39: two tasks, the first holding the claim’s locks: one attempt, one call', async () => {
    const c = await s.company();
    await s.ask(c);
    const release = await s.pause('sync_attempts', `INSERT WHEN (NEW.company_id = '${c.id}')`);
    const first = s.a.send();
    first.catch(() => undefined);
    await s.waiting(1);
    await s.b.send(); // passes the held row by
    await release();
    await first;
    expect(await outcomes(c)).toEqual(['accepted']);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it.each([
    ['retry', 'NOT_RETRYABLE', (c: Company) => s.post(`/records/${c.record}/retry`, c.t.c2)],
    // the version was read before the claim committed: either refusal is a right one
    ['held', 'SENDING|RECORD_CHANGED', (c: Company) => s.answer(c, { answer: 'nothing' }, c.record, c.t.c2)],
  ] as const)('G6-39: `%s` against a claim that holds the row: `409 %s`, one attempt, one call, no deadlock', async (_name, code, command) => {
    const c = await s.company();
    await s.ask(c);
    const release = await s.pause('sync_attempts', `INSERT WHEN (NEW.company_id = '${c.id}')`);
    const run = s.a.send();
    run.catch(() => undefined);
    await s.waiting(1);
    const asked = Promise.resolve(command(c));
    asked.catch(() => undefined);
    await s.waiting(2);
    await release();
    const refused = await asked;
    expect([refused.status, code.split('|').includes(refused.body.error?.code)]).toEqual([409, true]);
    await run;
    expect(await outcomes(c)).toEqual(['accepted']);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-39: a claim against `held` that holds the row: skipped, and then nothing is sent for what was typed', async () => {
    const c = await s.company();
    await s.ask(c);
    const release = await s.pause('sync_records', `UPDATE WHEN (NEW.company_id = '${c.id}' AND NEW.confirmed_how = 'by_hand')`);
    const sequence = (await s.row(c)).current_sequence;
    const asked = Promise.resolve(s.answer(c, { answer: 'current', sequence }));
    asked.catch(() => undefined);
    await s.waiting(1);
    await s.b.send();
    await release();
    expect((await asked).status).toBe(200);
    await s.b.send();
    expect(await outcomes(c)).toEqual([]);
    // what the person said is there, is there
    s.books.type(c.reference, entryOf(c.w));
    await s.booksHold(c, entryOf(c.w), []);
  });

  it('G6-39: `retry` holding the row against a claim: then one send', async () => {
    const c = await s.company();
    await putSettings(s.g, c.t.c1, { retryEnabled: false });
    s.books.plan(c.reference, { arrives: false, answer: 'refused' });
    await s.sendAll(c);
    const release = await s.pause('sync_records', `UPDATE WHEN (NEW.company_id = '${c.id}' AND OLD.status = 'needs_attention' AND NEW.status = 'pending')`);
    const asked = Promise.resolve(s.post(`/records/${c.record}/retry`, c.t.c1));
    asked.catch(() => undefined);
    await s.waiting(1);
    await s.b.send();
    expect(s.books.callsOf(c.reference)).toHaveLength(1);
    await release();
    expect((await asked).status).toBe(200);
    await s.b.send();
    await s.booksHold(c, entryOf(c.w), ['create', 'create']);
  });

  it('G6-39: the provider switched off, holding its lock, against a claim: the claim waits and takes nothing', async () => {
    const c = await s.company();
    await s.ask(c);
    const release = await s.pause('providers', `UPDATE WHEN (NEW.company_id = '${c.id}')`);
    const switched = Promise.resolve(providerOff(c)());
    switched.catch(() => undefined);
    await s.waiting(1);
    const run = s.a.send();
    run.catch(() => undefined);
    await s.waiting(2);
    await release();
    expect((await switched).status).toBe(200);
    await run;
    expect(await outcomes(c)).toEqual([]);
    await s.booksHold(c, null, []);
  });

  it('G6-39: `retry` while the send is out: `409`, and one call', async () => {
    const c = await s.company();
    const out = await callOut(c);
    await s.refusedWith(s.post(`/records/${c.record}/retry`, c.t.c1), 409, 'NOT_RETRYABLE');
    await out.finish();
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('G6-40 (g) the provider or the request goes mid-way', () => {
  it('G6-40: switched off between claim and call: `not_made`; the request ends', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.commandBetweenClaimAndCall(c, providerOff(c));
    await notMade(c);
    expect(await ended(c)).toEqual(['provider_off']);
  });

  it('G6-40: replaced between claim and call: `not_made`; the row moves to the new one and is sent to neither', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.commandBetweenClaimAndCall(c, providerOff(c));
    await s.rows(`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', true, $2, now())`, [c.id, c.w.ceo.userId]);
    expect((await s.post('/providers/xero/default', c.t.c1)).status).toBe(200);
    await s.a.send();
    expect((await s.row(c)).provider).toBe('xero');
    await notMade(c);
  });

  it('G6-40: the request withdrawn between claim and call: `not_made`', async () => {
    const c = await s.company();
    const request = await s.ask(c);
    await s.commandBetweenClaimAndCall(c, () => s.post(`/send-requests/${request}/withdraw`, c.t.c1));
    await notMade(c);
    expect(await ended(c)).toEqual(['withdrawn']);
  });

  it('G6-40: the asker demoted between claim and call: `not_made`; the request lapses', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.betweenClaimAndCall(c, () => s.demote(c));
    await s.a.send();
    await notMade(c);
    expect(await ended(c)).toEqual(['lapsed']);
  });

  it.each(['switched off', 'withdrawn', 'demoted'])('G6-40: %s with a call out and a row waiting: the call is recorded, the other is not sent', async (how) => {
    const c = await s.company();
    const second = await s.expense(c);
    await s.a.sweep();
    const out = await callOut(c);
    if (how === 'switched off') expect((await providerOff(c)()).status).toBe(200);
    else if (how === 'withdrawn') expect((await s.post(`/send-requests/${out.request}/withdraw`, c.t.c1)).status).toBe(200);
    else await s.demote(c);
    await out.finish();
    await s.a.send();
    await s.b.send();
    expect(await s.row(c)).toMatchObject({ status: 'synced', held_state: 'present' });
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect((await s.row(c, second.record)).status).toBe('pending');
    expect(s.books.callsOf(second.reference)).toEqual([]);
    expect(await ended(c)).toEqual([how === 'switched off' ? 'provider_off' : how === 'withdrawn' ? 'withdrawn' : 'lapsed']);
  });

  it('G6-40: a row that holds an entry stays with the provider switched off, and the new one is sent nothing of it', async () => {
    const c = await s.company();
    await s.sendAll(c);
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await s.rows(`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', true, $2, now())`, [c.id, c.w.ceo.userId]);
    expect((await providerOff(c)()).status).toBe(200);
    expect((await s.post('/providers/xero/default', c.t.c1)).status).toBe(200);
    await s.a.send();
    expect((await s.row(c)).provider).toBe('simulated');
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('G6-42 (i) who asked, and whether the company still may', () => {
  it('G6-42: demoted after asking: nothing sent, the request lapsed', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.demote(c);
    await s.a.send();
    expect(await ended(c)).toEqual(['lapsed']);
    expect(await outcomes(c)).toEqual([]);
    await s.booksHold(c, null, []);
  });

  it('G6-42: suspended after asking: nothing sent', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.suspend(c.id);
    await s.a.send();
    expect(await outcomes(c)).toEqual([]);
    await s.booksHold(c, null, []);
  });

  it('G6-42: suspended between claim and call: `not_made`, no `_started`, no event', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.betweenClaimAndCall(c, () => s.suspend(c.id));
    await notMade(c);
  });

  it('G6-42: demoted after step 2: that one goes, the next does not', async () => {
    const c = await s.company();
    const second = await s.expense(c);
    await s.a.sweep();
    const out = await callOut(c);
    await s.demote(c);
    await out.finish();
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect(s.books.callsOf(second.reference)).toEqual([]);
  });

  it('G6-42: automatic mode, whoever set it demoted: still sends', async () => {
    const c = await s.company({ auto: true });
    await s.demote(c);
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-42: a request with nothing left ends `done` after a minute; one with a row needing attention stays open', async () => {
    const done = await s.company();
    const open = await s.company();
    s.books.plan(open.reference, LOST);
    await s.ask(done);
    await s.ask(open);
    await s.a.send();
    expect(await ended(done)).toEqual([null]); // not yet a minute old
    await s.rows(`UPDATE accounting.send_requests SET created_at = created_at - interval '2 minutes' WHERE company_id = ANY($1::uuid[])`, [[done.id, open.id]]);
    await s.a.send();
    expect(await ended(done)).toEqual(['done']);
    expect(await ended(open)).toEqual([null]);
  });
});

describe('G6-46 no transaction around a call', () => {
  it('G6-46: while the adapter is called no worker transaction is open and the row is free', async () => {
    const c = await s.company();
    const seen: unknown[] = [];
    s.books.onCall = async () => {
      seen.push(await s.rows(`SELECT state FROM pg_stat_activity WHERE datname = current_database() AND usename = 'ledger_worker' AND state LIKE 'idle in transaction%'`));
      seen.push((await s.rows('SELECT 1 AS free FROM accounting.sync_records WHERE company_id = $1 FOR UPDATE NOWAIT', [c.id])).length);
      seen.push((await s.rows(`SELECT pg_try_advisory_xact_lock(hashtextextended('accounting.provider:' || $1, 0)) AS free`, [c.id]))[0]!.free);
    };
    await s.sendAll(c);
    expect(seen).toEqual([[], 1, true]);
  });
});
