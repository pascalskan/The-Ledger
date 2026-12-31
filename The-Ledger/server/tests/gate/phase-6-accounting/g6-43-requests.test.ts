/** G6-43 (without its volume), G6-44, G6-45 and G6-48 (PHASE-6 9.2): what may go and when, retries, the word `simulated`, "do not send". */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entryOf, Stage, type Company } from '../../support/phase6/send.ts';
import { acct, footprint6, good, putSettings } from '../../support/phase6/app.ts';
import { ACCEPT, ARRIVED_UNKNOWN, LOST, NOT_REACHED, REFUSE } from '../../support/phase6/provider.ts';
import { Latch } from '../../support/latch.ts';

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

const calls = (c: Company) => s.books.callsOf(c.reference).length;
const exclusion = (c: Company) => ({ recordIds: [c.record], reason: 'Gate exclusion reason' });
/** Both workers, several times over. */
const runs = async () => {
  for (const worker of [s.a, s.b, s.a]) await worker.send();
};
const due = (c: Company) => s.rows(`UPDATE accounting.sync_records SET next_attempt_at = clock_timestamp() - interval '1 second' WHERE company_id = $1`, [c.id]);

describe('G6-43 nothing goes that was not asked for', () => {
  it('G6-43: manual and nobody asks: nothing', async () => {
    const c = await s.company();
    await runs();
    await s.booksHold(c, null, []);
  });

  it.each(['all', 'a list', 'a retry'])('G6-43: a correction after a send accepted from %s waits for a new request', async (from) => {
    const c = await s.company();
    if (from === 'a retry') {
      await putSettings(s.g, c.t.c1, { retryEnabled: false });
      s.books.plan(c.reference, REFUSE);
      await s.sendAll(c);
      expect((await s.post(`/records/${c.record}/retry`, c.t.c1)).status).toBe(200);
    } else await s.ask(c, from === 'all' ? { all: true } : { recordIds: [c.record] });
    await s.a.send();
    const sent = calls(c);
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await runs();
    expect(calls(c)).toBe(sent);
    await s.ask(c, { recordIds: [c.record] });
    await runs();
    expect(calls(c)).toBe(sent + 1);
    expect(s.books.entries(c.reference).map((e) => e.amount)).toEqual(['20.00']);
  });

  it('G6-43: a withdrawn request sends nothing; withdrawing again is `200`', async () => {
    const c = await s.company();
    const request = await s.ask(c);
    for (let i = 0; i < 2; i += 1) expect((await s.post(`/send-requests/${request}/withdraw`, c.t.c1)).status).toBe(200);
    await runs();
    await s.booksHold(c, null, []);
  });

  it('G6-43: the same request again is `200` and one; other content under its id `409 ID_IN_USE`', async () => {
    const c = await s.company();
    const requestId = await s.ask(c);
    expect((await s.post('/send-requests', c.t.c1, { requestId, all: true })).status).toBe(200);
    await s.refusedWith(s.post('/send-requests', c.t.c1, { requestId, recordIds: [c.record] }), 409, 'ID_IN_USE');
    expect(await s.requests(c)).toHaveLength(1);
    await runs();
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('G6-43 the ids a request keeps', () => {
  it('G6-43: a true repeat is `200` whatever became of the rows; another person’s is `409 ID_IN_USE`', async () => {
    const c = await s.company();
    const requestId = await s.ask(c, { recordIds: [c.record] });
    await s.a.send();
    await s.ask(c, { requestId, recordIds: [c.record] });
    await s.refusedWith(s.post('/send-requests', c.t.c2, { requestId, recordIds: [c.record] }), 409, 'ID_IN_USE');
    expect(await s.requests(c)).toHaveLength(1);
    await runs();
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-43: a newer request takes the record over; withdrawing it does not give it back', async () => {
    const c = await s.company();
    await s.ask(c, { recordIds: [c.record] });
    const newer = await s.ask(c, { recordIds: [c.record] });
    expect((await s.post(`/send-requests/${newer}/withdraw`, c.t.c1)).status).toBe(200);
    await runs();
    await s.booksHold(c, null, []);
  });
});

describe('G6-44 retries, limits and the run', () => {
  it.each([['refused', REFUSE], ['not_reached', NOT_REACHED]] as const)('G6-44: `%s` is tried again after the interval, not before', async (_name, script) => {
    const c = await s.company();
    s.books.plan(c.reference, script);
    await s.sendAll(c);
    const row = await s.row(c);
    expect(row).toMatchObject({ status: 'failed', attempt_count: 1 });
    expect(Math.round((row.next_attempt_at.getTime() - Date.now()) / 60_000)).toBeGreaterThanOrEqual(59);
    expect(Math.round((row.next_attempt_at.getTime() - Date.now()) / 60_000)).toBeLessThanOrEqual(61);
    expect(await s.events(c, 'AccountingSyncRetryQueued')).toHaveLength(1);
    await runs();
    expect(calls(c)).toBe(1);
    await due(c);
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), ['create', 'create']);
  });

  it('G6-44: after the fifth refusal it needs attention with `max_retries`, and stops', async () => {
    const c = await s.company();
    s.books.plan(c.reference, REFUSE, REFUSE, REFUSE, REFUSE, REFUSE);
    await s.ask(c);
    for (let i = 0; i < 5; i += 1) {
      await due(c);
      await s.a.send();
    }
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: 'max_retries', attempt_count: 5, next_attempt_at: null });
    await due(c);
    await runs();
    expect(calls(c)).toBe(5);
  });

  it('G6-44: with retries off the first refusal needs attention', async () => {
    const c = await s.company();
    await putSettings(s.g, c.t.c1, { retryEnabled: false });
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', attempt_count: 1, next_attempt_at: null });
    await due(c);
    await runs();
    expect(calls(c)).toBe(1);
  });

  it('G6-44: `retry` sends at once, whatever the old `next_attempt_at`', async () => {
    const c = await s.company();
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    await s.rows(`UPDATE accounting.sync_records SET next_attempt_at = clock_timestamp() + interval '1 day' WHERE company_id = $1`, [c.id]);
    expect((await s.post(`/records/${c.record}/retry`, c.t.c1)).status).toBe(200);
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), ['create', 'create']);
  });

  it('G6-44: what the adapter cannot do is `cannot_correct`: no attempt, no call, `_blocked` and no failure event', async () => {
    const c = await s.company();
    await s.sendAll(c);
    s.books.adapter.canUpdate = false;
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await s.sendAll(c);
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: 'cannot_correct' });
    expect(await s.attempts(c)).toHaveLength(1);
    expect(await s.audit(c, 'accounting_sync_blocked')).toHaveLength(1);
    expect(await s.events(c, 'AccountingSyncFailed')).toEqual([]);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-44: a run sends at most 20', async () => {
    const c = await s.company({ auto: true });
    for (let i = 0; i < 24; i += 1) await s.expense(c);
    await s.a.sweep();
    const references = () => s.books.calls.filter((call) => call.payload.jobId === c.w.j1).length;
    await s.a.send();
    expect(references()).toBe(20);
    await s.a.send();
    expect(references()).toBe(25);
    expect(new Set(s.books.calls.filter((call) => call.payload.jobId === c.w.j1).map((call) => call.reference)).size).toBe(25);
  }, 90_000);

  it('G6-44: a call that never answers is `unknown` after 30 s and the run ends', async () => {
    const c = await s.company();
    const second = await s.expense(c);
    await s.a.sweep();
    const hang = new Latch({ boundMs: 60_000 });
    s.books.plan(c.reference, { ...ACCEPT, hold: hang });
    await s.ask(c);
    try {
      // the timeout may be logged
      await s.a.crashing();
      expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: 'outcome_unknown' });
    } finally {
      hang.release();
    }
    // one timeout spends the run's budget; the next run takes the other
    expect(s.books.callsOf(second.reference)).toEqual([]);
    await s.a.send();
    expect(s.books.callsOf(second.reference)).toHaveLength(1);
    expect(s.books.callsOf(c.reference)).toHaveLength(1);
  }, 90_000);

  it('G6-44: `stop()` during a call: the step finishes and its answer is recorded', async () => {
    const c = await s.company();
    const worker = await s.worker();
    const out = s.held(ACCEPT);
    s.books.plan(c.reference, out.script);
    await s.ask(c);
    const run = worker.send();
    run.catch(() => undefined);
    await out.latch.reached;
    let stopped = false;
    const stopping = worker.stop().then(() => {
      stopped = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(stopped).toBe(false);
    out.latch.release();
    await stopping;
    await run.catch(() => undefined);
    expect(await s.row(c)).toMatchObject({ status: 'synced' });
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('G6-44 a stopped row that is given a new value', () => {
  it.each(['max_retries', 'cannot_correct'])('G6-44: stopped at `%s`, then corrected: `fresh`, and an older `all` request still open does not send it', async (code) => {
    const c = await s.company();
    if (code === 'max_retries') {
      await putSettings(s.g, c.t.c1, { retryEnabled: false });
      s.books.plan(c.reference, REFUSE);
      await s.sendAll(c);
    } else {
      await s.sendAll(c);
      s.books.adapter.canUpdate = false;
      await s.correct(c, { amount: '15.00' });
      await s.a.sweep();
      await s.sendAll(c);
      s.books.adapter.canUpdate = true;
    }
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: code });
    const before = await s.row(c);
    const sent = calls(c);
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    const after = await s.row(c);
    await runs();
    expect({ sent: calls(c) - sent, books: s.books.entries(c.reference).map((e) => e.amount) })
      .toEqual({ sent: 0, books: code === 'max_retries' ? [] : ['12.50'] });
    expect(after).toMatchObject({ status: 'pending', send_request_id: null, attempt_count: 0, failure_code: null });
    expect(after.queued_at.getTime()).toBeGreaterThan(before.queued_at.getTime());
  });
});

describe('G6-45 whatever the simulated provider touches says so', () => {
  it.each([['accepted', ACCEPT], ['refused', REFUSE], ['unknown', LOST]] as const)('G6-45: `%s`: rows, events, audit and answers say simulated; only an accepted one says sent', async (name, script) => {
    const c = await s.company();
    s.books.plan(c.reference, script);
    await s.sendAll(c);
    expect((await s.attempts(c)).map((a) => a.simulated)).toEqual([true]);
    const events = [...await s.events(c, 'AccountingSyncSucceeded'), ...await s.events(c, 'AccountingSyncFailed')];
    expect(events.map((e) => e.payload.simulated)).toEqual([true]);
    const [started] = await s.audit(c, 'accounting_sync_started');
    expect(JSON.stringify([started!.new_value, started!.metadata])).toContain('"simulated":true');
    const detail = await s.shown(c);
    expect([detail.simulated, detail.attempts.data[0].simulated]).toEqual([true, true]);
    expect((await good(s.g, 'get', '/records', c.t.c1)).map((r: any) => r.simulated)).toEqual([true]);
    expect((await good(s.g, 'get', '/summary', c.t.c1)).simulated).toBeGreaterThan(0);
    expect(detail.accountingStatus === 'sent').toBe(name === 'accepted');
  });

  it('G6-45: every accounting audit entry about the simulated provider carries `simulated: true`', async () => {
    const c = await s.company();
    s.books.plan(c.reference, REFUSE, ARRIVED_UNKNOWN);
    const request = await s.ask(c);
    await s.a.send();
    expect((await s.post(`/records/${c.record}/retry`, c.t.c1)).status).toBe(200);
    await s.a.send();
    await s.answered(c, { answer: 'attempt', attemptId: (await s.attempts(c))[1]!.attempt_id });
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    expect((await s.post('/do-not-send', c.t.c1, exclusion(c))).status).toBe(200);
    expect((await s.post('/send-again', c.t.c1, exclusion(c))).status).toBe(200);
    await s.sendAll(c);
    await s.answered(c, { answer: 'nothing' });
    const last = await s.ask(c);
    expect((await s.post(`/send-requests/${last}/withdraw`, c.t.c1)).status).toBe(200);
    await s.ask(c);
    expect((await s.post('/providers/simulated/disable', c.t.c1)).status).toBe(200);
    expect(request).toBeTruthy();
    // the settings are about no provider
    const silent = await s.rows(
      `SELECT entry_type, previous_value, new_value, metadata FROM audit.audit_entries
        WHERE company_id = $1 AND entry_type LIKE 'accounting\\_%' AND entry_type NOT LIKE '%settings%'
          AND NOT (COALESCE(new_value, '{}')::jsonb @> '{"simulated":true}' OR COALESCE(metadata, '{}')::jsonb @> '{"simulated":true}')`, [c.id],
    );
    expect(silent.map((e) => e.entry_type)).toEqual([]);
  });

  it('G6-45: a send not made says nothing was sent', async () => {
    const c = await s.company();
    await s.ask(c);
    await s.commandBetweenClaimAndCall(c, () => s.post('/providers/simulated/disable', c.t.c1));
    const detail = await s.shown(c);
    expect([detail.accountingStatus, detail.held.state]).toEqual(['waiting', 'nothing']);
    expect(await s.events(c, 'AccountingSyncSucceeded')).toEqual([]);
    expect(await s.audit(c, 'accounting_sync_succeeded')).toEqual([]);
  });
});

describe('G6-48 do not send', () => {
  it('G6-48: named in an open request: never sent, whatever is swept, asked or corrected; then a new request is needed', async () => {
    const c = await s.company();
    await s.ask(c, { recordIds: [c.record] });
    expect((await s.post('/do-not-send', c.t.c1, exclusion(c))).status).toBe(200);
    await s.a.sweep();
    await runs();
    await s.ask(c);
    await runs();
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await runs();
    await s.booksHold(c, null, []);
    expect((await s.shown(c)).accountingStatus).toBe('do_not_send');
    await s.refusedWith(s.post(`/records/${c.record}/retry`, c.t.c1), 409, 'EXCLUDED');
    await s.refusedWith(s.post('/send-requests', c.t.c1, { requestId: '6b8a1c2e-0000-4000-8000-000000000048', recordIds: [c.record] }), 409, 'NOT_WAITING');
  });

  it('G6-48: undone, it waits for a new request', async () => {
    const c = await s.company();
    await s.ask(c, { recordIds: [c.record] });
    expect((await s.post('/do-not-send', c.t.c1, exclusion(c))).status).toBe(200);
    expect((await s.post('/send-again', c.t.c1, exclusion(c))).status).toBe(200);
    await runs();
    await s.booksHold(c, null, []);
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
    expect(await s.audit(c, 'accounting_sync_excluded')).toHaveLength(1);
    expect(await s.audit(c, 'accounting_sync_included')).toHaveLength(1);
  });

  it('G6-48: excluded, then flagged by a late answer: shown `needs_attention`, and nothing is sent', async () => {
    const c = await s.company();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, ACCEPT);
    await s.answered(c, { answer: 'nothing', doNotSend: 'Gate exclusion reason' });
    expect((await s.shown(c)).accountingStatus).toBe('do_not_send');
    await answer();
    expect((await s.shown(c)).accountingStatus).toBe('needs_attention');
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-48: an unsettled row is answered first (`409 SETTLE_FIRST`), and nothing changes', async () => {
    const c = await s.company();
    s.books.plan(c.reference, ARRIVED_UNKNOWN);
    await s.sendAll(c);
    const before = await footprint6(h, c.id);
    await s.refusedWith(acct(s.g, 'post', '/do-not-send', c.t.c1, exclusion(c)), 409, 'SETTLE_FIRST');
    expect(await footprint6(h, c.id)).toEqual(before);
  });
});
