/**
 * G4-71, and the advisory halves of G4-59 to 62, 91 and 129: priorities (Q4-09) and analytics (Q4-10). Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 4.14, 5.5, 6.2 and 6.3. Job M4b.
 *
 * Section 6.3 names the fields of both answers and puts `advisory: true` at the top of each.
 *
 * Red under: a worker let in, a PM shown another's jobs, a write, an amount or a verdict in the advice (71); a writing
 * repository imported (59); a page out of the queue's order or a row twice (60); a query or field taken (62); a band,
 * reason or check of 6.3 wrong or a bound off; a decision of another, of a job since passed on, withdrawn or older than 30
 * days counted, or late hours in the median (129, Q4-10); an archived person's row dropped (91).
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { returnUser } from '../../support/phase4/people.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { world, type World } from '../../support/phase4/closure.ts';
import { bulkExpenses, file, get, jobIn, post, refusal, sent, still, type Body } from '../../support/phase4/intake.ts';
import {
  ownDate, queue, reject, reviewBench, sentExpense, sentReport, timesheet, withdraw, type Bench,
} from '../../support/phase4/review.ts';
import { committed, insertRow } from '../../support/phase4/seeds.ts';

let h: Harness;
let app: Bench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const PRIORITIES = '/advisory/priorities';
const ANALYTICS = '/advisory/analytics';
const priorities = async (token: string, query = ''): Promise<any[]> => sent(await get(app.gate, token, `${PRIORITIES}${query}`), 200);
const analytics = async (token: string): Promise<any> => sent(await get(app.gate, token, ANALYTICS), 200);
const of = async (token: string, id: string) => (await priorities(token)).find((row) => row.submissionId === id);
const ids = (rows: any[]) => rows.map((row) => row.submissionId);
const DAY = 86_400;
/** One expense of worker1 on a job of its own, so that no other cost stands beside it, sent `age` seconds ago. */
async function aged(w: World, age: number): Promise<string> {
  const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
  return (await bulkExpenses(h, w.s, { jobId, by: w.s.worker1.userId, n: 1, age }))[0]!;
}
/** An expense sent through the route, on a job of its own. */
async function fresh(w: World, more: Body = {}): Promise<string> {
  const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
  return sentExpense(app, w.w1, jobId, more);
}

describe('G4-71 the advisory routes', () => {
  it('G4-71: a worker is 403 and each PM sees their own jobs; reading changes nothing; no amount and no verdict', async () => {
    const w = await world(h);
    const mine = await sentExpense(app, w.w1, w.s.j1, { amount: '7391.17' });
    const theirs = await sentExpense(app, w.w1, w.s.j2, { amount: '23.00' });
    const sheet = await timesheet(h, w.s, { pricing: { rate: '7391.17', gross_value: '7391.17' } });
    await still(h, w.s.companyId, async () => {
      for (const path of [PRIORITIES, ANALYTICS]) {
        refusal(await get(app.gate, w.w1, path), 'FORBIDDEN');
        for (const token of [w.c, w.p1, w.p2]) {
          const res = await get(app.gate, token, path);
          const text = JSON.stringify(res.body);
          expect([res.status, res.body.advisory], path).toEqual([200, true]);
          for (const money of ['7391.17', '"amount"', '"rate"', '"grossValue"', 'GBP']) expect(text, path).not.toContain(money);
        }
      }
      expect(ids(await priorities(w.p1)).sort()).toEqual([mine, sheet.id].sort());
      expect(ids(await priorities(w.p2))).toEqual([theirs]);
      expect(ids(await priorities(w.c)).sort()).toEqual([mine, theirs, sheet.id].sort());
      for (const row of await priorities(w.c)) expect(JSON.stringify(row.checks)).not.toMatch(/approv|reject/i);
      expect([(await analytics(w.p1)).pending, (await analytics(w.p2)).pending, (await analytics(w.c)).pending]).toEqual([
        { timesheet: 1, report: 0, expense: 1 }, { timesheet: 0, report: 0, expense: 1 }, { timesheet: 1, report: 0, expense: 2 },
      ]);
    });
  });

  it('G4-62: neither route takes a field in its query', async () => {
    const w = await world(h);
    for (const field of ['status', 'decidedBy', 'approvedBy', 'requiresCeo', 'rate']) {
      refusal(await get(app.gate, w.c, `${ANALYTICS}?${field}=x`), 'VALIDATION_ERROR');
      refusal(await get(app.gate, w.c, `${PRIORITIES}?${field}=x`), 'VALIDATION_ERROR');
    }
  });

  it('G4-59: the advisory code imports nothing of the storage layer and no command', () => {
    const root = fileURLToPath(new URL('../../../modules/review_centre', import.meta.url));
    const files = (readdirSync(root, { recursive: true }) as string[])
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => /advisory|priorit|analytic/.test(name) && name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.startsWith('api/') && !name.startsWith('infrastructure/'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const imports = [...readFileSync(join(root, name), 'utf8').matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      expect(imports.filter((path) => /infrastructure|commands|approval(?!-effects)|submit-|correction|withdraw|issue-service/.test(path)), name).toEqual([]);
    }
  });
});

describe('G4-71 the advice of section 6.3', () => {
  it('G4-71: waiting more than 2 days is `medium`, more than 5 `high`, each with its reason; a minute under is the band below', async () => {
    const w = await world(h);
    const [young, two, almostFive, five] = [await aged(w, 2 * DAY - 60), await aged(w, 2 * DAY + 60), await aged(w, 5 * DAY - 60), await aged(w, 5 * DAY + 60)];
    const rows = await priorities(w.c);
    const at = (id: string) => rows.find((row) => row.submissionId === id);
    expect([at(young), at(two), at(almostFive)].map((r) => [r.band, r.reasons, r.checks])).toEqual([
      ['low', [], []], ['medium', ['waiting_over_2_days'], []], ['medium', ['waiting_over_2_days'], []],
    ]);
    expect([at(five).band, at(five).reasons]).toEqual(['high', ['waiting_over_5_days']]);
  });

  it('G4-71: a cost the CEO must decide, one above 25.00 with no receipt, and a second CEO-sized cost beside a rejected one', async () => {
    const w = await world(h);
    const billable = await fresh(w, { billableToClient: true });
    const bare = await fresh(w, { amount: '30.00' });
    const receipt = file(100, 'image/jpeg');
    const declared = await fresh(w, { amount: '30.00', receipt });
    const { jobId } = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
    const dear = await sentExpense(app, w.w1, jobId, { amount: '600.00' });
    sent(await reject(app, w.c, 'expenses', dear), 200);
    const again = await sentExpense(app, w.w1, jobId, { amount: '20.00' });
    const rows = await priorities(w.c);
    const at = (id: string) => rows.find((row) => row.submissionId === id);
    expect([at(billable).band, at(billable).reasons, at(billable).checks]).toEqual(['high', ['requires_ceo'], []]);
    for (const id of [bare, declared]) expect([at(id).band, at(id).reasons, at(id).checks]).toEqual(['high', ['receipt_missing'], ['receipt']]);
    expect([at(again).band, at(again).reasons, at(again).checks]).toEqual(['high', ['uncorrected_ceo_expense'], ['related_expenses']]);
  });

  it('G4-71: two costs of one day are `low` with `related_expenses`; a report with a missing photo is `low` with `photos`', async () => {
    const w = await world(h);
    const day = ownDate();
    const one = await sentExpense(app, w.w1, w.s.j1, { dateIncurred: day });
    const two = await sentExpense(app, w.w1, w.s.j1, { dateIncurred: day, amount: '11.00' });
    const sheet = await timesheet(h, w.s, { job: 'j2' });
    const report = await sentReport(app, w.w1, sheet.shift.shiftId, { photos: [file(100, 'image/jpeg')] });
    const rows = await priorities(w.c);
    const at = (id: string) => rows.find((row) => row.submissionId === id);
    for (const id of [one, two]) expect([at(id).band, at(id).reasons, at(id).checks]).toEqual(['low', [], ['related_expenses']]);
    expect([at(report).band, at(report).reasons, at(report).checks]).toEqual(['low', [], ['photos']]);
  });

  it('G4-71: overlapping hours and hours corrected to other figures are `high` with `hours`', async () => {
    const w = await world(h);
    const here = await timesheet(h, w.s, { start: -3 * DAY });
    const there = await timesheet(h, w.s, { job: 'j2', start: -3 * DAY + 1800 });
    const first = await timesheet(h, w.s, { start: -6 * DAY });
    sent(await reject(app, w.c, 'timesheets', first.id), 200);
    const corrected = randomUUID();
    sent(await post(app.gate, w.w1, '/me/timesheets', {
      submissionId: corrected, shiftId: first.shift.shiftId, rejectedSubmissionRef: first.id, workedSeconds: 3000, breakMinutes: 0, offlineQueued: false,
    }));
    const rows = await priorities(w.c);
    const at = (id: string) => rows.find((row) => row.submissionId === id);
    for (const id of [here.id, there.id]) expect([at(id).band, at(id).reasons, at(id).checks]).toEqual(['high', ['overlap'], ['hours']]);
    expect([at(corrected).band, at(corrected).reasons, at(corrected).checks]).toEqual(['high', ['hours_differ'], ['hours']]);
  });
});

describe('G4-60, 61, 91 pages and archiving', () => {
  it('G4-60: with limit 1 the priorities give the queue\'s rows in the queue\'s order, each once, and only a PM\'s own with another\'s cursor', async () => {
    const w = await world(h);
    for (const jobId of [w.s.j1, w.s.j2, w.s.j1, w.s.j2, w.s.j1]) await sentExpense(app, w.w1, jobId);
    const walk = async (token: string, from?: string) => {
      const found: string[] = [];
      const cursors: string[] = [];
      let cursor = from;
      do {
        const res = await get(app.gate, token, `${PRIORITIES}?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        for (const row of sent(res, 200)) found.push(row.submissionId);
        cursor = res.body.pagination.nextCursor ?? undefined;
        if (cursor) cursors.push(cursor);
      } while (cursor && found.length < 20);
      return { found, cursors };
    };
    const whole = ids((await queue(app, w.c)).items);
    expect(whole).toHaveLength(5);
    expect((await walk(w.c)).found).toEqual(whole);
    const mine = await walk(w.p1);
    expect(mine.found).toEqual(ids((await queue(app, w.p1)).items));
    const own = ids((await queue(app, w.p2)).items);
    expect((await walk(w.p2, mine.cursors[0])).found.every((id) => own.includes(id))).toBe(true);
  });

  it('G4-91: archiving and reactivating the submitter changes neither the priorities nor the analytics', async () => {
    const w = await world(h);
    await sentExpense(app, w.w1, w.s.j1);
    await timesheet(h, w.s);
    const read = async () => [(await priorities(w.c)).map((r) => [r.submissionId, r.status, r.band, r.checks]), await analytics(w.c)];
    const before = await read();
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.s.worker1.userId]);
    expect(await read()).toEqual(before);
    await returnUser(h, w.s.worker1.userId);
    expect(await read()).toEqual(before);
  });
});

/** A decision the owner writes, `daysAgo` days back, on a row sent `hours` hours before that. */
async function decided(w: World, jobId: string, by: string, outcome: 'approved' | 'rejected', hours: number, daysAgo = 0): Promise<string> {
  const [id] = await bulkExpenses(h, w.s, { jobId, by: w.s.worker1.userId, n: 1, age: daysAgo * DAY + hours * 3600 });
  await committed(h, async (client) => {
    await client.query('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [id, by]);
    await client.query(
      'UPDATE review.submissions SET status = $3, decided_by = $2, decided_at = now() - make_interval(days => $4) WHERE submission_id = $1',
      [id, by, outcome, daysAgo],
    );
    if (outcome === 'rejected') await insertRow(client, 'rejections', { company_id: w.s.companyId, submission_id: id, reason: 'Gate rejection reason' });
  });
  return id!;
}
const none = { approved: 0, rejected: 0 };

describe('G4-129 whose decisions are counted, and finished jobs', () => {
  it('G4-129: a PM\'s own of the last 30 days on jobs they manage now, finished ones included; the CEO every decision of the company', async () => {
    const w = await world(h);
    const { s } = w;
    const finished = await jobIn(h, s, 'active', [s.worker1.userId]);
    const passed = await jobIn(h, s, 'active', [s.worker1.userId]);
    await decided(w, s.j1, s.pm1.userId, 'approved', 10);
    await decided(w, finished.jobId, s.pm1.userId, 'rejected', 20);
    await decided(w, s.j1, s.ceo.userId, 'approved', 400);
    await decided(w, passed.jobId, s.pm1.userId, 'approved', 500);
    const old = await decided(w, s.j1, s.pm1.userId, 'approved', 600, 31);
    // Hours accepted late (D-27): never opened, approved as they are stored. Counted as a decision, left out of the median.
    const late = await timesheet(h, s, { held: true });
    await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = now() WHERE submission_id = $1`, [late.id, s.ceo.userId]);
    // The control: the date was taken as written.
    expect((await h.ownerQuery(`SELECT decided_at < now() - interval '30 days' AS old FROM review.submissions WHERE submission_id = $1`, [old])).rows).toEqual([{ old: true }]);
    sent(await withdraw(app, w.w1, await sentExpense(app, w.w1, s.j1)), 200);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, finished.jobId, next, s.ceo.userId);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [passed.jobId, s.pm2.userId]);

    const pm = await analytics(w.p1);
    expect(pm.decisions).toEqual({ timesheet: none, report: none, expense: { approved: 1, rejected: 1 } });
    expect(Math.abs(pm.medianHoursToDecision - 15)).toBeLessThan(0.6);
    const other = await analytics(w.p2);
    expect([other.decisions.expense, other.medianHoursToDecision]).toEqual([none, null]);
    const all = await analytics(w.c);
    expect([all.decisions.expense, all.decisions.timesheet]).toEqual([{ approved: 3, rejected: 1 }, { approved: 1, rejected: 0 }]);
    expect(Math.abs(all.medianHoursToDecision - 210)).toBeLessThan(0.6);
  });

  it('G4-129: the priorities hold the late costs of finished jobs a PM manages now and no ordinary row of a finished job', async () => {
    const w = await world(h);
    const { s } = w;
    const workers = [s.worker1.userId];
    const open = await sentExpense(app, w.w1, s.j1);
    const j3 = await jobIn(h, s, 'closed', workers);
    const j3Late = await sentExpense(app, w.w1, j3.jobId);
    const [ordinary] = await bulkExpenses(h, s, { jobId: j3.jobId, by: s.worker1.userId, n: 1 });
    const j4 = await jobIn(h, s, 'active', workers);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [j4.jobId, s.pm2.userId]);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, j4.jobId, next, s.ceo.userId);
    const j4Late = await sentExpense(app, w.w1, j4.jobId);
    expect(ids(await priorities(w.p1))).toEqual([open, j3Late]);
    expect(ids(await priorities(w.p2))).toEqual([j4Late]);
    expect(ids(await priorities(w.c))).toEqual(expect.arrayContaining([open, j3Late, j4Late, ordinary]));
    expect([(await analytics(w.p1)).pending.expense, (await analytics(w.p2)).pending.expense]).toEqual([2, 1]);
  });

  it('G4-129: priorities and analytics take the same statements with 2 closed jobs as with 40', async () => {
    const w = await world(h);
    const first = await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    await sentExpense(app, w.w1, first.jobId);
    await decided(w, w.s.j1, w.s.pm1.userId, 'approved', 10);
    await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    const counted = async () => {
      const out: number[] = [];
      for (const read of [() => priorities(w.p1), () => analytics(w.p1)]) {
        await read();
        out.push(await statementsOf(read));
      }
      return out;
    };
    const two = await counted();
    expect(two.every((n) => n > 0)).toBe(true);
    for (let i = 0; i < 38; i += 1) await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    expect(await counted()).toEqual(two);
  }, 60_000);
});

/**
 * The statements sent while `work` runs: the app runs in this process. Counted where pg sends them, since a pooled client
 * holds its own `query` from the time it was taken (platform/db/client.ts) and a patch of the prototype's misses it.
 * Every counted request looks the tenant's status up: the app of `reviewBench` sets TENANT_STATUS_CACHE_MS to 0 (from
 * `identityApp`), so no count depends on whether a cached status had run out.
 */
async function statementsOf(work: () => Promise<unknown>): Promise<number> {
  const spy = spyOnStatements();
  try {
    await work();
  } finally {
    spy.restore();
  }
  return spy.statements.length;
}
