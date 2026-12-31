/**
 * G6-47, G6-49 and the rest of G6-23 (PHASE-6 9.2): every cell of 4.3's trigger table that a command reaches, on states
 * reached through real sends; what a person's answer leaves; the dead ends of 4.6; an unknown `update` or `void`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { putSettings } from '../../support/phase6/app.ts';
import { at, cost, day } from '../../support/phase6/expenses.ts';
import { ACCEPT, LOST, REFUSE } from '../../support/phase6/provider.ts';
import { entryOf, Stage, type Company, type Row } from '../../support/phase6/send.ts';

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

// --- the states of 4.3 ---------------------------------------------------------------------------------------------

interface State {
  readonly c: Company;
  readonly finish?: () => Promise<void>;
}
type Name = 'P' | 'S' | 'Y' | 'F' | 'M' | 'K' | 'C' | 'U' | 'X';

async function sent() {
  const c = await s.company();
  await s.sendAll(c);
  return c;
}
async function corrected(amount = '20.00') {
  const c = await sent();
  await s.correct(c, { amount });
  await s.a.sweep();
  return c;
}
/** An `update` whose outcome is not known. */
async function unknownUpdate(c?: Company) {
  const made = c ?? (await corrected());
  s.books.plan(made.reference, LOST);
  await s.sendAll(made);
  return made;
}

const STATES: Record<Name, () => Promise<State>> = {
  P: async () => ({ c: await s.company() }),
  S: async () => {
    const c = await s.company();
    const out = s.held(ACCEPT);
    s.books.plan(c.reference, out.script);
    await s.ask(c);
    const run = s.a.send();
    run.catch(() => undefined);
    await out.latch.reached;
    return { c, finish: async () => {
      out.latch.release();
      await run;
    } };
  },
  Y: async () => ({ c: await sent() }),
  F: async () => {
    const c = await s.company();
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    return { c };
  },
  M: async () => {
    const c = await s.company();
    await putSettings(s.g, c.t.c1, { retryEnabled: false });
    s.books.plan(c.reference, REFUSE);
    await s.sendAll(c);
    return { c };
  },
  K: async () => {
    const c = await corrected();
    s.books.adapter.canUpdate = false;
    await s.sendAll(c);
    return { c };
  },
  // a person said the unknown `update` did not arrive, and then the provider says it did
  C: async () => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, ACCEPT);
    await s.answered(c, { answer: 'unchanged', attemptId: (await s.attempts(c))[1]!.attempt_id });
    await answer();
    return { c };
  },
  U: async () => ({ c: await unknownUpdate() }),
  X: async () => {
    const c = await s.company();
    await s.correct(c, 'void');
    await s.a.sweep();
    return { c };
  },
};

// --- the commands and what each cell says --------------------------------------------------------------------------

type Command = 'ask' | 'retry' | 'do-not-send' | 'attempt' | 'current' | 'nothing' | 'unchanged';
/** A status and code of refusal, or the effect of 4.3. */
type Cell = 'keep' | 'fresh' | 'done' | 'again' | 'request' | 'flag' | string[];

const every = (cell: Cell): Record<Name, Cell> => ({ P: cell, S: cell, Y: cell, F: cell, M: cell, K: cell, C: cell, U: cell, X: cell });
const no = (...codes: string[]) => codes;
const TABLE: Record<Command, Record<Name, Cell>> = {
  ask: { ...every(no('NOT_WAITING')), P: 'request' },
  retry: {
    P: 'keep', S: no('NOT_RETRYABLE'), Y: no('NOT_RETRYABLE'), F: 'again', M: 'again', K: 'again',
    C: no('SETTLE_FIRST'), U: no('SETTLE_FIRST'), X: no('NOT_RETRYABLE'),
  },
  'do-not-send': { ...every('flag'), S: no('SENDING'), C: no('SETTLE_FIRST'), U: no('SETTLE_FIRST') },
  attempt: { ...every(no('NOT_UNSETTLED')), S: no('SENDING'), C: 'done', U: 'done' },
  // `current` and `nothing` end `fresh` or `done` by whether the record then differs from what is held
  current: { ...every('done'), S: no('SENDING') },
  // a `pending` or `not_needed` row that holds nothing changes in neither: a repeat (UC6-08)
  nothing: { ...every('fresh'), P: 'keep', S: no('SENDING'), X: 'keep' },
  // the table's plain cross names no code
  unchanged: { ...every(no('NOT_UNSETTLED', 'ANSWER_NOT_OFFERED')), S: no('SENDING'), C: 'fresh', U: 'fresh' },
};

async function run(command: Command, state: Name, c: Company) {
  const row = await s.row(c);
  const attempts = await s.attempts(c);
  // the attempt a person may name: the flagged one, else the last
  const attemptId = row.check_attempt_id ?? attempts.at(-1)?.attempt_id ?? randomUUID();
  if (command === 'ask') return s.post('/send-requests', c.t.c1, { requestId: randomUUID(), recordIds: [c.record] });
  if (command === 'retry') return s.post(`/records/${c.record}/retry`, c.t.c1);
  if (command === 'do-not-send') return s.post('/do-not-send', c.t.c1, { recordIds: [c.record], reason: `Gate reason ${state}` });
  return s.answer(c, {
    answer: command,
    ...(command === 'attempt' || command === 'unchanged' ? { attemptId } : {}),
    ...(command === 'current' ? { sequence: row.current_sequence } : {}),
  });
}

const KEPT = ['status', 'send_request_id', 'queued_at', 'next_attempt_at', 'attempt_count', 'failure_code'] as const;
const pick = (row: Row) => Object.fromEntries(KEPT.map((k) => [k, row[k]]));

function follows(cell: Exclude<Cell, string[]>, before: Row, after: Row): void {
  const cleared = { next_attempt_at: null, attempt_count: 0, failure_code: null };
  if (cell === 'keep') return void expect(pick(after)).toEqual(pick(before));
  if (cell === 'request' || cell === 'flag') {
    // a flag clears the request; asking names a new one; neither moves the row
    expect([after.status, after.queued_at]).toEqual([before.status, before.queued_at]);
    if (cell === 'flag') {
      expect(after.send_request_id).toBeNull();
      expect(after.excluded_at).not.toBeNull();
    } else expect(after.send_request_id).not.toBeNull();
    return;
  }
  expect([after.needs_check, after.check_attempt_id]).toEqual([false, null]);
  if (cell === 'fresh') {
    expect(after).toMatchObject({ status: 'pending', send_request_id: null, ...cleared });
    expect(after.queued_at.getTime()).toBeGreaterThan(before.queued_at.getTime());
  } else if (cell === 'again') {
    expect(after).toMatchObject({ status: 'pending', ...cleared });
    expect(after.send_request_id).not.toBeNull();
    expect(after.send_request_id).not.toBe(before.send_request_id);
  } else {
    expect(after).toMatchObject({ status: after.held_state === 'nothing' ? 'not_needed' : 'synced', send_request_id: null, ...cleared });
    expect(after.queued_at).toEqual(before.queued_at);
  }
}

describe('G6-47 every command in every state of 4.3', () => {
  const cells = (Object.keys(TABLE) as Command[]).flatMap((command) =>
    (Object.keys(STATES) as Name[]).map((state) => [command, state, JSON.stringify(TABLE[command][state])] as const));

  it.each(cells)('G6-47: `%s` on %s: %s', async (command, state) => {
    const { c, finish } = await STATES[state]();
    const cell = TABLE[command][state];
    const before = await s.row(c);
    const calls = s.books.calls.length;
    const res = await run(command, state, c);
    if (Array.isArray(cell)) {
      expect([res.status, cell.includes(res.body.error?.code) ? res.body.error.code : cell]).toEqual([409, res.body.error?.code]);
      expect(await s.row(c)).toEqual(before);
    } else {
      expect([res.status < 300, res.body.error?.code]).toEqual([true, undefined]);
      follows(cell, before, await s.row(c));
    }
    expect(s.books.calls).toHaveLength(calls); // a command never calls
    await finish?.();
  });
});

const idsOf = async (c: Company) => {
  const r = await s.row(c);
  return [r.external_id, r.held_attempt_id];
};

describe('G6-47 what an answer leaves', () => {
  it('G6-47: `attempt` takes the attempt’s ids; an `update` with no id keeps the one before; a note is not asked for', async () => {
    const c = await unknownUpdate();
    const [external] = await idsOf(c);
    const update = (await s.attempts(c))[1]!.attempt_id;
    await s.answered(c, { answer: 'attempt', attemptId: update });
    expect(await idsOf(c)).toEqual([external, update]);
    expect(await s.row(c)).toMatchObject({ status: 'synced', held_amount: '20.00' });
    // never `synced` while something differs
    await s.correct(c, { amount: '30.00' });
    await s.a.sweep();
    expect((await s.row(c)).status).toBe('pending');
  });

  it('G6-47: `attempt` of a send that is not the record’s value any more: held, and waiting, not `synced`', async () => {
    const c = await unknownUpdate();
    await s.correct(c, { amount: '30.00' });
    await s.a.sweep();
    await s.answered(c, { answer: 'attempt', attemptId: (await s.attempts(c))[1]!.attempt_id });
    expect(await s.row(c)).toMatchObject({ status: 'pending', held_amount: '20.00', current_amount: '30.00' });
  });

  it('G6-47: `externalId` with `attempt` replaces the id; with `nothing` or `unchanged` it is `400`', async () => {
    const c = await unknownUpdate();
    const attemptId = (await s.attempts(c))[1]!.attempt_id;
    for (const body of [{ answer: 'nothing' }, { answer: 'unchanged', attemptId }]) {
      expect((await s.answer(c, { ...body, externalId: 'typed-1' })).status).toBe(400);
    }
    await s.answered(c, { answer: 'attempt', attemptId, externalId: 'typed-1' });
    expect((await s.row(c)).external_id).toBe('typed-1');
  });

  it('G6-47: `unchanged` gives back the ids and the confirmation of before; `nothing` clears both', async () => {
    const c = await corrected();
    const before = await s.row(c);
    await unknownUpdate(c);
    await s.answered(c, { answer: 'unchanged', attemptId: (await s.attempts(c))[1]!.attempt_id });
    const after = await s.row(c);
    for (const k of ['external_id', 'held_attempt_id', 'confirmed_how', 'confirmed_at', 'held_amount'] as const) expect([k, after[k]]).toEqual([k, before[k]]);
    await s.answered(c, { answer: 'nothing' });
    expect(await idsOf(c)).toEqual([null, null]);
  });

  it('G6-47: `current` keeps the ids of an entry held; a removed one typed again, and nothing held before, have none', async () => {
    const c = await corrected();
    const [external, attempt] = await idsOf(c);
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await idsOf(c)).toEqual([external, attempt]);
    expect((await s.shown(c)).accountingStatus).toBe('recorded_by_hand');
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await s.row(c)).toMatchObject({ held_state: 'removed', held_amount: '0.00', status: 'synced' });
    await s.correct(c, { amount: '33.00' });
    await s.a.sweep();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await idsOf(c)).toEqual([null, null]);
  });

  it('G6-47: `current` with another `externalId` drops the attempt it came from', async () => {
    const c = await corrected();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence, externalId: 'typed-2' });
    expect(await idsOf(c)).toEqual(['typed-2', null]);
  });

  it('G6-47: `current` of a value that has moved on is `409 RECORD_CHANGED`; voided and never held, it is `nothing`', async () => {
    const c = await s.company();
    const seen = (await s.row(c)).current_sequence;
    await s.correct(c, { amount: '20.00' });
    await s.refusedWith(s.answer(c, { answer: 'current', sequence: seen }), 409, 'RECORD_CHANGED');
    await s.correct(c, 'void');
    await s.a.sweep();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await s.row(c)).toMatchObject({ held_state: 'nothing', status: 'not_needed' });
    await s.booksHold(c, null, []);
  });

  it.each(['attempt then a late `refused`', 'a later accepted send'])('G6-47: `unchanged` on a flagged row after %s', async (history) => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, history === 'a later accepted send' ? ACCEPT : REFUSE);
    const update = (await s.attempts(c))[1]!.attempt_id;
    if (history === 'a later accepted send') {
      await s.answered(c, { answer: 'unchanged', attemptId: update });
      await s.sendAll(c, s.b);
      await answer();
      await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: update }), 409, 'ANSWER_NOT_OFFERED');
    } else {
      await s.answered(c, { answer: 'attempt', attemptId: update });
      await answer();
      await s.answered(c, { answer: 'unchanged', attemptId: update });
      expect(await s.row(c)).toMatchObject({ held_amount: '12.50', status: 'pending', needs_check: false });
    }
  });

  it.each(['a later send answered `attempt`', 'a later `current`'])('G6-47: `unchanged` is not offered after %s', async (history) => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, history === 'a later `current`' ? ACCEPT : REFUSE);
    const first = (await s.attempts(c))[1]!.attempt_id;
    if (history === 'a later `current`') {
      await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    } else {
      await s.answered(c, { answer: 'unchanged', attemptId: first });
      s.books.plan(c.reference, LOST);
      await s.sendAll(c, s.b);
      await s.answered(c, { answer: 'attempt', attemptId: (await s.attempts(c))[2]!.attempt_id });
    }
    await answer();
    expect((await s.row(c)).needs_check).toBe(true);
    const before = await s.row(c);
    await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: first }), 409, 'ANSWER_NOT_OFFERED');
    expect(await s.row(c)).toEqual(before);
  });

  it('G6-47: `unchanged` is not offered once a person typed a newer value over what that very send made', async () => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, REFUSE);
    const first = (await s.attempts(c))[1]!.attempt_id;
    await s.answered(c, { answer: 'attempt', attemptId: first });
    await s.correct(c, { amount: '31.00' });
    await s.b.sweep();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    // back to what the books held before that send: `unchanged` would call it `synced`
    await s.correct(c, { amount: '12.50' });
    await s.b.sweep();
    await answer();
    const before = await s.row(c);
    expect(before).toMatchObject({ needs_check: true, check_attempt_id: first, held_amount: '31.00', held_attempt_id: first });
    await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: first }), 409, 'ANSWER_NOT_OFFERED');
    expect(await s.row(c)).toEqual(before);
  });

  it.each(['refused', 'accepted'])('G6-47: `unchanged` while two sends are in question, the older one %s late', async (said) => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, said === 'refused' ? REFUSE : ACCEPT);
    const first = (await s.attempts(c))[1]!.attempt_id;
    await s.answered(c, { answer: 'unchanged', attemptId: first });
    s.books.plan(c.reference, LOST);
    await s.sendAll(c, s.b);
    const second = (await s.attempts(c))[2]!.attempt_id;
    // back to what was held before either: `unchanged` would call it `synced`
    await s.correct(c, { amount: '12.50' });
    await s.b.sweep();
    await answer();
    const before = await s.row(c);
    expect(before).toMatchObject({ needs_check: true, check_attempt_id: first, held_amount: '12.50' });
    await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: first }), 409, 'ANSWER_NOT_OFFERED');
    expect(await s.row(c)).toEqual(before);
    if (said === 'accepted') {
      await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: second }), 409, 'ANSWER_NOT_OFFERED');
      await s.answered(c, { answer: 'attempt', attemptId: first });
      expect(await s.row(c)).toMatchObject({ held_amount: '20.00', status: 'pending', needs_check: false });
    } else {
      // the older one never arrived, by its own answer: only the newer is in question
      await s.answered(c, { answer: 'unchanged', attemptId: second });
      expect(await s.row(c)).toMatchObject({ held_amount: '12.50', status: 'synced', needs_check: false });
    }
  });

  it('G6-47: `attempt` is not offered for a send refused and never accepted', async () => {
    const c = await s.company();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, REFUSE);
    await s.answered(c, { answer: 'nothing' });
    await s.sendAll(c, s.b);
    await answer();
    expect((await s.row(c)).needs_check).toBe(true);
    await s.refusedWith(s.answer(c, { answer: 'attempt', attemptId: (await s.attempts(c))[0]!.attempt_id }), 409, 'ANSWER_NOT_OFFERED');
  });

  it('G6-47: a repeat answers `200` and writes nothing; on a row flagged since, it is taken again and clears the flag', async () => {
    const c = await s.company();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, ACCEPT);
    const body = { answer: 'nothing' };
    const seen = await s.version(c);
    await s.answered(c, { ...body, version: seen });
    const entries = (await s.audit(c, 'accounting_sync_queued')).length + (await s.audit(c, 'accounting_sync_queue_changed')).length;
    const row = await s.row(c);
    await s.answered(c, { ...body, version: seen });
    expect(await s.row(c)).toEqual(row);
    expect((await s.audit(c, 'accounting_sync_queued')).length + (await s.audit(c, 'accounting_sync_queue_changed')).length).toBe(entries);
    await answer();
    expect((await s.row(c)).needs_check).toBe(true);
    await s.answered(c, body);
    expect(await s.row(c)).toMatchObject({ needs_check: false, status: 'pending' });
  });

  it('G6-47: an old `version` is `409 RECORD_CHANGED`, unless the answer is a repeat', async () => {
    const c = await unknownUpdate();
    const old = await s.version(c);
    await s.answered(c, { answer: 'attempt', attemptId: (await s.attempts(c))[1]!.attempt_id });
    const before = await s.row(c);
    await s.refusedWith(s.answer(c, { answer: 'nothing', version: old }), 409, 'RECORD_CHANGED');
    // a `current` that changes neither what is held nor the status is a repeat, old version or not
    await s.answered(c, { answer: 'current', sequence: before.current_sequence, version: old });
    expect(await s.row(c)).toEqual(before);
    s.books.delete(c.reference);
    const seen = await s.version(c);
    await s.answered(c, { answer: 'nothing', version: seen });
    const after = await s.row(c);
    await s.answered(c, { answer: 'nothing', version: seen });
    expect(await s.row(c)).toEqual(after);
  });

  it('G6-47: `externalId` where nothing is held afterwards is `400`', async () => {
    const c = await s.company();
    await s.correct(c, 'void');
    await s.a.sweep();
    const before = await s.row(c);
    expect((await s.answer(c, { answer: 'current', sequence: before.current_sequence, externalId: 'typed-3' })).status).toBe(400);
    expect(await s.row(c)).toEqual(before);
  });

  it('G6-47: `current`, `nothing` and `unchanged` need a note; a badly formed answer is `400` and changes nothing', async () => {
    const c = await unknownUpdate();
    const before = await s.row(c);
    const attemptId = (await s.attempts(c))[1]!.attempt_id;
    const version = await s.version(c);
    const note = 'Gate answer note';
    for (const body of [{ answer: 'nothing', version }, { answer: 'current', sequence: 1, version }, { answer: 'unchanged', attemptId },
      { answer: 'attempt' }, { answer: 'unchanged', note }, { answer: 'nothing', note }, { answer: 'current', sequence: 1, note },
      { answer: 'maybe', version, note }]) {
      expect([body, (await s.post(`/records/${c.record}/held`, c.t.c1, body)).status]).toEqual([body, 400]);
    }
    expect(await s.row(c)).toEqual(before);
  });
});

describe('G6-47 each dead end of 4.6', () => {
  it('a sent cost deleted in the other books: `nothing`, and it waits until asked, then there once', async () => {
    const c = await sent();
    s.books.delete(c.reference);
    await s.answered(c, { answer: 'nothing' });
    await s.a.send();
    await s.booksHold(c, null, ['create']);
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create', 'create']);
  });

  it('the same with `doNotSend` in automatic mode: it is not sent, and the exclusion has its own entry', async () => {
    const c = await s.company({ auto: true });
    await s.a.send();
    s.books.delete(c.reference);
    await s.answered(c, { answer: 'nothing', doNotSend: 'Gate exclusion reason' });
    await s.a.sweep();
    await s.a.send();
    await s.b.send();
    await s.booksHold(c, null, ['create']);
    expect(await s.audit(c, 'accounting_sync_excluded')).toHaveLength(1);
  });

  it('a cost typed into the other books by hand: `current`, nothing sent, also in automatic mode', async () => {
    const c = await s.company({ auto: true });
    s.books.type(c.reference, entryOf(c.w));
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    await s.a.sweep();
    await s.a.send();
    await s.booksHold(c, entryOf(c.w), []);
  });

  it('an update the adapter cannot do: done by hand, `current`', async () => {
    const c = await corrected();
    s.books.adapter.canUpdate = false;
    await s.sendAll(c);
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await s.row(c)).toMatchObject({ status: 'synced', held_amount: '20.00' });
  });

  it('the wrong start date: moved later, a never-attempted row before it is `not_needed` and nothing goes', async () => {
    const c = await s.company({ auto: true });
    await putSettings(s.g, c.t.c1, { sendFrom: day(-5) });
    const earlier = await cost(h, { w: c.w }, at(-3));
    await s.a.sweep();
    await putSettings(s.g, c.t.c1, { sendFrom: day(0) });
    await s.a.sweep();
    await s.a.send();
    expect(await s.row(c, earlier)).toMatchObject({ status: 'not_needed', failure_code: 'before_send_from' });
    await s.booksHold(c, null, [], earlier);
  });
});

describe('G6-47 undo "do not send"', () => {
  const exclusion = (c: Company) => ({ recordIds: [c.record], reason: 'Gate exclusion reason' });
  it.each(['P', 'Y', 'F', 'M', 'K', 'X'] as const)('G6-47: on %s: the flag off, `queued_at` now, nothing else moved', async (state) => {
    const { c } = await STATES[state]();
    expect((await s.post('/do-not-send', c.t.c1, exclusion(c))).status).toBe(200);
    const before = await s.row(c);
    const calls = s.books.calls.length;
    expect((await s.post('/send-again', c.t.c1, exclusion(c))).status).toBe(200);
    const after = await s.row(c);
    expect([after.excluded_at, after.status, after.send_request_id, after.attempt_count, after.failure_code])
      .toEqual([null, before.status, null, before.attempt_count, before.failure_code]);
    expect(after.queued_at.getTime()).toBeGreaterThan(before.queued_at.getTime());
    expect(s.books.calls).toHaveLength(calls);
  });

  it('G6-47: on C, excluded before the late answer came: the flag off, still to be answered', async () => {
    const c = await s.company();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, ACCEPT);
    await s.answered(c, { answer: 'nothing', doNotSend: 'Gate exclusion reason' });
    await answer();
    expect((await s.post('/send-again', c.t.c1, exclusion(c))).status).toBe(200);
    expect(await s.row(c)).toMatchObject({ excluded_at: null, needs_check: true, status: 'needs_attention' });
    await s.sendAll(c);
    await s.booksHold(c, entryOf(c.w), ['create']);
  });
});

describe('G6-47 the provider replaced with a correction of a held row waiting', () => {
  async function replaced() {
    const c = await corrected();
    expect((await s.post('/providers/simulated/disable', c.t.c1)).status).toBe(200);
    await s.rows(`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', true, $2, now())`, [c.id, c.w.ceo.userId]);
    expect((await s.post('/providers/xero/default', c.t.c1)).status).toBe(200);
    expect((await s.row(c)).provider).toBe('simulated');
    return c;
  }
  it('entered there by hand: `current`, on the old one', async () => {
    const c = await replaced();
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    expect(await s.row(c)).toMatchObject({ provider: 'simulated', status: 'synced', held_amount: '20.00' });
  });
  it('deleted there: `nothing`, and it goes to the new one', async () => {
    const c = await replaced();
    s.books.delete(c.reference);
    await s.answered(c, { answer: 'nothing' });
    expect(await s.row(c)).toMatchObject({ provider: 'xero', status: 'pending', held_state: 'nothing' });
    await s.a.send();
    await s.booksHold(c, null, ['create']);
  });
});

describe('G6-49 an unknown `update` or `void` that did not arrive', () => {
  it.each(['update', 'void'])('G6-49: `%s` answered `unchanged`: held stays, sent again as the same operation, no second entry', async (operation) => {
    const c = await sent();
    await s.correct(c, operation === 'void' ? 'void' : { amount: '20.00' });
    await s.a.sweep();
    await unknownUpdate(c);
    await s.answered(c, { answer: 'unchanged', attemptId: (await s.attempts(c))[1]!.attempt_id });
    expect(await s.row(c)).toMatchObject({ held_state: 'present', held_amount: '12.50', status: 'pending' });
    await s.sendAll(c);
    await s.booksHold(c, operation === 'void' ? null : entryOf(c.w, { amount: '20.00' }), ['create', operation, operation]);
  });

  it('G6-49: the same on a flagged row whose late answer says it never arrived', async () => {
    const c = await corrected();
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, REFUSE);
    const update = (await s.attempts(c))[1]!.attempt_id;
    await s.answered(c, { answer: 'attempt', attemptId: update });
    await answer();
    await s.answered(c, { answer: 'unchanged', attemptId: update });
    await s.sendAll(c, s.b);
    await s.booksHold(c, entryOf(c.w, { amount: '20.00' }), ['create', 'update', 'update']);
  });

  it('G6-49: `unchanged` on an unknown `create` is `409 ANSWER_NOT_OFFERED`', async () => {
    const c = await s.company();
    s.books.plan(c.reference, LOST);
    await s.sendAll(c);
    await s.refusedWith(s.answer(c, { answer: 'unchanged', attemptId: (await s.attempts(c))[0]!.attempt_id }), 409, 'ANSWER_NOT_OFFERED');
  });

  it('G6-49: an `update` of an entry typed by hand is `cannot_correct`, with no call', async () => {
    const c = await s.company();
    s.books.type(c.reference, entryOf(c.w));
    await s.answered(c, { answer: 'current', sequence: (await s.row(c)).current_sequence });
    await s.correct(c, { amount: '20.00' });
    await s.a.sweep();
    await s.sendAll(c);
    expect(await s.row(c)).toMatchObject({ status: 'needs_attention', failure_code: 'cannot_correct' });
    await s.booksHold(c, entryOf(c.w), []);
  });
});

describe('G6-23 the default changes with rows in every kind of state', () => {
  it('G6-23: only rows holding nothing and settled move; held, unsettled and flagged stay', async () => {
    const c = await s.company();
    const flagged = c.record;
    await s.ask(c);
    const answer = await s.unknownWithAnswerPending(c, ACCEPT);
    await s.answered(c, { answer: 'nothing' });
    await answer();
    const more = async () => (await s.expense(c)).record;
    const [held, unsettled, failed] = [await more(), await more(), await more()];
    await s.a.sweep();
    s.books.plan(`ledger:${unsettled}`, LOST);
    s.books.plan(`ledger:${failed}`, REFUSE);
    await s.ask(c, { recordIds: [held, unsettled, failed] });
    await s.a.send();
    const waiting = await more();
    await s.a.sweep();
    await s.rows(`INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', true, $2, $3)`, [c.id, c.w.ceo.userId, at(0)]);
    expect((await s.post('/providers/xero/default', c.t.c1)).status).toBe(200);
    const on = async (record: string) => (await s.row(c, record)).provider;
    expect([await on(flagged), await on(held), await on(unsettled), await on(failed), await on(waiting)])
      .toEqual(['simulated', 'simulated', 'simulated', 'xero', 'xero']);
    const calls = s.books.calls.length;
    await s.a.send();
    expect(s.books.calls).toHaveLength(calls);
  });
});
