/**
 * G4-58, 60, 73, 83, 89 to 92, 99, 102, 103, 114, 115, 128, 129 and G4-133's warnings: what a reviewer and a worker
 * read. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.4, 4.5, 4.6, 4.8, 4.15, 4.16, 5.5, 6.3 and 9.5. Job M3a.
 * The approval halves of 73, 83, 115 and 128 are in `g4-35-approval.test.ts` (M3c).
 *
 * Flags (6.3): one entry for each code; `overlap` and the three expense flags hold their entries under `rows`, the usage
 * flags under `lines`; every other is the code alone.
 *
 * Red under: money or a reviewer field in a worker's answer (58); a sort key or the scope lost between pages (60); a
 * flag missing or computed wider than the viewer (73, 83); decided rows counted as in review (89); the archive read
 * into scope or lists (90, 91); a subscriber (92); PM scope on notices missing (99); a warning threshold off by one, or
 * reading lifts (102, 103, 133); a price shown to a PM who could not check it (114, 115); finished jobs' ordinary rows
 * in a PM's queue, or late costs left out (128, 129).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { call } from '../../support/phase3/api.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';
import { recordedEvents, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { msIso } from '../../support/phase3/shifts.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import {
  bulkExpenses, bulkIssues, expense, get, issue, jobIn, newHand, post, realModules, refusal, report, sent, still, tokenFor, type Hand,
} from '../../support/phase4/intake.ts';
import {
  open, ownDate, ownerDecide, queue, reject, reviewBench, reviewExport, sentExpense, sentReport, timesheet, view, withdraw, type Bench,
} from '../../support/phase4/review.ts';
import { loadReview } from '../../support/phase4/seams.ts';
import { committed, expenseOf, insertRow, reviewState } from '../../support/phase4/seeds.ts';
import { FIXTURE_PASSWORD, seedUser } from '../../support/users.ts';

const BOLT = randomUUID();
const LIFT = randomUUID();
const PUMP = randomUUID();
const AWAY = randomUUID();
const STORE = randomUUID();
const ASSETS: Record<string, { name: string; status: string; assignment: string }> = {
  [LIFT]: { name: 'Gate lift', status: 'retired', assignment: 'none' },
  [PUMP]: { name: 'Gate pump', status: 'maintenance', assignment: 'here' },
  [AWAY]: { name: 'Gate saw', status: 'assigned', assignment: 'elsewhere' },
};
const catalogue = {
  resolveStock: async (_u: unknown, ids: string[]) => ids.filter((id) => id === BOLT).map((id) => ({ id, unit: 'boxes', active: false })),
  resolveAssets: async (_u: unknown, ids: string[]) => ids.filter((id) => id in ASSETS).map((id) => ({ id, active: true })),
  describeUsage: async (_u: unknown, q: { stockItemIds: string[]; assetIds: string[] }) => ({
    stock: q.stockItemIds.map((id) => ({ id, name: 'Gate bolts', unit: 'boxes', status: 'discontinued' })),
    assets: q.assetIds.map((id) => ({ id, ...ASSETS[id] })),
  }),
  suggestStockLocations: async () => [{ stockItemId: BOLT, locationId: STORE, name: 'Gate store' }],
};

let h: Harness;
let app: Bench;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h, { usageCatalogue: catalogue });
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const catalogued = new Set<string>();
const world = async (s?: Scene) => {
  const scene = s ?? (await seedScene(h));
  if (!catalogued.has(scene.companyId)) await seedCatalogued(h, scene, { stock: [BOLT], assets: [LIFT, PUMP, AWAY] });
  catalogued.add(scene.companyId);
  return {
    s: scene,
    c: await tokenFor(h, scene.ceo), p1: await tokenFor(h, scene.pm1), p2: await tokenFor(h, scene.pm2), w1: await tokenFor(h, scene.worker1),
  };
};
const ids = (rows: any[]) => rows.map((r) => r.submissionId);
/** The flags by code, of which there is one entry each. */
const flagsOf = (data: any): Record<string, any> => {
  const codes = data.flags.map((f: any) => f.code);
  expect(codes).toEqual([...new Set(codes)]);
  return Object.fromEntries(data.flags.map((f: any) => [f.code, f]));
};
const archive = (userId: string) => h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [userId]);

describe('G4-58 a worker sees no money and no reviewer', () => {
  it('G4-58: no submitter answer, error or event payload holds the rate or a reviewer\'s field', async () => {
    const { s, p1, w1 } = await world(await seedScene(h, { rate1: '7391.17' }));
    const sheet = await timesheet(h, s, { pricing: { rate: '7391.17', gross_value: '7391.17' } });
    sent(await reject(app, p1, 'timesheets', sheet.id), 200);
    const body = report(sheet.shift.shiftId);
    const answers: unknown[] = [sent(await post(app.gate, w1, '/me/reports', body))];
    const cost = await sentExpense(app, w1, s.j1);
    answers.push(sent(await withdraw(app, w1, cost), 200));
    const problem = issue(s.j1);
    answers.push(sent(await post(app.gate, w1, '/me/issues', problem)));
    for (const path of ['/me/submissions', `/me/submissions/${sheet.id}`, `/me/submissions/${cost}`, `/me/submissions/${body.submissionId}`, '/me/issues', `/me/issues/${problem.issueId}`]) {
      answers.push(sent(await get(app.gate, w1, path), 200));
    }
    answers.push((await withdraw(app, w1, sheet.id)).body, (await post(app.gate, w1, '/me/reports', report(sheet.shift.shiftId))).body);
    const text = JSON.stringify([answers, (await recordedEvents(h, s.companyId, {})).map((e) => e.payload)]);
    expect(text).not.toContain('7391.17');
    for (const key of ['decidedBy', 'decidedAt', 'openedBy', 'openedAt', 'flags', 'reviewToken', 'pricing', 'rate', 'grossValue', 'billableSeconds']) {
      expect(text).not.toContain(`"${key}"`);
    }
  });
});

describe('G4-60 pages', () => {
  it('G4-60: with limit 1 and equal times to the microsecond every list gives each row once, in order, in scope, with no name in a cursor', async () => {
    const w = await world();
    const { s } = w;
    const submittedAt = `${(await msIso(h, -3600)).slice(0, 23)}456Z`;
    const made: Record<string, string[]> = { [s.j1]: [], [s.j2]: [] };
    for (const jobId of [s.j1, s.j1, s.j1, s.j2, s.j2]) {
      const id = randomUUID();
      made[jobId]!.push(id);
      await committed(h, async (client) => {
        await insertRow(client, 'submissions', {
          company_id: s.companyId, submission_id: id, submission_type: 'expense', job_id: jobId, submitter_id: s.worker1.userId, requires_ceo: false, submitted_at: submittedAt,
        });
        await insertRow(client, 'expense_submissions', expenseOf(s.companyId, id));
      });
    }
    await bulkIssues(h, s, { jobId: s.j1, by: s.worker1.userId, n: 3 });
    const walk = async (token: string, path: string, key: 'submissionId' | 'issueId', from?: string) => {
      const found: string[] = [];
      let cursor = from;
      const cursors: string[] = [];
      do {
        const res = await get(app.gate, token, `${path}?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        const data = sent(res, 200);
        for (const item of data) found.push(item[key]);
        // The notices are the queue's first page's alone; the queue says on every page whether approval is available.
        if (path === '/queue') expect([res.body.approvalAvailable, res.body.limitNotices !== undefined]).toEqual([true, !cursor]);
        cursor = res.body.pagination.nextCursor ?? undefined;
        if (cursor) cursors.push(cursor);
      } while (cursor && found.length < 20);
      for (const c of cursors) expect(Buffer.from(c, 'base64url').toString('utf8')).not.toContain('Gate');
      return { found, cursors };
    };
    const all = [...made[s.j1]!, ...made[s.j2]!].sort();
    expect((await walk(w.c, '/queue', 'submissionId')).found).toEqual(all);
    const newest = [...all].reverse();
    expect((await walk(w.c, '/submissions', 'submissionId')).found).toEqual(newest);
    expect((await walk(w.w1, '/me/submissions', 'submissionId')).found).toEqual(newest);
    const mine = await walk(w.p1, '/queue', 'submissionId');
    expect(mine.found).toEqual([...made[s.j1]!].sort());
    const theirs = await walk(w.p2, '/queue', 'submissionId', mine.cursors[0]);
    expect(theirs.found.every((id) => made[s.j2]!.includes(id))).toBe(true);
    for (const [token, path] of [[w.c, '/issues'], [w.w1, '/me/issues']] as const) {
      const { found } = await walk(token, path, 'issueId');
      expect([found.length, new Set(found).size]).toEqual([3, 3]);
    }
  });
});

describe('G4-73, 83 flags', () => {
  it('G4-73: under a minute, an overlap with a job the PM does not manage, and a missing photo', async () => {
    const w = await world();
    const short = await timesheet(h, w.s, { seconds: 30 });
    expect(flagsOf(sent(await open(app, w.p1, 'timesheets', short.id), 200)).under_one_minute).toEqual({ code: 'under_one_minute' });
    const here = await timesheet(h, w.s, { start: -3 * 86400 });
    const there = await timesheet(h, w.s, { job: 'j2', start: -3 * 86400 + 1800 });
    const other = { jobId: w.s.j2, startedAt: expect.any(String), endedAt: expect.any(String), managerId: w.s.pm2.userId };
    // Exactly these keys: outside the PM's scope and not approved, so no id, and never money.
    expect(flagsOf(sent(await open(app, w.p1, 'timesheets', here.id), 200)).overlap).toEqual({ code: 'overlap', rows: [{ ...other, status: 'pending_review' }] });
    await ownerDecide(h, w.s.companyId, there.id, 'approved', w.s.ceo.userId);
    expect(flagsOf(sent(await open(app, w.p1, 'timesheets', here.id), 200)).overlap).toEqual({
      code: 'overlap', rows: [{ ...other, status: 'approved', submissionId: there.id }],
    });
    const written = await sentReport(app, w.w1, short.shift.shiftId, { photos: [{ fileId: randomUUID(), contentType: 'image/jpeg', byteSize: 100 }] });
    expect(flagsOf(sent(await open(app, w.p1, 'reports', written), 200)).files_missing).toEqual({ code: 'files_missing' });
  });

  it('G4-83: the five usage flags with their lines, the stored unit, names and suggestion; `asset_elsewhere` says no more', async () => {
    const w = await world();
    const sheet = await timesheet(h, w.s);
    const id = await sentReport(app, w.w1, sheet.shift.shiftId, {
      stockLines: [{ stockItemId: BOLT, quantity: '2' }],
      equipmentLines: [LIFT, PUMP, AWAY].map((assetId) => ({ assetId, durationMinutes: 10 })),
    });
    const data = sent(await open(app, w.p1, 'reports', id), 200);
    const flags = flagsOf(data);
    const usage = (code: string, lineNo: number, id: string) => ({ code, lines: [{ lineNo, id }] });
    for (const wanted of [
      usage('item_discontinued', 1, BOLT), usage('asset_retired', 1, LIFT), usage('asset_not_assigned', 1, LIFT),
      usage('asset_in_maintenance', 2, PUMP), usage('asset_elsewhere', 3, AWAY),
    ]) {
      expect(flags[wanted.code]).toEqual(wanted);
    }
    expect(data.stockLines[0]).toMatchObject({ name: 'Gate bolts', unit: 'boxes', status: 'discontinued', suggestedLocation: { locationId: STORE, name: 'Gate store' } });
    expect(data.equipmentLines.map((l: any) => [l.name, l.status])).toEqual([['Gate lift', 'retired'], ['Gate pump', 'maintenance'], ['Gate saw', 'assigned']]);
  });
});

describe('G4-73 flags from the stored facts', () => {
  const NAMED = ['pm_closed', 'offline', 'late_hours', 'starts_before_assignment', 'ends_after_removal', 'ends_after_completion', 'arrived_late'];

  it('G4-73: each item with one such fact carries that flag by name and none of the others', async () => {
    const w = await world();
    const sheet = async (v: Parameters<typeof timesheet>[2]) => (await timesheet(h, w.s, v)).id;
    const sheets7: Array<[string, string]> = [
      ['pm_closed', await sheet({ closedBy: w.s.pm1.userId })],
      ['offline', await sheet({ header: { offline_queued: true } })],
      ['late_hours', await sheet({ held: true })],
      ['starts_before_assignment', await sheet({ timesheet: { starts_before_assignment: true } })],
      ['ends_after_removal', await sheet({ timesheet: { ends_after_removal: true } })],
      ['ends_after_completion', await sheet({ timesheet: { ends_after_completion: true } })],
    ];
    const named = async (kind: 'timesheets' | 'expenses', id: string) => {
      const flags = flagsOf(sent(await open(app, w.p1, kind, id), 200));
      return NAMED.filter((code) => code in flags).map((code) => flags[code]);
    };
    for (const [code, id] of sheets7) expect([code, await named('timesheets', id)]).toEqual([code, [{ code }]]);

    const offline = await sentExpense(app, w.w1, w.s.j1, { offlineQueued: true });
    const { jobId } = await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    const late = await sentExpense(app, w.w1, jobId);
    expect(await named('expenses', offline)).toEqual([{ code: 'offline' }]);
    expect(await named('expenses', late)).toEqual([{ code: 'arrived_late' }]);
  });
});

describe('G4-89 to 92 archiving', () => {
  it('G4-89: `submittersInReview` names only those with a pending row of the company, opened or not', async () => {
    const w = await world();
    const elsewhere = await world();
    const submittersInReview = await reviewExport<(uow: unknown, userIds: string[]) => Promise<string[]>>('submittersInReview');
    const hands: Hand[] = [];
    for (let i = 0; i < 6; i += 1) hands.push(await newHand(h, w.s));
    const [unopened, opened, approved, rejected, withdrawn, issueOnly] = hands as [Hand, Hand, Hand, Hand, Hand, Hand];
    const items = new Map<Hand, string>();
    for (const hand of [unopened, opened, approved, rejected, withdrawn]) items.set(hand, await sentExpense(app, hand.token, w.s.j1));
    sent(await open(app, w.c, 'expenses', items.get(opened)!), 200);
    await ownerDecide(h, w.s.companyId, items.get(approved)!, 'approved', w.s.ceo.userId);
    sent(await reject(app, w.c, 'expenses', items.get(rejected)!), 200);
    sent(await withdraw(app, withdrawn.token, items.get(withdrawn)!), 200);
    sent(await post(app.gate, issueOnly.token, '/me/issues', issue(w.s.j1)));
    await sentExpense(app, elsewhere.w1, elsewhere.s.j1);
    const person = h.userContext({ role: 'ceo', companyId: w.s.companyId, userId: w.s.ceo.userId });
    const found = await app.caller().deps.runInTransaction(person, (uow) =>
      submittersInReview(uow, [...hands.map((x) => x.user.userId), elsewhere.s.worker1.userId]));
    expect([...found].sort()).toEqual([unopened.user.userId, opened.user.userId].sort());
  });

  it('G4-90: with the job\'s PM archived another PM reads nothing, the CEO decides and resolves, and a new PM then does', async () => {
    const w = await world();
    const first = await sentExpense(app, w.w1, w.s.j1);
    const held = await sentExpense(app, w.w1, w.s.j1);
    const later = await sentExpense(app, w.w1, w.s.j1);
    const problem = issue(w.s.j1);
    sent(await post(app.gate, w.w1, '/me/issues', problem));
    sent(await open(app, w.p1, 'expenses', held), 200);
    await archive(w.s.pm1.userId);
    refusal(await view(app, w.p2, 'expenses', first), 'NOT_FOUND');
    refusal(await reject(app, w.p2, 'expenses', held), 'NOT_FOUND');
    for (const id of [first, held]) sent(await reject(app, w.c, 'expenses', id), 200);
    for (const command of ['acknowledge', 'resolve']) sent(await post(app.gate, w.c, `/issues/${problem.issueId}/${command}`), 200);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [w.s.j1, w.s.pm2.userId]);
    sent(await reject(app, w.p2, 'expenses', later), 200);
  });

  it('G4-91: queue, history and My lists hold the same items and statuses after an archive and a reactivation', async () => {
    const w = await world();
    const pending = await sentExpense(app, w.w1, w.s.j1);
    const done = await sentExpense(app, w.w1, w.s.j1);
    sent(await reject(app, w.c, 'expenses', done), 200);
    sent(await post(app.gate, w.w1, '/me/issues', issue(w.s.j1)));
    const read = async () => {
      const rows = (data: any) => data.map((r: any) => [r.submissionId ?? r.issueId, r.status, r.canCorrect]);
      return [
        rows((await queue(app, w.c)).items), rows(sent(await get(app.gate, w.c, '/submissions'), 200)), rows(sent(await get(app.gate, w.c, '/issues'), 200)),
      ];
    };
    const own = async () => sent(await get(app.gate, w.w1, '/me/submissions'), 200);
    const [before, mine] = [await read(), await own()];
    expect(before[0]!.map((r: any) => r[0])).toEqual([pending]);
    const people = lifecycle(h, app.gate as Gate32, w.s.companyId, w.c, () => realModules({}, app.gate.clock.now));
    await people.archive(w.s.worker1.userId);
    expect(await read()).toEqual(before);
    await people.reactivate(w.s.worker1.userId, 'worker');
    expect(await read()).toEqual(before);
    w.w1 = await people.comeBack(w.s.worker1, 'worker');
    expect(await read()).toEqual(before);
    expect(await own()).toEqual(mine);
  });

  it('G4-92: the module subscribes to nothing, and an archive and a reactivation through the routes change no row', async () => {
    expect((await loadReview()).createReviewCentreModule().subscribers).toBeUndefined();
    const w = await world();
    const sheet = await timesheet(h, w.s);
    await sentReport(app, w.w1, sheet.shift.shiftId);
    sent(await reject(app, w.c, 'expenses', await sentExpense(app, w.w1, w.s.j1)), 200);
    sent(await post(app.gate, w.w1, '/me/issues', issue(w.s.j1)));
    const before = await reviewState(h, w.s.companyId);
    // The worker that delivers the events holds the Review Centre, so a subscriber of it would run.
    const people = lifecycle(h, app.gate as Gate32, w.s.companyId, w.c, () => realModules({}, app.gate.clock.now));
    await people.archive(w.s.worker1.userId);
    await people.runOutbox();
    await people.reactivate(w.s.worker1.userId, 'worker');
    await people.runOutbox();
    expect(await reviewState(h, w.s.companyId)).toEqual(before);
  });
});

const entryFor = async (token: string, userId: string) => (await queue(app, token)).limitNotices.find((n: any) => n.account.userId === userId);
/** `n` timesheets of the person, submitted `age` seconds ago, on their own stretch of last month. */
let stretch = 0;
async function sheets(s: Scene, hand: Hand, n: number, more: { job?: 'j1' | 'j2'; by?: string; age?: number } = {}): Promise<void> {
  const submittedAt = await msIso(h, -(more.age ?? 60));
  const job = more.job ?? 'j1';
  for (let i = 0; i < n; i += 1) {
    await timesheet(h, s, {
      job, worker: hand.user, assignmentId: job === 'j1' ? hand.onJ1 : hand.onJ2, start: -29 * 86400 + (stretch += 1) * 900, seconds: 600,
      ...(more.by === undefined ? {} : { by: more.by }), header: { submitted_at: submittedAt },
    });
  }
}

describe('G4-99, 102, 103, 133 notices and warnings', () => {
  it('G4-99: one entry for the account; the CEO sees every code and who entered hours, a PM its own job\'s, a PM with no job none', async () => {
    const w = await world();
    const p3 = await seedUser(h, { companyId: w.s.companyId, role: 'pm' });
    const hand = await newHand(h, w.s);
    await sheets(w.s, hand, 1, { job: 'j1', by: w.s.pm1.userId });
    await sheets(w.s, hand, 1, { job: 'j2', by: w.s.pm2.userId });
    await bulkIssues(h, w.s, { jobId: w.s.j1, by: hand.user.userId, n: 80 });
    for (let i = 0; i < 5; i += 1) refusal(await post(app.gate, hand.token, '/me/issues', issue(w.s.j1)), 'SUBMISSION_LIMIT_REACHED');
    await bulkIssues(h, w.s, { jobId: w.s.j2, by: hand.user.userId, n: 20 });
    refusal(await post(app.gate, hand.token, '/me/issues', issue(w.s.j1)), 'SUBMISSION_LIMIT_REACHED');
    await still(h, w.s.companyId, async () => {
      const notices = (await queue(app, w.c)).limitNotices.filter((n: any) => n.account.userId === hand.user.userId);
      expect(notices).toHaveLength(1);
      expect([...notices[0].limits].sort()).toEqual(['items_day', 'job_items_day']);
      expect([notices[0].warning, notices[0].handEntries]).toEqual([true, false]);
      expect(notices[0].enteredBy.map((p: any) => p.userId).sort()).toEqual([w.s.pm1.userId, w.s.pm2.userId].sort());
      expect(Object.keys(notices[0]).sort()).toEqual(['account', 'enteredBy', 'handEntries', 'jobs', 'limits', 'warning']);
      const own = await entryFor(w.p1, hand.user.userId);
      expect([own.limits, own.enteredBy.map((p: any) => p.userId), own.jobs.map((j: any) => j.jobId), own.warning, own.handEntries]).toEqual([
        ['job_items_day'], [w.s.pm1.userId], [w.s.j1], true, false,
      ]);
      expect(await entryFor(await tokenFor(h, p3), hand.user.userId)).toBeUndefined();
    });
    for (const [path, key] of [['/queue?submitterId', 'submissionId'], ['/issues?reporterId', 'issueId']] as const) {
      const data = sent(await get(app.gate, w.p1, `${path}=${hand.user.userId}`), 200);
      const rows = data;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: any) => r[key] && (r.job?.jobId ?? w.s.j1) === w.s.j1)).toBe(true);
    }
  });

  it('G4-102: 50 items on one job raise no warning and 51 do; 101 within 7 days do; older than 7 days none', async () => {
    const w = await world();
    const hand = await newHand(h, w.s);
    await bulkIssues(h, w.s, { jobId: w.s.j1, by: hand.user.userId, n: 30 });
    await sheets(w.s, hand, 20);
    expect(await entryFor(w.c, hand.user.userId)).toBeUndefined();
    await bulkExpenses(h, w.s, { jobId: w.s.j1, by: hand.user.userId, n: 1 });
    await still(h, w.s.companyId, async () => expect((await entryFor(w.c, hand.user.userId))?.warning).toBe(true));
    const slow = await newHand(h, w.s);
    const old = await newHand(h, w.s);
    for (let d = 1; d <= 6; d += 1) await bulkIssues(h, w.s, { jobId: w.s.j1, by: slow.user.userId, n: d === 6 ? 1 : 20, age: d * 86400 });
    await bulkIssues(h, w.s, { jobId: w.s.j1, by: old.user.userId, n: 101, age: 8 * 86400 });
    expect((await entryFor(w.c, slow.user.userId))?.warning).toBe(true);
    expect(await entryFor(w.c, old.user.userId)).toBeUndefined();
  });

  it('G4-103: 31 timesheets of one person warn and 30 do not; 61 within 7 days warn', async () => {
    const w = await world();
    const [thirty, more, slow] = [await newHand(h, w.s), await newHand(h, w.s), await newHand(h, w.s)];
    await sheets(w.s, thirty, 15);
    await sheets(w.s, thirty, 15, { job: 'j2' });
    await sheets(w.s, more, 16);
    await sheets(w.s, more, 15, { job: 'j2' });
    // More than a day between batches, so that no day holds two and only the weekly figure is passed.
    for (let d = 1; d <= 4; d += 1) await sheets(w.s, slow, d === 4 ? 1 : 20, { age: d * 90000 });
    expect(await entryFor(w.c, thirty.user.userId)).toBeUndefined();
    for (const hand of [more, slow]) expect(await entryFor(w.c, hand.user.userId)).toMatchObject({ warning: true, handEntries: false, limits: [] });
  });

  it.each([['101 in a day', [101], true], ['100 in a day', [100], false], ['201 within 7 days', [67, 67, 67], true]] as const)(
    'G4-103: a PM who entered %s by hand is warned of: %#', async (_label, days, warned) => {
      const w = await world();
      const hands = [await newHand(h, w.s), await newHand(h, w.s), await newHand(h, w.s), await newHand(h, w.s)];
      for (const [d, n] of days.entries()) {
        for (const [i, hand] of hands.entries()) {
          await sheets(w.s, hand, Math.floor(n / 4) + (i < n % 4 ? 1 : 0), { by: w.s.pm1.userId, age: d * 90000 + 60 });
        }
      }
      const entry = await entryFor(w.c, w.s.pm1.userId);
      expect(warned ? [entry?.warning, entry?.handEntries] : entry).toEqual(warned ? [true, true] : undefined);
    }, 60_000);

  it('G4-133: after the CEO lifts an account\'s limits its warning still shows', async () => {
    const w = await world();
    const hand = await newHand(h, w.s);
    await bulkIssues(h, w.s, { jobId: w.s.j1, by: hand.user.userId, n: 51 });
    sent(await call(app.gate, 'post', '/limit-lifts', w.c, { liftId: randomUUID(), userId: hand.user.userId, currentPassword: FIXTURE_PASSWORD, code: app.gate.code() }));
    app.gate.clock.advanceSteps();
    expect((await entryFor(w.c, hand.user.userId))?.warning).toBe(true);
  });
});

describe('G4-114, 115 a price only for those who could check it', () => {
  const late = async (s: Scene, v: Parameters<typeof timesheet>[2]) => {
    const made = await timesheet(h, s, { ...v, held: true });
    await h.ownerQuery(`UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1`, [made.id, s.ceo.userId]);
    return made;
  };
  const priced = async (token: string, id: string) => {
    const data = sent(await view(app, token, 'timesheets', id), 200);
    return data.openRequired ? sent(await open(app, token, 'timesheets', id), 200).pricing : data.pricing;
  };
  const shown = expect.objectContaining({ rate: '18.00', grossValue: '18.00' });

  it('G4-114: on a closed job the late hours show no price to its PM, on a job passed to another PM too; the CEO sees all', async () => {
    const w = await world();
    for (const [job, pm, away] of [['j1', w.p1, w.p2], ['j2', w.p2, w.p1]] as const) {
      const plain = await timesheet(h, w.s, { job });
      await ownerDecide(h, w.s.companyId, plain.id, 'approved', w.s.ceo.userId);
      // Late hours are accepted before the job closes: no shift is added to a closed one.
      const held = await late(w.s, { job });
      for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.s.companyId, w.s[job], next, w.s.ceo.userId);
      expect(await priced(pm, plain.id)).toEqual(shown);
      expect(await priced(pm, held.id)).toBeNull();
      for (const id of [plain.id, held.id]) {
        expect(await priced(w.c, id)).toEqual(shown);
        refusal(await view(app, away, 'timesheets', id), 'NOT_FOUND');
      }
      expect(JSON.stringify(sent(await get(app.gate, pm, '/submissions'), 200))).not.toContain('"rate"');
    }
  });

  it('G4-115: a PM sees the price of hours they typed or closed, marked `reviewer_involved`, and none of their own or late ones', async () => {
    const w = await world();
    const { s } = w;
    await seedWorkerProfile(h, s.companyId, s.pm1.userId, s.ceo.userId);
    const assignmentId = await seedAssignment(h, s.companyId, s.j1, s.pm1.userId, s.ceo.userId, { assignedAt: at(s, -30 * 86400) });
    const typed = await timesheet(h, s, { by: s.pm1.userId, seconds: 60, pricing: { gross_value: '0.30' } });
    const closed = await timesheet(h, s, { closedBy: s.pm1.userId });
    const own = await timesheet(h, s, { worker: s.pm1, assignmentId });
    const held = await late(s, {});
    for (const made of [typed, closed]) {
      const data = sent(await open(app, w.p1, 'timesheets', made.id), 200);
      expect([data.pricing?.rate, flagsOf(data).reviewer_involved]).toEqual(['18.00', { code: 'reviewer_involved' }]);
    }
    for (const made of [own, held]) {
      const data = sent(await view(app, w.p1, 'timesheets', made.id), 200);
      expect(data.pricing ?? null).toBeNull();
      expect(JSON.stringify(data)).not.toContain('18.00');
    }
    refusal(await open(app, w.p1, 'timesheets', own.id), 'OWN_SUBMISSION');
    refusal(await reject(app, w.p1, 'timesheets', own.id), 'OWN_SUBMISSION');
    expect(sent(await open(app, w.c, 'timesheets', own.id), 200).pricing.rate).toBe('18.00');
  });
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

describe('G4-128, 129 late costs and finished jobs', () => {
  it('G4-129: the queue\'s first page takes the same statements with 2 closed jobs as with 40', async () => {
    const w = await world();
    const first = await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    await sentExpense(app, w.w1, first.jobId);
    await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    const page = async () => {
      // Once before counting, so that nothing read once and cached is counted in one run alone.
      await queue(app, w.p1);
      return statementsOf(() => queue(app, w.p1));
    };
    const two = await page();
    // The control: the recorder sees statements at all.
    expect(two).toBeGreaterThan(0);
    for (let i = 0; i < 38; i += 1) await jobIn(h, w.s, 'closed', [w.s.worker1.userId]);
    expect(await page()).toBe(two);
  }, 60_000);

  it('G4-128: on a closed and a cancelled job the CEO and the PM find a late cost, open, reject and see it withdrawn', async () => {
    const w = await world();
    for (const status of ['closed', 'cancelled'] as const) {
      const { jobId } = await jobIn(h, w.s, status, [w.s.worker1.userId]);
      const first = await sentExpense(app, w.w1, jobId);
      const second = await sentExpense(app, w.w1, jobId);
      const dear = await sentExpense(app, w.w1, jobId, { billableToClient: true });
      for (const token of [w.c, w.p1]) {
        const listed = (await queue(app, token, `?jobId=${jobId}`)).items;
        expect(listed.map((r) => [r.submissionId, r.arrivedLate])).toEqual([[first, true], [second, true], [dear, true]]);
      }
      expect(sent(await open(app, w.p1, 'expenses', first), 200).arrivedLate).toBe(true);
      expect(sent(await reject(app, w.p1, 'expenses', first), 200).status).toBe('rejected');
      sent(await withdraw(app, w.w1, second), 200);
      refusal(await reject(app, w.p1, 'expenses', dear), 'CEO_REQUIRED');
      sent(await reject(app, w.c, 'expenses', dear), 200);
    }
  });

  it('G4-129: a PM\'s queue holds the late costs of finished jobs they manage now and no ordinary row of a finished job', async () => {
    const w = await world();
    const { s } = w;
    const workers = [s.worker1.userId];
    const open1 = await sentExpense(app, w.w1, s.j1);
    const j3 = await jobIn(h, s, 'closed', workers);
    const j3Late = await sentExpense(app, w.w1, j3.jobId);
    const [ordinary] = await bulkExpenses(h, s, { jobId: j3.jobId, by: s.worker1.userId, n: 1 });
    for (let i = 0; i < 5; i += 1) await jobIn(h, s, 'closed', workers);
    const j4 = await jobIn(h, s, 'active', workers);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [j4.jobId, s.pm2.userId]);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, s.companyId, j4.jobId, next, s.ceo.userId);
    const j4Late = await sentExpense(app, w.w1, j4.jobId);
    expect(ids((await queue(app, w.p1)).items)).toEqual([open1, j3Late]);
    expect(ids((await queue(app, w.p2)).items)).toEqual([j4Late]);
    expect(ids((await queue(app, w.c)).items)).toEqual(expect.arrayContaining([open1, j3Late, j4Late, ordinary]));
    sent(await reject(app, w.p1, 'expenses', j3Late), 200);
    expect(ids(sent(await get(app.gate, w.p1, '/submissions?status=rejected'), 200))).toContain(j3Late);
  });
});
