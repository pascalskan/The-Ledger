/** G6-30 to G6-36 and G6-41 (PHASE-6 9.2): corrections, the cases a to c and h. Each row ends with what the books hold. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entryOf, Stage } from '../../support/phase6/send.ts';
import { putSettings } from '../../support/phase6/app.ts';
import { ACCEPT, ARRIVED_UNKNOWN, LOST, REFUSE } from '../../support/phase6/provider.ts';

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

/** A company whose cost has been sent and accepted once. */
async function sentOnce() {
  const c = await s.company();
  await s.sendAll(c);
  await s.booksHold(c, entryOf(c.w), ['create']);
  return c;
}
const flagged = async (c: Awaited<ReturnType<typeof sentOnce>>) => (await s.shown(c)).correctionRequired;

describe('G6-30 to 33 a correction after sending', () => {
  it('G6-30: adjusted and swept: flagged, the entry names the correction, one `update` of the current value', async () => {
    const c = await sentOnce();
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    expect(await flagged(c)).toBe(true);
    const [required, ...more] = await s.audit(c, 'accounting_sync_correction_required');
    expect(more).toEqual([]);
    const [correction] = await s.rows('SELECT correction_id FROM financial.correction_records WHERE record_id = $1', [c.record]);
    expect(required).toMatchObject({ source_object_id: c.record, destination_object_type: 'correction_record', destination_object_id: correction!.correction_id });
    await s.sendAll(c);
    await s.a.send();
    await s.booksHold(c, entryOf(c.w, { amount: '20.00' }), ['create', 'update']);
    expect(await s.row(c)).toMatchObject({ status: 'synced', correction_required_for: null });
    expect(await flagged(c)).toBe(false);
    expect(await s.audit(c, 'accounting_sync_correction_succeeded')).toHaveLength(1);
  });

  it('G6-31: voided, then reinstated: a `void`, then a `create` with a new send key; both close the correction', async () => {
    const c = await sentOnce();
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.sendAll(c);
    await s.booksHold(c, null, ['create', 'void']);
    await s.correct(c, { amount: '30.00' });
    await s.a.sweep();
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w, { amount: '30.00' }), ['create', 'void', 'create']);
    expect(new Set(s.books.callsOf(c.reference).map((call) => call.sendKey)).size).toBe(3);
    expect(await s.audit(c, 'accounting_sync_correction_succeeded')).toHaveLength(2);
  });

  it('G6-32: the description alone is corrected: no flag, nothing sent', async () => {
    const c = await sentOnce();
    await s.correct(c, { description: 'Gate corrected description' });
    await s.a.sweep();
    await s.sendAll(c);
    expect(await flagged(c)).toBe(false);
    expect(await s.audit(c, 'accounting_sync_correction_required')).toEqual([]);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });

  it('G6-33: the correction’s send is refused: still flagged, the old value held, the failure names the correction sent', async () => {
    const c = await sentOnce();
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create', 'update']);
    expect(await s.row(c)).toMatchObject({ status: 'failed', held_amount: '12.50', current_amount: '20.00' });
    expect(await flagged(c)).toBe(true);
    const failed = await s.audit(c, 'accounting_sync_correction_failed');
    expect(failed.map((e) => e.destination_object_id)).toEqual([(await s.attempts(c))[1]!.correction_id]);
  });
});

describe('G6-34 to 36 corrections that race the sending', () => {
  it('G6-34 (a): approved while the send is out: the approval does not wait; the old value is held and the row waits again', async () => {
    const c = await s.company();
    const out = s.held(ACCEPT);
    s.books.plan(c.reference, out.script);
    await s.ask(c);
    const run = s.a.send();
    run.catch(() => undefined);
    await out.latch.reached;
    await s.correct(c, { amount: '20.00' });
    out.latch.release();
    await run;
    expect(await s.row(c)).toMatchObject({ status: 'pending', held_amount: '12.50', current_amount: '20.00' });
    expect(await s.audit(c, 'accounting_sync_correction_required')).toHaveLength(1);
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), ['create']);
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w, { amount: '20.00' }), ['create', 'update']);
  });

  it('G6-35 (b): corrected before the first sweep, no event ever delivered: one `create` of the corrected value', async () => {
    const c = await s.company({ sweep: false });
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await s.sendAll(c);
    await s.a.sweep();
    await s.a.send();
    await s.booksHold(c, entryOf(c.w, { amount: '20.00' }), ['create']);
  });

  it('G6-36 (c): the first correction is refused, a second approved: one send from the original to the latest', async () => {
    const c = await sentOnce();
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    await s.correct(c, { amount: '33.00' });
    await s.a.sweep();
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w, { amount: '33.00' }), ['create', 'update', 'update']);
    expect(s.books.callsOf(c.reference)[2]!.payload.amount).toBe('33.00');
  });

  it.each(['retries off', 'at 4 sends'])('G6-36 (c): a second correction while the first is out, %s: the new value is tried', async (how) => {
    const c = await sentOnce();
    if (how === 'retries off') await putSettings(s.g, c.t.c1, { retryEnabled: false });
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    if (how === 'at 4 sends') await s.rows('UPDATE accounting.sync_records SET attempt_count = 4 WHERE company_id = $1', [c.id]);
    const out = s.held(REFUSE);
    s.books.plan(c.reference, out.script);
    await s.ask(c);
    const run = s.a.send();
    run.catch(() => undefined);
    await out.latch.reached;
    await s.correct(c, { amount: '33.00' });
    out.latch.release();
    await run;
    await s.a.send();
    await s.booksHold(c, entryOf(c.w, { amount: '33.00' }), ['create', 'update', 'update']);
    expect(await s.row(c)).toMatchObject({ status: 'synced', attempt_count: 0 });
  });
});

describe('G6-41 (h) a void for a record on its way', () => {
  it('G6-41: voided before the sweep: no row, no call', async () => {
    const c = await s.company({ sweep: false });
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.sendAll(c);
    expect(await s.rows('SELECT 1 FROM accounting.sync_records WHERE company_id = $1', [c.id])).toEqual([]);
    expect(s.books.callsOf(c.reference)).toEqual([]);
  });

  it.each(['waiting', 'refused'])('G6-41: voided while %s: `not_needed`, and nothing more is sent', async (state) => {
    const c = await s.company();
    if (state === 'refused') {
      s.books.plan(c.reference, REFUSE);
      await s.sendAll(c);
    }
    await s.correct(c, 'void');
    await s.a.sweep();
    expect((await s.row(c)).status).toBe('not_needed');
    await s.sendAll(c);
    await s.booksHold(c, null, state === 'refused' ? ['create'] : []);
  });

  it('G6-41: voided while the send is out: then one `void`', async () => {
    const c = await s.company();
    const out = s.held(ACCEPT);
    s.books.plan(c.reference, out.script);
    await s.ask(c);
    const run = s.a.send();
    run.catch(() => undefined);
    await out.latch.reached;
    await s.correct(c, 'void');
    // the other worker: the first one's run is out
    await s.b.sweep();
    out.latch.release();
    await run;
    await s.sendAll(c);
    await s.booksHold(c, null, ['create', 'void']);
  });

  it('G6-41: voided while unsettled: answered first; then one `void`', async () => {
    const c = await s.company();
    s.books.plan(c.reference, ARRIVED_UNKNOWN);
    await s.sendAll(c);
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.sendAll(c);
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: 'outcome_unknown' });
    await s.refusedWith(s.post(`/records/${c.record}/retry`, c.t.c1), 409, 'SETTLE_FIRST');
    await s.answered(c, { answer: 'attempt', attemptId: (await s.attempts(c))[0]!.attempt_id });
    await s.sendAll(c);
    await s.booksHold(c, null, ['create', 'void']);
  });

  it('G6-41: voided while unsettled and it never arrived: `nothing` ends `not_needed`', async () => {
    const c = await s.company();
    s.books.plan(c.reference, LOST);
    await s.sendAll(c);
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.answered(c, { answer: 'nothing' });
    expect((await s.row(c)).status).toBe('not_needed');
    await s.sendAll(c);
    await s.booksHold(c, null, ['create']);
  });
});
