/**
 * G4-13 and G4-119: a shift end that cannot make its timesheet. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.8
 * and 9.3. Jobs M1b and M1c.
 *
 * The failures are constraints the owner adds, scoped to this file's company, so that PostgreSQL's own DETAIL holds the
 * whole refused row, rate included: a revoked privilege would give an error with nothing to leak.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { at, reviewGate, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';
import { reviewState, submissionsOf } from '../../support/phase4/seeds.ts';
import { operationalState } from '../../support/phase3/part-1.ts';
import { close, hand, mark, stored, worker } from '../../support/phase3/shifts.ts';

const RATE = '7391.17';
/** 5400 seconds at that rate: 11086.755, rounded up. */
const GROSS = '11086.76';
// The shorter value also catches the unrounded 11086.755 and a float's 11086.7549...
const MARKERS = [RATE, '11086.7'];
/** Free text of the requests: a failed end repeats none of it. */
const NOTE = 'GATE-NOTE-61f3';
const DEVICE = 'GATE-DEVICE-61f3';
const REASON = 'GATE-REASON-61f3';

let h: Harness;
let g: Gate;
let s: Scene;
let t: { pm1: string; worker1: string };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await reviewGate(h);
  s = await seedScene(h, { rate1: RATE });
  const [pm1, worker1] = await signIn(g, [s.pm1, s.worker1]);
  t = { pm1: pm1!, worker1: worker1! };
});
afterAll(async () => {
  await h?.close();
});

async function broken<T>(table: string, predicate: string, work: () => Promise<T>): Promise<T> {
  await h.ownerQuery(`ALTER TABLE ${table} ADD CONSTRAINT gate_forced_failure CHECK (${predicate}) NOT VALID`);
  try {
    return await work();
  } finally {
    await h.ownerQuery(`ALTER TABLE ${table} DROP CONSTRAINT gate_forced_failure`);
  }
}
const mine = () => `company_id <> '${s.companyId}'::uuid`;

/** A failure at COMMIT, whose DETAIL holds the three rows of the timesheet. */
async function brokenAtCommit<T>(work: () => Promise<T>): Promise<T> {
  await h.ownerQuery(`
    CREATE FUNCTION public.gate_commit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'gate commit failure' USING ERRCODE = '23514', DETAIL = (
        SELECT row_to_json(p)::text || row_to_json(t)::text || row_to_json(x)::text
          FROM review.timesheet_pricing p
          JOIN review.timesheet_submissions t USING (company_id, submission_id)
          JOIN review.submissions x USING (company_id, submission_id)
         WHERE p.submission_id = NEW.submission_id);
    END $$`);
  try {
    await h.ownerQuery(`CREATE CONSTRAINT TRIGGER gate_commit_failure AFTER INSERT ON review.timesheet_pricing
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.company_id = '${s.companyId}'::uuid)
      EXECUTE FUNCTION public.gate_commit_failure()`);
    return await work();
  } finally {
    await h.ownerQuery('DROP FUNCTION public.gate_commit_failure() CASCADE');
  }
}

let slot = 0;
const stretch = () => {
  const from = (slot += 1) * 10_000;
  return { startedAt: at(s, from), endedAt: at(s, from + 5400) };
};

interface Path {
  readonly shiftId: string;
  /** The request that ends the shift, sent again as it is by a retry. */
  send(): PromiseLike<{ status: number; body: any; text: string }>;
  /** True when a shift is in progress before the end. */
  readonly open: boolean;
  /** The free text sent on the way. */
  readonly marks: readonly string[];
}

const PATHS: Record<string, () => Promise<Path>> = {
  'shift end': async () => {
    const { startedAt, endedAt } = stretch();
    const shiftId = randomUUID();
    expect((await worker.start(g, t.worker1, { shiftId, jobId: s.j1, startedAt, deviceId: DEVICE, offlineQueued: false })).status).toBeLessThan(300);
    const body = { endedAt, breakMinutes: 0, notes: NOTE, deviceId: DEVICE, offlineQueued: false };
    return { shiftId, open: true, marks: [NOTE, DEVICE], send: () => worker.end(g, t.worker1, shiftId, body) };
  },
  'completed record': async () => {
    const body = { shiftId: randomUUID(), jobId: s.j1, ...stretch(), breakMinutes: 0, notes: NOTE, deviceId: DEVICE, offlineQueued: false };
    return { shiftId: body.shiftId, open: false, marks: [NOTE, DEVICE], send: () => worker.start(g, t.worker1, body) };
  },
  'hand entry': async () => {
    const body = { shiftId: randomUUID(), workerId: s.worker1.userId, ...stretch(), breakMinutes: 0, notes: NOTE, reason: REASON };
    return { shiftId: body.shiftId, open: false, marks: [NOTE, REASON], send: () => hand(g, t.pm1, s.j1, body) };
  },
  'PM close': async () => {
    const { startedAt, endedAt } = stretch();
    const shiftId = randomUUID();
    expect((await worker.start(g, t.worker1, { shiftId, jobId: s.j1, startedAt, deviceId: DEVICE, offlineQueued: false })).status).toBeLessThan(300);
    const body = { endedAt, breakMinutes: 0, reason: REASON };
    return { shiftId, open: true, marks: [DEVICE, REASON], send: () => close(g, t.pm1, s.j1, shiftId, body) };
  },
};

const state = async () => ({ operational: await operationalState(h, s.companyId), review: await reviewState(h, s.companyId) });

/** Nothing stored by the failed end; the same request afterwards is stored once. */
async function failsThenStores(path: Path, table: string, predicate: string): Promise<void> {
  const before = await state();
  await broken(table, predicate, async () => {
    const res = await path.send();
    expect([table, res.status]).toEqual([table, 500]);
  });
  expect(await state()).toEqual(before);
  const shift = await stored(h, 'shifts', s.companyId, path.shiftId);
  if (path.open) expect([shift?.status, shift?.ended_at]).toEqual(['in_progress', null]);
  else expect(shift).toBeUndefined();

  await retryStoresOnce(path);
}

/** The same request, unbroken, sent twice: one shift, one submission with its price, one of each record. */
async function retryStoresOnce(path: Path) {
  const trail = await mark(h, s.companyId);
  const retry = await path.send();
  expect([retry.status < 300, retry.body?.error]).toEqual([true, undefined]);
  expect((await path.send()).status).toBeLessThan(300);
  expect((await stored(h, 'shifts', s.companyId, path.shiftId))?.status).toBe('ended');
  const made = await submissionsOf(h, s.companyId, path.shiftId);
  expect([made.length, made[0]?.timesheet !== null, made[0]?.pricing !== null]).toEqual([1, true, true]);
  const audit = (await trail.audit()).map((e) => e.entry_type);
  for (const type of ['shift_ended_timesheet_created', 'timesheet_pending_review', 'submission_pending_review']) {
    expect([type, audit.filter((a) => a === type).length]).toEqual([type, 1]);
  }
  expect((await trail.events()).filter((e) => e.event_type === 'TimesheetSubmitted').length).toBe(1);
  return { audit: await trail.audit(), priced: made[0]! };
}

describe('G4-13 a failed insert does not end the shift', () => {
  const CASES: Array<[string, string]> = ['submissions', 'timesheet_submissions', 'timesheet_pricing'].flatMap((table) =>
    ['shift end', 'PM close'].map((path): [string, string] => [table, path]),
  );

  it.each(CASES)('G4-13: review.%s refusing the row during a %s leaves the shift in progress, and the retry stores it once', async (table, path) => {
    await failsThenStores(await PATHS[path]!(), `review.${table}`, mine());
  });
});

describe('G4-13 a failure after the port returned', () => {
  it.each(['shift end', 'PM close', 'completed record', 'hand entry'])(
    'G4-13: the audit entry written after the timesheet fails during a %s: everything rolls back',
    async (path) => {
      await failsThenStores(await PATHS[path]!(), 'audit.audit_entries', `${mine()} OR entry_type <> 'shift_ended_timesheet_created'`);
    },
  );
});

describe('G4-119 no rate, value or free text leaves a failed shift end', () => {
  type Failure = <T>(work: () => Promise<T>) => Promise<T>;
  const refusing = (table: string, predicate: () => string): Failure => (work) => broken(table, predicate(), work);
  const FAILURES: Array<[string, Failure]> = [
    ['the hours insert', refusing('review.timesheet_submissions', mine)],
    ['the pricing insert', refusing('review.timesheet_pricing', mine)],
    ['the audit write', refusing('audit.audit_entries', () => `${mine()} OR entry_type <> 'timesheet_pending_review'`)],
    ['the event write', refusing('intelligence.event_outbox', () => `${mine()} OR event_type <> 'TimesheetSubmitted'`)],
    ['the commit', brokenAtCommit],
  ];
  const CASES = Object.keys(PATHS).flatMap((path) => FAILURES.map(([failure, fail]) => [path, failure, fail] as const));
  const SECRETS = [...MARKERS, NOTE, DEVICE, REASON];
  const holding = (texts: readonly string[]) => texts.filter((text) => SECRETS.some((m) => text.includes(m)));

  it.each(CASES)('G4-119: %s with %s failing stores nothing, and no answer or log holds the rate, the value or the free text', async (path, _failure, fail) => {
    const made = await PATHS[path]!();
    const before = await state();
    const from = h.logs.everything().length;
    const res = await fail(async () => made.send());
    expect(res.status).toBe(500);
    expect(await state()).toEqual(before);
    // Counts, never the text: a failure must not print what it found.
    expect([holding([res.text]).length, holding(h.logs.everything().slice(from)).length]).toEqual([0, 0]);

    // The control: the same request, unbroken, stores the rate and the free text, so the sweep has what to find.
    const { audit, priced } = await retryStoresOnce(made);
    expect(holding(audit.map((e) => JSON.stringify(e.new_value))).length).toBeGreaterThan(0);
    expect([priced.rate, priced.gross]).toEqual([RATE, GROSS]);
    const kept = JSON.stringify([await stored(h, 'shifts', s.companyId, made.shiftId), priced.header, priced.timesheet, audit]);
    expect(made.marks.filter((m) => !kept.includes(m))).toEqual([]);
  });

  it.each([GROSS, NOTE])('G4-119: the control for the logs: a line that holds %s is found', (marker) => {
    const from = h.logs.everything().length;
    h.logger.info({ gate: marker }, 'gate control line');
    expect(holding(h.logs.everything().slice(from)).length).toBe(1);
  });
});
