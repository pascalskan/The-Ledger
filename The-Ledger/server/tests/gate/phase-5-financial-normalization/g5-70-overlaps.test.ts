/**
 * Phase 5 gate, part 5.4: hours put back beside the same hours (G5-70, 72; 4.7). The second entry is typed by hand
 * through Phase 3's route. In every race the two commands are two users': one user's would queue at that user's row.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { pollUntil } from '../../support/latch.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { again } from '../../support/phase2/users-api.ts';
import { call } from '../../support/phase3/api.ts';
import { exportBody, ukDay } from '../../support/phase5/payroll.ts';
import { at } from '../../support/phase4/app.ts';
import { post } from '../../support/phase4/intake.ts';
import { hand, seedShift } from '../../support/phase3/shifts.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { started } from '../../support/phase4a/races.ts';
import { approval, approved, company5, gate5, recordsOf, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { approve, asked, approvedRequest, correctedByRoute, requestDetail } from '../../support/phase5/corrections.ts';
import { approvedHours } from '../../support/phase5/figures.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';

let h: Harness;
let g: Gate5;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

const TWO_HOURS = { workedSeconds: 7200, billableSeconds: 7200 };
const START = 100_000;

interface Entry {
  readonly submissionId: string;
  readonly recordId: string;
}
const span = (w: World, from: number, to: number) => ({ startedAt: at(w, START + from), endedAt: at(w, START + to) });

async function shiftAt(w: World, from: number, to: number, job: 'j1' | 'j2' = 'j1', who: 'w1' | 'w2' = 'w1') {
  const workerId = who === 'w1' ? w.worker1.userId : w.worker2.userId;
  const assignmentId = w.assignments[`${who}${job}` as keyof World['assignments']]!;
  const made = { companyId: w.companyId, jobId: w[job], workerId, assignmentId, ...span(w, from, to) };
  return { ...made, shiftId: await seedShift(h, made) };
}
/** Hours a worker's device recorded, approved by `token`. */
async function seeded(w: World, token: string, from: number, to: number, job: 'j1' | 'j2' = 'j1', who: 'w1' | 'w2' = 'w1'): Promise<Entry> {
  const made = await approvedHours(h, g, w, token, { shift: await shiftAt(w, from, to, job, who), rate: '10.00', gross: ((to - from) / 360).toFixed(2) });
  return { submissionId: made.submissionId, recordId: made.record.record_id };
}
/** Hours typed in by `token` (Phase 3's hand entry), waiting. */
async function typed(w: World, token: string, from: number, to: number, job: 'j1' | 'j2' = 'j2'): Promise<string> {
  const shiftId = randomUUID();
  const res = await hand(g.gate, token, w[job], {
    shiftId, workerId: w.worker1.userId, ...span(w, from, to), breakMinutes: 0, reason: 'Gate hand reason',
  });
  expect([res.status, res.body?.error?.code]).toEqual([201, undefined]);
  const found = await h.ownerQuery<{ submission_id: string }>('SELECT submission_id FROM review.submissions WHERE company_id = $1 AND shift_id = $2', [w.companyId, shiftId]);
  return found.rows[0]!.submission_id;
}
async function approvedTyped(w: World, by: string, approver: string, names: string[], from = 3600, to = 10_800): Promise<Entry> {
  const submissionId = await typed(w, by, from, to);
  await approved(g, approver, 'timesheets', submissionId, { confirmedOverlaps: names });
  return { submissionId, recordId: (await recordsOf(h, submissionId))[0]!.record_id };
}
const voided = (t: Tokens, entry: Entry) => correctedByRoute(g, t.c1, t.c1, entry.recordId, 'void');
const reinstate = async (t: Tokens, entry: Entry, by = t.c1) => (await asked(g, by, entry.recordId, TWO_HOURS)).requestId;
const detail = async (token: string, requestId: string) => (await requestDetail(g, token, requestId)).body.data;
const outcome = (res: any) => [res.status, res.body?.error?.code];
const audited = async (w: World, requestId: string) =>
  (await h.ownerQuery<Record<string, any>>(
    `SELECT * FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'correction_approved'
      AND (new_value::text LIKE '%' || $2 || '%' OR metadata::text LIKE '%' || $2 || '%' OR source_object_id::text = $2)`,
    [w.companyId, requestId],
  )).rows;
const said = (rows: Record<string, any>[]) => JSON.stringify(rows);

/** A voided, then the same hours typed by P2 on the other job and approved naming A. */
async function pair(w: World, t: Tokens) {
  const a = await seeded(w, t.c2, 0, 7200);
  await voided(t, a);
  const b = await approvedTyped(w, t.p2, t.c2, [a.submissionId]);
  return { a, b };
}

describe('G5-70 hours put back beside the same hours', () => {
  it('G5-70: the CEO is shown the other entry, the manager is not; approval must name it, and the audit holds the name', async () => {
    const { w, t } = await company5(h);
    const { a, b } = await pair(w, t);
    const requestId = await reinstate(t, a);
    const shown = await detail(t.c1, requestId);
    expect([shown.overlapsToConfirm, shown.overlaps.map((o: any) => o.submissionId), shown.confirmedOwnEntry]).toEqual([true, [b.submissionId], false]);
    const theirs = await detail(t.p1, requestId);
    expect(theirs).not.toHaveProperty('overlaps');
    expect(theirs).not.toHaveProperty('confirmedOwnEntry');

    const bare = await approve(g, t.c1, requestId);
    expect(outcome(bare)).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    expect(bare.body.error.details.records.map((r: any) => r.submissionId)).toEqual([b.submissionId]);
    expect(outcome(await approve(g, t.c1, requestId, { confirmedOverlaps: [randomUUID()] }))).toEqual([400, 'VALIDATION_ERROR']);
    expect((await recordsOf(h, a.submissionId))[0]!.status).toBe('voided');
    await approvedRequest(g, t.c1, requestId, { confirmedOverlaps: [b.submissionId] });
    expect(said(await audited(w, requestId))).toContain(b.submissionId);
  });

  it.each(['B voided', 'a shift that only touches', 'another worker’s shift', 'an entry not voided'])(
    'G5-70: %s: approved with no name', async (kind) => {
      const { w, t } = await company5(h);
      const a = await seeded(w, t.c2, 0, 7200);
      if (kind !== 'an entry not voided') await voided(t, a);
      if (kind === 'B voided') await voided(t, await approvedTyped(w, t.p2, t.c2, [a.submissionId]));
      if (kind === 'a shift that only touches') await seeded(w, t.c2, 7200, 14_400, 'j2');
      if (kind === 'another worker’s shift') await seeded(w, t.c2, 0, 7200, 'j1', 'w2');
      if (kind === 'an entry not voided') await approvedTyped(w, t.p2, t.c2, [a.submissionId]);
      const values = kind === 'an entry not voided' ? { workedSeconds: 3600, billableSeconds: 3600 } : TWO_HOURS;
      const requestId = (await asked(g, t.c1, a.recordId, values)).requestId;
      await approvedRequest(g, t.c1, requestId);
    });

  it('G5-70: a request has no start or end, and a change of hours leaves both as they were', async () => {
    const { w, t } = await company5(h);
    const { a, b } = await pair(w, t);
    for (const field of ['startedAt', 'endedAt']) {
      const res = await call(g.gate, 'post', `/financial/records/${a.recordId}/correction-requests`, t.c1, {
        requestId: randomUUID(), kind: 'adjustment', reason: 'Gate reason', baseSequence: 1, ...TWO_HOURS, [field]: at(w, START),
      });
      expect([field, ...outcome(res)]).toEqual([field, 400, 'VALIDATION_ERROR']);
    }
    expect((await h.ownerQuery('SELECT 1 FROM financial.correction_requests WHERE company_id = $1 AND record_id = $2', [w.companyId, a.recordId])).rowCount).toBe(1);
    const times = async () => (await recordsOf(h, a.submissionId))[0]!.entry;
    const before = await times();
    const requestId = (await asked(g, t.c1, a.recordId, { workedSeconds: 3600, billableSeconds: 3600 })).requestId;
    await approvedRequest(g, t.c1, requestId, { confirmedOverlaps: [b.submissionId] });
    const after = await times();
    expect([after.started_at, after.ended_at]).toEqual([before.started_at, before.ended_at]);
    const again = (await asked(g, t.c1, a.recordId, TWO_HOURS)).requestId;
    expect((await detail(t.c1, again)).overlaps.map((o: any) => o.submissionId)).toEqual([b.submissionId]);
  });
  it('G5-70: B already exported: A’s reinstatement still has to name it', async () => {
    const { w, t } = await company5(h);
    const { a, b } = await pair(w, t);
    const body = await exportBody(g, t.c1, ukDay(0));
    expect((await call(g.gate, 'post', '/financial/payroll/exports', t.c1, { ...body, ...again(g.gate) })).status).toBe(201);
    g.gate.clock.advanceSteps();
    const refused = await approve(g, t.c1, await reinstate(t, a));
    expect(outcome(refused)).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    expect(refused.body.error.details.records.map((r: any) => r.submissionId)).toEqual([b.submissionId]);
  });
});

const KEY = 4_004_002;
/** The first insert into `table` matching `when` waits on a lock the test holds, after everything before it. */
async function pauseBefore(table: string, when: string) {
  await h.ownerQuery(
    `CREATE OR REPLACE FUNCTION financial.gate_pause() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
     BEGIN PERFORM pg_catalog.pg_advisory_xact_lock_shared(${KEY}); RETURN NEW; END $$`,
  );
  await h.ownerQuery(`CREATE TRIGGER aaa_gate_pause BEFORE INSERT ON ${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION financial.gate_pause()`);
  const held = await holdRowLock(h, `SELECT pg_advisory_xact_lock(${KEY})`);
  return async () => {
    await held.release();
    await h.ownerQuery(`DROP TRIGGER aaa_gate_pause ON ${table}`);
    await h.ownerQuery('DROP FUNCTION financial.gate_pause()');
  };
}
/** A backend that holds our pause, i.e. waits for KEY. */
const PAUSED = `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid = 0 AND objid = ${KEY}`;
/** True once another backend waits on an advisory lock which the paused one holds; false if `second` answers first. */
async function seenWaiting(second: { settled: () => boolean }): Promise<boolean> {
  let seen = false;
  await pollUntil(async () => {
    const found = await h.ownerQuery(
      `SELECT 1 FROM pg_locks l WHERE l.locktype = 'advisory' AND NOT l.granted AND NOT (l.classid = 0 AND l.objid = ${KEY})
         AND pg_blocking_pids(l.pid) && ARRAY(${PAUSED})`,
    );
    seen = (found.rowCount ?? 0) > 0;
    return seen || second.settled();
  }, { label: 'the second command waits or answers' });
  return seen;
}
/** `first` is held before its commit; `second` is sent and must be seen waiting on the worker's time. */
async function race(table: string, when: string, first: () => PromiseLike<any>, second: () => PromiseLike<any>) {
  const release = await pauseBefore(table, when);
  let one: ReturnType<typeof started<any>>;
  let two: ReturnType<typeof started<any>>;
  try {
    one = started(first());
    await pollUntil(async () => ((await h.ownerQuery(PAUSED)).rowCount ?? 0) > 0, { label: 'the first command is held' });
    two = started(second());
    expect(await seenWaiting(two)).toBe(true);
  } finally {
    await release();
  }
  return [await one.answer, await two.answer];
}

describe('G5-70 (L) two at once', () => {
  it('G5-70 (L): two voided entries put back by two CEOs: the second waits, then must name the first', async () => {
    const { w, t } = await company5(h);
    const a = await seeded(w, t.c2, 0, 7200);
    const b = await approvedTyped(w, t.p2, t.c2, [a.submissionId]);
    await voided(t, a);
    await voided(t, b);
    const [first, second] = [await reinstate(t, a), await reinstate(t, b)];
    const [one, two] = await race(
      'financial.correction_records', `NEW.record_id = '${a.recordId}'`,
      () => approve(g, t.c1, first), () => approve(g, t.c2, second),
    );
    expect(outcome(one)).toEqual([200, undefined]);
    expect(outcome(two)).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    expect(two.body.error.details.records.map((r: any) => r.submissionId)).toEqual([a.submissionId]);
  });

  it('G5-70 (L): the second entry being approved while the first is put back: the reinstatement waits, then must name it', async () => {
    const { w, t } = await company5(h);
    const a = await seeded(w, t.c2, 0, 7200);
    await voided(t, a);
    const submissionId = await typed(w, t.p2, 3600, 10_800);
    const requestId = await reinstate(t, a);
    const reviewToken = (await post(g.gate, t.c2, `/timesheets/${submissionId}/open`)).body.data.reviewToken;
    const [one, two] = await race(
      'financial.records', `NEW.submission_id = '${submissionId}'`,
      () => post(g.gate, t.c2, `/timesheets/${submissionId}/approve`, { reviewToken, confirmedOverlaps: [a.submissionId] }),
      () => approve(g, t.c1, requestId),
    );
    expect(outcome(one)).toEqual([200, undefined]);
    expect(outcome(two)).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    expect(two.body.error.details.records.map((r: any) => r.submissionId)).toEqual([submissionId]);
  });
});

describe('G5-72 the CEO’s own typing', () => {
  it.each([['B', 'c1', true], ['B', 'c2', false], ['A', 'c1', true], ['A', 'c2', false]] as const)(
    'G5-72: C1 typed %s, %s reads and approves: `confirmedOwnEntry` %s in the detail, the answer and the audit; the repeat `null`',
    async (which, reader, own) => {
      const { w, t } = await company5(h);
      let a: Entry;
      let b: Entry;
      if (which === 'B') {
        a = await seeded(w, t.c2, 0, 7200);
        await voided(t, a);
        b = await approvedTyped(w, t.c1, t.c2, [a.submissionId]);
      } else {
        const submissionId = await typed(w, t.c1, 0, 7200, 'j1');
        await approved(g, t.c2, 'timesheets', submissionId);
        a = { submissionId, recordId: (await recordsOf(h, submissionId))[0]!.record_id };
        await voided(t, a);
        b = await approvedTyped(w, t.p2, t.c2, [a.submissionId]);
      }
      const token = t[reader];
      const requestId = await reinstate(t, a);
      expect((await detail(token, requestId)).confirmedOwnEntry).toBe(own);
      const done = await approvedRequest(g, token, requestId, { confirmedOverlaps: [b.submissionId] });
      expect(done.confirmedOwnEntry).toBe(own);
      expect(said(await audited(w, requestId))).toMatch(new RegExp(`"confirmedOwnEntry":\\s*${own}`));
      const repeat = await approve(g, token, requestId, { confirmedOverlaps: [b.submissionId] });
      expect([repeat.status, repeat.body.data.confirmedOwnEntry]).toEqual([200, null]);
    });
});
