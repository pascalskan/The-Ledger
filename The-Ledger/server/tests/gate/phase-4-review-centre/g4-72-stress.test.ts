/**
 * The stress run of part 4.4. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.10, 4.12 and row G4-72. Intake, review,
 * file confirmation, issue and closure commands, picked by a seeded generator and sent four at a time on the same jobs.
 * Then, with the first job closed, the CEO accepts its late hours (M3d) while the same worker's timesheets on the other
 * jobs are approved: both take the worker's time and a submission.
 *
 * Red under: two paths taking the job and its rows in different orders (a 40P01, seen as a 500, a log line or PostgreSQL's
 * own count); closing without the job lock, so that a report or an issue lands on a closed job unconfirmed (29, D-39); a rejection written
 * apart from its status (9); two live submissions of one kind on a shift; an acceptance that leaves its record held or its
 * timesheet unapproved (INV4-07), or approves one record twice.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { decide, seedHeld } from '../../support/phase3/shifts.ts';
import { at } from '../../support/phase4/app.ts';
import { bareShift, close, preview, readyJob, sentIssue, statusOf, world, type Job, type World } from '../../support/phase4/closure.ts';
import { expense, file, issue, post, report } from '../../support/phase4/intake.ts';
import { approveFresh, open, ownDate, reject, reviewBench, sentExpense, timesheet, withdraw, type Bench, type Kind } from '../../support/phase4/review.ts';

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

/** mulberry32. The picks follow from the seed and from the rows each round finds, which the interleaving shapes. */
function seeded(seed: number) {
  let a = seed;
  return (n: number): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}

interface Waiting {
  readonly id: string;
  readonly kind: Kind;
}
const KIND: Record<string, Kind> = { timesheet: 'timesheets', report: 'reports', expense: 'expenses' };

describe('G4-72 the stress run', () => {
  it('G4-72: no 40P01 and no server error, and the invariants of 4.10 hold at the end', async () => {
    const w: World = await world(h);
    const rnd = seeded(472);
    const jobs: Job[] = [];
    const shifts: { jobId: string; shiftId: string }[] = [];
    /** Kept from the random picks: approved while the late hours are accepted. */
    const reserved = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      jobs.push(await readyJob(h, w, async (job) => {
        for (let n = 0; n < 4; n += 1) shifts.push({ jobId: job.jobId, shiftId: await bareShift(h, w, job) });
        for (let n = 0; n < 2; n += 1) await timesheet(h, w.s, { jobId: job.jobId, assignmentId: job.assignmentId });
        if (i > 0) for (let n = 0; n < 3; n += 1) reserved.add((await timesheet(h, w.s, { jobId: job.jobId, assignmentId: job.assignmentId })).id);
      }));
    }
    const photos: string[] = [];

    const counted = async () =>
      (await h.ownerQuery<{ n: number }>('SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()')).rows[0]!.n;
    const deadlocksBefore = await counted();

    const faults: unknown[] = [];
    const worked = new Set<string>();
    const note = (what: string, res: Response) => {
      if (res.status >= 500) faults.push([what, res.status, res.body?.error?.code]);
      else if (res.status < 300) worked.add(what);
      return res;
    };
    const waitingRows = async (): Promise<Waiting[]> =>
      (await h.ownerQuery<{ id: string; type: string }>(
        `SELECT submission_id AS id, submission_type AS type FROM review.submissions WHERE company_id = $1 AND status = 'pending_review' ORDER BY submitted_at, 1`,
        [w.s.companyId],
      )).rows.filter((r) => !reserved.has(r.id)).map((r) => ({ id: r.id, kind: KIND[r.type]! }));
    const issueRows = async () =>
      (await h.ownerQuery<{ id: string; status: string }>(
        'SELECT issue_id AS id, status FROM review.issue_logs WHERE company_id = $1 ORDER BY created_at, 1', [w.s.companyId],
      )).rows;

    const sendPhoto = async (jobId: string) => {
      const declared = file(64);
      note('photo issue', await post(app.gate, w.w1, '/me/issues', issue(jobId, { photos: [declared] })));
      photos.push(declared.fileId);
    };
    const confirmPhoto = async (fileId: string) => {
      const to = note('upload', await post(app.gate, w.w1, `/me/files/${fileId}/upload`)).body.data;
      if (to?.url) {
        const content = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
        await request(app.gate.app).put(to.url).set('Content-Type', 'application/octet-stream').set(to.headers ?? {}).send(content);
      }
      note('confirm', await post(app.gate, w.w1, `/me/files/${fileId}/confirm`));
    };
    const unfinished = async (jobId: string) => note('preview', await preview(app, w.c, jobId)).body.data?.unfinished ?? [];
    const closeJob = async (jobId: string) => note('close', await close(app, w.c, jobId, { acknowledged: await unfinished(jobId) }));
    /** What the CEO does before closing: every report of a problem seen, everything waiting decided. */
    const clear = async () => {
      for (const row of (await issueRows()).filter((i) => i.status === 'open')) {
        note('acknowledge', await post(app.gate, w.p1, `/issues/${row.id}/acknowledge`));
      }
      const waiting = await waitingRows();
      for (let n = 0; n < waiting.length; n += 3) {
        await Promise.all(waiting.slice(n, n + 3).map(async (row) => note('reject', await reject(app, w.c, row.kind, row.id))));
      }
    };

    /** One command on the state as it was when the four of a round were picked. */
    const command = (round: number, waiting: Waiting[], issues: { id: string; status: string }[]): (() => Promise<unknown>) => {
      const jobId = jobs[rnd(jobs.length)]!.jobId;
      const some = waiting.length > 0 ? waiting[rnd(waiting.length)]! : undefined;
      const one = issues.length > 0 ? issues[rnd(issues.length)]! : undefined;
      const reviewer = rnd(2) === 0 ? w.c : w.p1;
      switch (rnd(round < 8 ? 8 : 10)) {
        case 0: return async () => note('expense', await post(app.gate, w.w1, '/me/expenses', expense(jobId, { dateIncurred: ownDate() })));
        case 1: {
          const shift = shifts[rnd(shifts.length)]!;
          return async () => note('report', await post(app.gate, w.w1, '/me/reports', report(shift.shiftId)));
        }
        case 2: return () => sendPhoto(jobId);
        case 3: {
          const fileId = photos[rnd(Math.max(photos.length, 1))];
          return fileId === undefined ? () => sendPhoto(jobId) : () => confirmPhoto(fileId);
        }
        case 4: return async () => some && note('approve', await approveOrOpen(reviewer, some));
        case 5: return async () => some && note('reject', await reject(app, reviewer, some.kind, some.id));
        case 6: return async () => some && note('withdraw', await withdraw(app, w.w1, some.id));
        case 7: return async () => {
          if (!one) return;
          const step = one.status === 'open' ? 'acknowledge' : (['start', 'resolve', 'close'] as const)[rnd(3)]!;
          note(step, await post(app.gate, w.p1, `/issues/${one.id}/${step}`, step === 'resolve' ? { resolutionNote: 'Gate resolved' } : {}));
        };
        default: return () => closeJob(jobId);
      }
    };
    const approveOrOpen = async (reviewer: string, some: Waiting): Promise<Response> => {
      const opened = await open(app, reviewer, some.kind, some.id);
      if (opened.status !== 200) return opened;
      return approveFresh(app, reviewer, some.kind, some.id);
    };

    // Something of every kind before the first round.
    for (const job of jobs) {
      await sentExpense(app, w.w1, job.jobId);
      await sentIssue(app, w.w1, job.jobId);
    }
    await sendPhoto(jobs[0]!.jobId);

    for (let round = 0; round < 20; round += 1) {
      const [waiting, issues] = [await waitingRows(), await issueRows()];
      await Promise.all(Array.from({ length: 4 }, () => command(round, waiting, issues)).map((run) => run()));
    }
    // Late hours: the first job is closed, and four stretches of the worker's time wait for the CEO on it.
    const first = jobs[0]!;
    if ((await statusOf(h, first.jobId)) !== 'closed') {
      await clear();
      await closeJob(first.jobId);
    }
    expect(await statusOf(h, first.jobId)).toBe('closed');
    const held: string[] = [];
    for (let n = 1; n <= 4; n += 1) {
      const startedAt = at(w.s, -25 * 86400 - n * 7200);
      held.push(await seedHeld(h, {
        companyId: w.s.companyId, jobId: first.jobId, workerId: w.s.worker1.userId, assignmentId: first.assignmentId,
        startedAt, endedAt: new Date(new Date(startedAt).getTime() + 3_600_000).toISOString(),
      }));
    }
    const late: [string, number][] = [];
    const acceptLate = async (shiftId: string) => {
      late.push([shiftId, note('late', await decide(app.gate as unknown as Gate32, w.c, shiftId, 'accept')).status]);
    };
    const approvals: number[] = [];
    const approveReserved = async (id: string) => {
      approvals.push(note('approve', await approveFresh(app, w.c, 'timesheets', id)).status);
    };
    const [a, b, c, d, e, f] = [...reserved];
    await Promise.all([acceptLate(held[0]!), approveReserved(a!), acceptLate(held[1]!), approveReserved(d!)]);
    await Promise.all([acceptLate(held[2]!), approveReserved(b!), acceptLate(held[2]!), closeJob(jobs[1]!.jobId)]);
    await Promise.all([
      acceptLate(held[3]!), approveReserved(e!), approveReserved(c!), approveReserved(f!),
    ]);
    reserved.clear();
    expect(approvals).toEqual([200, 200, 200, 200, 200, 200]);
    // The same decision repeated answers 200 with nothing written (Phase 3 §4.14): one record is sent twice.
    expect(late.map(([, status]) => status)).toEqual([200, 200, 200, 200, 200]);
    expect([...new Set(late.map(([id]) => id))].sort()).toEqual([...held].sort());

    // Closing raced against more being sent: the list is read first, so that the requests go out together.
    for (const job of jobs) {
      if ((await statusOf(h, job.jobId)) === 'closed') continue;
      await clear();
      const acknowledged = await unfinished(job.jobId);
      await Promise.all([
        (async () => note('close', await close(app, w.c, job.jobId, { acknowledged })))(),
        (async () => note('expense', await post(app.gate, w.w1, '/me/expenses', expense(job.jobId, { dateIncurred: ownDate() }))))(),
        (async () => note('issue', await post(app.gate, w.w1, '/me/issues', issue(job.jobId))))(),
      ]);
    }
    // Then with nothing against it: every job closes, and a cost sent afterwards waits as a late cost.
    for (const job of jobs) {
      if ((await statusOf(h, job.jobId)) === 'closed') continue;
      await clear();
      await closeJob(job.jobId);
    }
    const lateCost = await sentExpense(app, w.w1, jobs[0]!.jobId);

    expect(faults).toEqual([]);
    const logged = JSON.stringify([h.logs.atLevel('ERROR'), h.logs.atLevel('WARN')]);
    expect(logged).not.toMatch(/40P01|deadlock detected/);
    expect(await counted()).toBe(deadlocksBefore);

    const none = async (label: string, sql: string) =>
      expect([label, (await h.ownerQuery(sql, [w.s.companyId])).rows]).toEqual([label, []]);
    await none('29: only late costs wait on a closed job', `
      SELECT s.submission_id, s.submission_type FROM review.submissions s JOIN operational.jobs j USING (company_id, job_id)
       WHERE s.company_id = $1 AND j.status = 'closed' AND s.status = 'pending_review' AND NOT s.arrived_late`);
    await none('9: a rejection has its reason, and only a rejected row has one', `
      SELECT s.submission_id, s.status FROM review.submissions s
        LEFT JOIN review.rejections r USING (company_id, submission_id)
       WHERE s.company_id = $1 AND (s.status = 'rejected') <> (r.submission_id IS NOT NULL)`);
    await none('one live submission of a kind per shift', `
      SELECT shift_id, submission_type FROM review.submissions
       WHERE company_id = $1 AND shift_id IS NOT NULL AND status IN ('pending_review', 'approved')
       GROUP BY shift_id, submission_type HAVING count(*) > 1`);
    await none('a decision has who and when, and nobody else has', `
      SELECT submission_id, status FROM review.submissions
       WHERE company_id = $1 AND (status IN ('approved', 'rejected')) <> (decided_by IS NOT NULL AND decided_at IS NOT NULL)`);

    await none('D-39: an unfinished report of a problem on a closed job was confirmed at closing', `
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
    await none('INV4-01: nobody decides their own', `
      SELECT submission_id FROM review.submissions WHERE company_id = $1 AND decided_by IN (submitter_id, author_id)`);
    await none('INV4-04, 06: the records were asked for once per approval, and for nothing else', `
      SELECT coalesce(s.submission_id::text, e.source_object_id::text) AS id, count(e.source_object_id)::int AS made
        FROM (SELECT submission_id FROM review.submissions WHERE company_id = $1 AND status = 'approved') s
        FULL JOIN (SELECT a.source_object_id FROM audit.audit_entries a JOIN operational.jobs j ON j.job_id = a.job_id
                    WHERE j.company_id = $1 AND a.entry_type = 'gate_effect_made') e
          ON e.source_object_id::text = s.submission_id::text
       GROUP BY 1, s.submission_id HAVING s.submission_id IS NULL OR count(e.source_object_id) <> 1`);

    // The run did what it is for.
    expect(await Promise.all(jobs.map((j) => statusOf(h, j.jobId)))).toEqual(['closed', 'closed', 'closed']);
    expect((await h.ownerQuery('SELECT status, arrived_late FROM review.submissions WHERE submission_id = $1', [lateCost])).rows)
      .toEqual([{ status: 'pending_review', arrived_late: true }]);
    expect([...worked]).toEqual(expect.arrayContaining(['expense', 'report', 'photo issue', 'confirm', 'approve', 'reject', 'close', 'late']));
  }, 180_000);
});
