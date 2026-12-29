/**
 * The stress run of the phase. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.10, 4.12 and row G4-72. Two CEOs, two
 * PMs, two workers and a leaver. Intake (corrections and re-entry included), withdrawal, review, corrections on top, file
 * confirmation, issue, shift end, removal, closure, cancelling and late-acceptance commands.
 *
 * One person's commands wait for each other on their own row, so commands that should meet are sent by different people:
 * first in named meetings, which make every kind of command run, then in seeded random rounds. Two meetings are certain:
 * an approval is held inside its unit until the other person's command is seen to wait, once for the worker lock and once
 * for a submission's row. Elsewhere approvals are slowed by a moment so that they overlap, and lock waits are sampled
 * while it runs. A wait on a person's own row proves nothing (it may be one person's two commands).
 * A failure names the seed; `GATE_SEED` replays its picks.
 *
 * Red under: two paths taking their rows in different orders (a 40P01, seen as a 500, a log line or PostgreSQL's own
 * count); closing or cancelling without the job lock, so that an item lands on a finished job (29, D-39); a rejection
 * written apart from its status (9); two live submissions of a kind on a shift, or two counting corrections of one
 * rejection (INV4-02, 03); an approval without its records or records without one (INV4-04, 06); an acceptance that leaves
 * its record held or its timesheet unapproved (INV4-07); and, for the run itself, no unit ever waiting for another.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { seededRuns, waitForLockWaiters, type Prng } from '../../support/phase1/race.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { call } from '../../support/phase3/api.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { decide, endBody, msIso, seedHeld, seedShift } from '../../support/phase3/shifts.ts';
import { at } from '../../support/phase4/app.ts';
import { cancel, close, preview, statusOf, world } from '../../support/phase4/closure.ts';
import { expense, file, issue, jobIn, newHand, post, report, shiftOn, tokenFor, type Body } from '../../support/phase4/intake.ts';
import { approve, open, ownDate, reviewBench, timesheet, type Bench, type Kind } from '../../support/phase4/review.ts';
import { seedUser } from '../../support/users.ts';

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

const KIND: Record<string, Kind> = { timesheet: 'timesheets', report: 'reports', expense: 'expenses' };
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function run(prng: Prng): Promise<void> {
  const rnd = (n: number) => prng.int(0, n - 1);
  const w = await world(h);
  const { s } = w;
  const gate = app.gate as unknown as Gate32;
  const ceo2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
  const c1 = w.c;
  const c2 = await tokenFor(h, ceo2);
  const w1 = { id: s.worker1.userId, token: w.w1 };
  const w2 = { id: s.worker2.userId, token: await tokenFor(h, s.worker2) };
  const leaver = await newHand(h, s);

  const faults: unknown[] = [];
  const worked = new Set<string>();
  const note = (what: string, res: Response): Response => {
    if (res.status >= 500) faults.push([what, res.status, res.body?.error?.code]);
    else if (res.status < 300) worked.add(what);
    return res;
  };

  // --- commands ----------------------------------------------------------------------------------------------------
  const cost = async (token: string, jobId: string, more: Body = {}, what = 'expense') => {
    const body = expense(jobId, { dateIncurred: ownDate(), ...more });
    note(what, await post(app.gate, token, '/me/expenses', body));
    return body.submissionId as string;
  };
  const written = async (token: string, shiftId: string, more: Body = {}, what = 'report') => {
    const body = report(shiftId, more);
    note(what, await post(app.gate, token, '/me/reports', body));
    return body.submissionId as string;
  };
  const problem = async (token: string, jobId: string, more: Body = {}) => {
    const body = issue(jobId, more);
    note('issue', await post(app.gate, token, '/me/issues', body));
    return body.issueId as string;
  };
  /** Opens and approves; an item somebody else got to first is refused, which is part of the run. */
  const yes = async (token: string, kind: Kind, id: string) => {
    const opened = await open(app, token, kind, id);
    if (opened.status !== 200) return note('open', opened);
    return note('approve', await approve(app, token, kind, id, { reviewToken: opened.body.data.reviewToken }));
  };
  const no = async (token: string, kind: Kind, id: string) => note('reject', await post(app.gate, token, `/${kind}/${id}/reject`, { reason: 'Gate rejection reason' }));
  const back = async (token: string, id: string) => note('withdraw', await post(app.gate, token, `/me/submissions/${id}/withdraw`));
  const onTop = async (token: string, id: string, field = 'description', value: unknown = 'Gate right text') =>
    note('on top', await post(app.gate, token, `/submissions/${id}/corrections`, {
      correctionId: randomUUID(), afterCorrectionNo: 0, reason: 'Gate correction reason', changes: [{ field, value }],
    }));
  /** Opened now; answers the approval, to be sent in a meeting. */
  const ready = async (token: string, kind: Kind, id: string) => {
    const opened = note('open', await open(app, token, kind, id));
    expect(opened.status, `open ${id}`).toBe(200);
    return async () => note('approve', await approve(app, token, kind, id, { reviewToken: opened.body.data.reviewToken }));
  };
  const hours = async (token: string, shiftId: string, rejectedSubmissionRef: string) =>
    note('correction', await post(app.gate, token, '/me/timesheets', {
      submissionId: randomUUID(), shiftId, rejectedSubmissionRef, workedSeconds: 3000, breakMinutes: 0, offlineQueued: false,
    }));
  /** The bytes are sent now; answers the confirmation, to be sent in a meeting. */
  const uploaded = async (token: string, fileId: string) => {
    const to = note('upload', await post(app.gate, token, `/me/files/${fileId}/upload`)).body.data;
    if (to?.url) {
      const content = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
      await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').set(to.headers ?? {}).send(content);
    }
    return async () => note('confirm', await post(app.gate, token, `/me/files/${fileId}/confirm`));
  };
  /** A cost with a receipt still on the phone. */
  const withReceipt = async (token: string, jobId: string) => {
    const receipt = file(64);
    return { id: await cost(token, jobId, { receipt }), fileId: receipt.fileId };
  };
  const end = async (token: string, shiftId: string) =>
    note('shift end', await call(app.gate, 'post', `/workers/me/shifts/${shiftId}/end`, token, await endBody(h)));
  const remove = async (token: string, jobId: string, assignmentId: string) =>
    note('removal', await call(app.gate, 'post', `/jobs/${jobId}/assignments/${assignmentId}/remove`, token, {}));
  const shut = async (token: string, jobId: string) => {
    const seen = note('preview', await preview(app, token, jobId)).body.data;
    return note('close', await close(app, token, jobId, { acknowledged: seen?.unfinished ?? [] }));
  };
  /** The losses are asked for first, then named. */
  const drop = async (token: string, jobId: string) => {
    const first = note('cancel', await cancel(app, token, jobId));
    const losses = first.body.error?.details?.losses as { submissionId: string }[] | undefined;
    return losses ? note('cancel', await cancel(app, token, jobId, { acknowledgedLosses: losses.map((l) => l.submissionId) })) : first;
  };
  const accept = async (token: string, shiftId: string) => note('late', await decide(gate, token, shiftId, 'accept'));

  const rows = async <T>(sql: string, values: unknown[]) => (await h.ownerQuery<T & Record<string, unknown>>(sql, values)).rows as T[];
  const waitingRows = async (jobIds: readonly string[]) =>
    (await rows<{ id: string; type: string; job: string }>(
      `SELECT submission_id AS id, submission_type AS type, job_id AS job FROM review.submissions
        WHERE company_id = $1 AND job_id = ANY($2::uuid[]) AND status = 'pending_review' AND NOT arrived_late ORDER BY submitted_at, 1`,
      [s.companyId, [...jobIds]],
    )).map((r) => ({ id: r.id, kind: KIND[r.type]!, job: r.job }));
  const issueRows = async (jobIds: readonly string[]) =>
    rows<{ id: string; status: string; job: string }>(
      'SELECT issue_id AS id, status, job_id AS job FROM review.issue_logs WHERE company_id = $1 AND job_id = ANY($2::uuid[]) ORDER BY created_at, 1',
      [s.companyId, [...jobIds]],
    );

  // --- the jobs ----------------------------------------------------------------------------------------------------
  // J0 is closed and takes late hours, J1 is cancelled, J2 and J3 stay busy. PM2 manages J1 and J3.
  const jobs: { id: string; pm: string; a1: string; a2: string; shifts1: string[]; shifts2: string[]; sheets1: { id: string; shiftId: string }[]; sheets2: { id: string; shiftId: string }[] }[] = [];
  let stretch = 0;
  for (let n = 0; n < 4; n += 1) {
    const made = await jobIn(h, s, 'active', [w1.id, w2.id]);
    const [a1, a2] = made.assignments as [string, string];
    if (n % 2 === 1) await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [made.jobId, s.pm2.userId]);
    const job = { id: made.jobId, pm: n % 2 === 1 ? w.p2 : w.p1, a1, a2, shifts1: [] as string[], shifts2: [] as string[], sheets1: [] as { id: string; shiftId: string }[], sheets2: [] as { id: string; shiftId: string }[] };
    for (const [worker, assignmentId, ended, sheets] of [[s.worker1, a1, job.shifts1, job.sheets1], [s.worker2, a2, job.shifts2, job.sheets2]] as const) {
      for (let k = 0; k < 3; k += 1) {
        const startedAt = at(s, -20 * 86400 + (stretch += 1) * 7200);
        ended.push(await seedShift(h, {
          companyId: s.companyId, jobId: job.id, workerId: worker.userId, assignmentId,
          startedAt, endedAt: new Date(Date.parse(startedAt) + 3_600_000).toISOString(),
        }));
        const made3 = await timesheet(h, s, { jobId: job.id, worker, assignmentId });
        sheets.push({ id: made3.id, shiftId: made3.shift.shiftId });
      }
    }
    jobs.push(job);
  }
  const [j0, j1, j2, j3] = jobs as [(typeof jobs)[number], (typeof jobs)[number], (typeof jobs)[number], (typeof jobs)[number]];
  const openShift = async (workerId: string, jobId: string, assignmentId: string) =>
    seedShift(h, { companyId: s.companyId, jobId, workerId, assignmentId, startedAt: await msIso(h, -3600), endedAt: null });
  const open1 = await openShift(w1.id, j0.id, j0.a1);
  const open2 = await openShift(w2.id, j1.id, j1.a2);
  // Every approval holds its rows for a moment, so that what meets it has to wait.
  for (const job of jobs) app.effects.plan.set(job.id, async (answer) => (await pause(30), answer));

  // The leaver's rejected report and two costs, on the scene's first job (PM1's).
  const leaverShift = await shiftOn(h, s, s.j1, leaver.user.userId, leaver.onJ1);
  const leftReport = await written(leaver.token, leaverShift);
  const leftCost = await cost(leaver.token, s.j1);
  const leftOther = await cost(leaver.token, s.j1);
  await no(c1, 'reports', leftReport);
  for (const id of [leftCost, leftOther]) await no(c1, 'expenses', id);
  await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [leaver.user.userId]);

  // --- the run -----------------------------------------------------------------------------------------------------
  const count = async () => (await rows<{ n: number }>('SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()', []))[0]!.n;
  const deadlocksBefore = await count();
  const waits: Record<string, number> = {};
  /** What is waiting now, by the relation of the row it waits for, or `advisory`; each is added to `waits`. */
  const waitingOn = async () => {
    const kinds = (await rows<{ kind: string }>(
      `SELECT CASE WHEN a.wait_event = 'advisory' THEN 'advisory' ELSE coalesce(l.relation::regclass::text, a.wait_event) END AS kind
         FROM pg_stat_activity a LEFT JOIN pg_locks l ON l.pid = a.pid AND l.locktype = 'tuple'
        WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'`, [],
    )).map((r) => r.kind);
    for (const kind of kinds) waits[kind] = (waits[kind] ?? 0) + 1;
    return kinds;
  };
  /** The first approval is held inside its unit until the second command is seen to wait for it. */
  const certain = async (held: string, on: string, first: () => Promise<Response>, second: () => Promise<Response>) => {
    let entered = () => {};
    let release = () => {};
    const inside = new Promise<void>((done) => (entered = done));
    const latch = new Promise<void>((done) => (release = done));
    app.effects.plan.set(held, async (answer) => (entered(), await latch, answer));
    const one = first();
    let two: Promise<Response> | undefined;
    try {
      await Promise.race([inside, one.then((res) => expect.fail(`the held approval answered ${res.status} without its records`))]);
      two = second();
      await waitForLockWaiters(h, 1);
      expect(await waitingOn()).toContain(on);
    } finally {
      release();
      app.effects.plan.delete(held);
    }
    return [(await one).status, (await two!).status];
  };
  let sampling = true;
  let sampler: Promise<void> | undefined;
  try {
    // One worker's two timesheets by two CEOs: the second waits for the worker lock.
    const [early, next] = [await timesheet(h, s, { jobId: j2.id, worker: s.worker1, assignmentId: j2.a1 }), await timesheet(h, s, { jobId: j2.id, worker: s.worker1, assignmentId: j2.a1 })];
    expect(await certain(early.id, 'advisory', await ready(c1, 'timesheets', early.id), await ready(c2, 'timesheets', next.id))).toEqual([200, 200]);
    // A cost approved by one CEO and rejected by the other: the second waits for the submission's row, and finds it decided.
    const twice = await cost(w1.token, j2.id);
    expect(await certain(twice, 'review.submissions', await ready(c1, 'expenses', twice), () => no(c2, 'expenses', twice))).toEqual([200, 409]);
    sampler = (async () => {
      while (sampling) {
        await waitingOn();
        await pause(2);
      }
    })();

    // Review and intake together: one worker's two timesheets by two CEOs, and one item by a PM and a CEO at once.
    const first = [
      await ready(c1, 'timesheets', j2.sheets1[0]!.id), await ready(c2, 'timesheets', j2.sheets1[1]!.id),
      await ready(j2.pm, 'timesheets', j2.sheets2[0]!.id), await ready(c2, 'timesheets', j2.sheets2[0]!.id),
    ];
    await Promise.all([cost(w1.token, j2.id), problem(w2.token, j2.id), ...first.map((go) => go())]);

    // File confirmation against a decision, and withdrawal against an open.
    const [raced, quiet] = [await withReceipt(w1.token, j2.id), await withReceipt(w1.token, j3.id)];
    const [pulled, kept] = [await cost(w2.token, j2.id), await cost(w2.token, j3.id)];
    const sent = await written(w2.token, j2.shifts2[0]!);
    const confirmRaced = await uploaded(w1.token, raced.fileId);
    const confirmQuiet = await uploaded(w1.token, quiet.fileId);
    await Promise.all([
      confirmRaced(), no(j2.pm, 'expenses', raced.id),
      open(app, j2.pm, 'expenses', pulled).then((res) => note('open', res)), back(w2.token, pulled),
      yes(c2, 'reports', sent),
    ]);
    await Promise.all([confirmQuiet(), back(w2.token, kept), cost(w2.token, j2.id)]);

    // A shift's end and a removal beside approvals of the same worker.
    const beside = await ready(c1, 'timesheets', j2.sheets1[2]!.id);
    await Promise.all([
      end(w1.token, open1), remove(j0.pm, j0.id, j0.a2),
      beside(), written(w2.token, j0.shifts2[0]!), cost(w2.token, j0.id),
    ]);

    // Corrections by the worker and corrections on top by others, on the same rejected rows.
    const wrongCost = await cost(w1.token, j3.id);
    await no(c1, 'expenses', wrongCost);
    const wrongSheet = j3.sheets2[0]!;
    await no(j3.pm, 'timesheets', wrongSheet.id);
    await Promise.all([
      cost(w1.token, j3.id, { rejectedSubmissionRef: wrongCost }, 'correction'), onTop(c1, wrongCost),
      hours(w2.token, wrongSheet.shiftId, wrongSheet.id), onTop(c2, wrongSheet.id, 'breakMinutes', 5),
    ]);

    // Re-entry by two people of one cost, beside a correction on top of it and a second re-entry.
    await Promise.all([
      cost(c1, s.j1, { rejectedSubmissionRef: leftCost }, 're-entry'), cost(w.p1, s.j1, { rejectedSubmissionRef: leftCost }, 're-entry'),
      onTop(c2, leftCost),
      written(w.p1, leaverShift, { rejectedSubmissionRef: leftReport }, 're-entry'), cost(c2, s.j1, { rejectedSubmissionRef: leftOther }, 're-entry'),
    ]);

    // Seeded rounds on the two jobs that stay open, and the issues' steps.
    const busy = [j2, j3];
    const reviewers = (jobId: string) => [c1, c2, busy.find((j) => j.id === jobId)!.pm];
    for (let round = 0; round < 10; round += 1) {
      // J3's first worker's timesheets are kept for the late acceptances.
      const waiting = (await waitingRows([j2.id, j3.id])).filter((r) => !j3.sheets1.some((x) => x.id === r.id));
      const issues = await issueRows([j2.id, j3.id]);
      const command = (): (() => Promise<unknown>) => {
        const job = busy[rnd(2)]!;
        const who = rnd(2) === 0 ? w1 : w2;
        const some = waiting.length > 0 ? waiting[rnd(waiting.length)]! : undefined;
        const one = issues.length > 0 ? issues[rnd(issues.length)]! : undefined;
        const reviewer = rnd(3);
        switch (rnd(7)) {
          case 0: return () => cost(who.token, job.id);
          case 1: return () => problem(who.token, job.id);
          case 2: {
            const shiftId = (who === w1 ? job.shifts1 : job.shifts2)[rnd(3)]!;
            return () => written(who.token, shiftId);
          }
          case 3: return async () => some && yes(reviewers(some.job)[reviewer]!, some.kind, some.id);
          case 4: return async () => some && no(reviewers(some.job)[reviewer]!, some.kind, some.id);
          case 5: return async () => {
            if (!some) return;
            // Only the sender may; another's answers 404.
            await back(who.token, some.id);
          };
          default: return async () => {
            if (!one) return;
            const step = one.status === 'open' ? 'acknowledge' : (['start', 'resolve', 'close'] as const)[rnd(3)]!;
            const by = [c1, c2, busy.find((j) => j.id === one.job)!.pm][reviewer]!;
            note(step, await post(app.gate, by, `/issues/${one.id}/${step}`, step === 'resolve' ? { resolutionNote: 'Gate resolved' } : {}));
          };
        }
      };
      await Promise.all(Array.from({ length: 5 }, command).map((go) => go()));
    }

    /** Everything waiting decided and every new problem seen, by the second CEO and the job's PM. */
    const clear = async (job: typeof j0) => {
      for (const i of (await issueRows([job.id])).filter((x) => x.status === 'open')) {
        note('acknowledge', await post(app.gate, job.pm, `/issues/${i.id}/acknowledge`));
      }
      const waiting = await waitingRows([job.id]);
      // One at a time (J3 is never cleared, so nothing kept is taken).
      for (const r of waiting) await no(c2, r.kind, r.id);
    };

    // Closing J0: two CEOs at once, while both workers still send to it.
    await clear(j0);
    await moveJob(h, s.companyId, j0.id, 'pending_closure', s.ceo.userId);
    await Promise.all([shut(c1, j0.id), shut(c2, j0.id), cost(w1.token, j0.id), problem(w2.token, j0.id)]);
    if ((await statusOf(h, j0.id)) !== 'closed') {
      await clear(j0);
      await shut(c1, j0.id);
    }

    // Late hours of J0 accepted by one CEO while the other approves the same worker's timesheets elsewhere.
    const held: string[] = [];
    for (const [workerId, assignmentId, n] of [[w1.id, j0.a1, 1], [w1.id, j0.a1, 2], [w2.id, j0.a2, 3]] as const) {
      const startedAt = at(s, -25 * 86400 - n * 7200);
      held.push(await seedHeld(h, {
        companyId: s.companyId, jobId: j0.id, workerId, assignmentId, startedAt, endedAt: new Date(Date.parse(startedAt) + 3_600_000).toISOString(),
      }));
    }
    for (const [n, by, other] of [[0, c1, c2], [1, c2, c1]] as const) {
      const sheet = await ready(other, 'timesheets', j3.sheets1[n]!.id);
      const both = await Promise.all([accept(by, held[n]!), sheet()]);
      expect(both.map((r) => r.status), 'the acceptance and the approval of one worker both pass').toEqual([200, 200]);
    }
    await Promise.all([accept(c1, held[2]!), accept(c2, held[2]!), cost(w1.token, j0.id)]);

    // Cancelling J1 while its worker ends a shift on it and the other sends to it.
    await Promise.all([drop(c1, j1.id), end(w2.token, open2), cost(w1.token, j1.id), no(c2, 'timesheets', j1.sheets1[0]!.id)]);
    if ((await statusOf(h, j1.id)) !== 'cancelled') {
      await clear(j1);
      await Promise.all([drop(c1, j1.id), written(w1.token, j1.shifts1[0]!)]);
    }
    if ((await statusOf(h, j1.id)) !== 'cancelled') {
      await clear(j1);
      await drop(c1, j1.id);
    }
  } finally {
    sampling = false;
    await sampler;
  }

  // --- what holds at the end ---------------------------------------------------------------------------------------
  expect(faults).toEqual([]);
  expect(JSON.stringify([h.logs.atLevel('ERROR'), h.logs.atLevel('WARN')])).not.toMatch(/40P01|deadlock detected/);
  expect(await count()).toBe(deadlocksBefore);
  console.log(`G4-72 lock waits seen: ${JSON.stringify(waits)}`);
  expect((waits['review.submissions'] ?? 0) + (waits['operational.jobs'] ?? 0), `no unit waited for another's row: ${JSON.stringify(waits)}`).toBeGreaterThan(0);
  expect(waits['advisory'] ?? 0, 'no unit waited for the worker lock').toBeGreaterThan(0);

  const none = async (label: string, sql: string) => expect([label, await rows(sql, [s.companyId])]).toEqual([label, []]);
  await none('29: only late costs wait on a finished job', `
    SELECT s.submission_id, s.submission_type FROM review.submissions s JOIN operational.jobs j USING (company_id, job_id)
     WHERE s.company_id = $1 AND j.status IN ('closed', 'cancelled') AND s.status = 'pending_review' AND NOT s.arrived_late`);
  await none('9: a rejection has its reason, and only a rejected row has one', `
    SELECT s.submission_id, s.status FROM review.submissions s
      LEFT JOIN review.rejections r USING (company_id, submission_id)
     WHERE s.company_id = $1 AND (s.status = 'rejected') <> (r.submission_id IS NOT NULL)`);
  await none('INV4-02: one live submission of a kind per shift', `
    SELECT shift_id, submission_type FROM review.submissions
     WHERE company_id = $1 AND shift_id IS NOT NULL AND status IN ('pending_review', 'approved')
     GROUP BY shift_id, submission_type HAVING count(*) > 1`);
  await none('INV4-03: one counting correction per rejection', `
    SELECT rejected_submission_ref FROM review.submissions
     WHERE company_id = $1 AND rejected_submission_ref IS NOT NULL AND status <> 'withdrawn'
     GROUP BY rejected_submission_ref HAVING count(*) > 1`);
  await none('a decision has who and when, and nobody else has', `
    SELECT submission_id, status FROM review.submissions
     WHERE company_id = $1 AND (status IN ('approved', 'rejected')) <> (decided_by IS NOT NULL AND decided_at IS NOT NULL)`);
  await none('INV4-01: nobody decides their own', `
    SELECT submission_id FROM review.submissions WHERE company_id = $1 AND decided_by IN (submitter_id, author_id)`);
  await none('D-39: an unfinished problem on a closed job was confirmed at closing', `
    SELECT i.issue_id, i.status FROM review.issue_logs i JOIN operational.jobs j USING (company_id, job_id)
     WHERE i.company_id = $1 AND j.status = 'closed' AND i.status IN ('open', 'acknowledged', 'in_progress')
       AND NOT EXISTS (SELECT 1 FROM audit.audit_entries a
                        WHERE a.job_id = i.job_id AND a.entry_type = 'job_closed'
                          AND a.new_value::jsonb -> 'acknowledged' @> jsonb_build_array(jsonb_build_object('id', i.issue_id::text)))`);
  await none('INV4-07: a late acceptance leaves an approved, unopened timesheet and an accepted record, or nothing', `
    SELECT x.shift_id, x.status, t.held_shift_id, s.status AS submission, s.opened_at
      FROM operational.held_shifts x
      LEFT JOIN review.timesheet_submissions t ON t.company_id = x.company_id AND t.held_shift_id = x.shift_id
      LEFT JOIN review.submissions s ON s.company_id = t.company_id AND s.submission_id = t.submission_id
     WHERE x.company_id = $1
       AND NOT (x.status = 'accepted' AND t.held_shift_id IS NOT NULL AND s.status = 'approved' AND s.opened_at IS NULL)`);
  await none('INV4-04, 06: the records were asked for once per approval, and for nothing else', `
    SELECT coalesce(s.submission_id::text, e.source_object_id::text) AS id, count(e.source_object_id)::int AS made
      FROM (SELECT submission_id FROM review.submissions WHERE company_id = $1 AND status = 'approved') s
      FULL JOIN (SELECT a.source_object_id FROM audit.audit_entries a JOIN operational.jobs j ON j.job_id = a.job_id
                  WHERE j.company_id = $1 AND a.entry_type = 'gate_effect_made') e
        ON e.source_object_id::text = s.submission_id::text
     GROUP BY 1, s.submission_id HAVING s.submission_id IS NULL OR count(e.source_object_id) <> 1`);

  // The run did what it is for.
  expect([await statusOf(h, j0.id), await statusOf(h, j1.id)]).toEqual(['closed', 'cancelled']);
  expect([...worked]).toEqual(expect.arrayContaining([
    'expense', 'report', 'issue', 'correction', 're-entry', 'withdraw', 'open', 'approve', 'reject', 'on top', 'confirm',
    'shift end', 'removal', 'close', 'cancel', 'late', 'acknowledge',
  ]));
}

describe('G4-72 the stress run', () => {
  it('G4-72: commands of several people meet; no 40P01, no server error, and the invariants of 4.10 hold at the end', async () => {
    await seededRuns('G4-72', 1, run, Number(process.env['GATE_SEED'] ?? 472));
  }, 180_000);
});
