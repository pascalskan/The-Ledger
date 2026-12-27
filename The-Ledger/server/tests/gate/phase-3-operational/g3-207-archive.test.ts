/**
 * Archived people and current work (D-23) and the reactivation prompt: G3-110, 125, 126, 128, 130, 131, 133, 134, 135,
 * 142. Spec: docs/backend/phases/PHASE-3-operational.md 4.9, 4.12, 5.7, 9.1, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addUser, addWorker, bench, data, job, refused, type Gate32 } from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';
import { again } from '../../support/phase2/users-api.ts';
import {
  auditEntries, loadOperational, MARKERS, operationalState, recordedEvents, seedOperational, seedSite,
} from '../../support/phase3/part-1.ts';
import { day, moveJob, removeAssignment, seedAssignment, seedJob, seedJobRate, type JobStatus } from '../../support/phase3/part-2.ts';

const rows = bench();

const listed = async (g: Gate32, token: string, path: string): Promise<any[]> =>
  data(await call(g, 'get', `${path}${path.includes('?') ? '&' : '?'}limit=100`, token), 200, path);

describe('G3-110 a long job that began long ago', () => {
  it('G3-110: a 1,096-day job begun 1,095 days before `from` is on the schedule and in my jobs', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w, { from: day(-1095), to: day(0), status: 'scheduled', workers: [w.worker1.userId] });
    for (const [path, token] of [['/schedule', w.tokens.ceo], ['/workers/me/jobs', w.tokens.worker1]] as const) {
      expect((await listed(g, token, `${path}?from=${day(0)}&to=${day(1)}`)).map((e) => e.jobId), path).toContain(jobId);
    }
  });
});

describe('G3-130 archiving changes nothing here', () => {
  it('G3-130: no operational row, entry or event changes on archive or reactivation, and no subscriber is registered', async () => {
    const { h, g, w } = await rows.fresh();
    const { operationalModule } = await loadOperational();
    expect(operationalModule.subscribers).toBeUndefined();
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    const before = (await operationalState(h, w.companyId)).rows;
    const mine = async () => [
      (await auditEntries(h, w.companyId)).filter((e) => /^(job|site|client|worker|pm_profile|rate|scheduling)/.test(e.entry_type)).length,
      (await recordedEvents(h, w.companyId)).filter((e) => e.source_module === 'operational').length,
    ];
    const counted = await mine();
    for (const user of [w.worker1, w.pm1]) await life.archive(user.userId);
    await life.runOutbox();
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    await life.reactivate(w.worker1.userId, 'worker');
    await life.reactivate(w.pm1.userId, 'pm');
    await life.runOutbox();
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    expect(await mine()).toEqual(counted);
  });
});

describe('G3-125, 126 a person who returns finds what they had', () => {
  it('G3-125: profile, rates, special rate and assignments are as before; a profile again with other values is 409', async () => {
    const { h, g, w } = await rows.fresh();
    await seedJobRate(h, w.companyId, w.jobs.draft, w.worker1.userId, w.ceo.userId, '5529.07');
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    const before = (await operationalState(h, w.companyId)).rows;
    await life.archive(w.worker1.userId);
    await life.reactivate(w.worker1.userId, 'worker');
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    const profile = (more: Record<string, unknown>) =>
      call(g, 'post', '/workers', w.tokens.ceo, { userId: w.worker1.userId, classification: 'employee', rate: MARKERS.baseRate, ...more });
    await unchanged(h, [w.companyId], async () => {
      refused(await profile({ rate: '12.00' }), 'PROFILE_EXISTS');
      refused(await profile({ classification: 'contractor' }), 'PROFILE_EXISTS');
      data(await profile({}));
    });
  });

  it('G3-126: as PM the worker routes are 403 and own pay is refused; a worker again, they work as before', async () => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w, '8877.77');
    const made = await job(h, w, { from: day(0), status: 'scheduled', workers: [worker.userId] });
    const old = (await g.signIn(worker)).accessToken;
    g.clock.advanceSteps();
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(worker.userId);
    await life.reactivate(worker.userId, 'pm');
    expect((await call(g, 'get', '/workers/me', old)).status).toBe(401);
    const asPm = await life.comeBack(worker, 'pm');
    refused(await call(g, 'get', '/workers/me', asPm), 'FORBIDDEN');
    refused(await call(g, 'get', `/workers/me/jobs/${made.jobId}`, asPm), 'FORBIDDEN');
    expect((await call(g, 'get', `/workers/${worker.userId}`, w.tokens.ceo)).body.data.baseRate).toBe('8877.77');
    const theirs = await job(h, w, { assignedPmId: worker.userId });
    await seedAssignment(h, w.companyId, theirs.jobId, worker.userId, w.ceo.userId);
    await unchanged(h, [w.companyId], async () => {
      refused(
        await call(g, 'post', '/rate-requests', asPm, {
          requestId: randomUUID(), kind: 'normal', jobId: theirs.jobId, workerId: worker.userId, amount: '1.00',
        }),
        'OWN_PAY',
      );
    });
    await life.archive(worker.userId);
    await life.reactivate(worker.userId, 'worker');
    const back = await life.comeBack(worker, 'worker');
    expect((await call(g, 'get', `/workers/me/jobs/${made.jobId}`, back)).status).toBe(200);
  });
});

describe('G3-135 a PM who returns as a worker', () => {
  it('G3-135: jobs and sites still name them; the old token is dead; management routes are 403; the CEO names another', async () => {
    const { h, g, w } = await rows.fresh();
    const pm = await addUser(h, g, w.companyId, 'pm');
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    const { jobId } = await job(h, w, { siteId, assignedPmId: pm.user.userId });
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    const before = (await operationalState(h, w.companyId)).rows;
    await life.archive(pm.user.userId);
    await life.reactivate(pm.user.userId, 'worker');
    expect((await call(g, 'get', `/jobs/${jobId}`, pm.token)).status).toBe(401);
    const token = await life.comeBack(pm.user, 'worker');
    for (const path of ['/jobs', `/jobs/${jobId}`, '/sites']) refused(await call(g, 'get', path, token), 'FORBIDDEN', path);
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    expect((await listed(g, w.tokens.ceo, '/jobs?managerUnavailable=true')).map((j) => j.jobId)).toContain(jobId);
    data(await call(g, 'post', `/jobs/${jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }));
  });
});

describe('G3-128 the reactivation prompt', () => {
  it('G3-128: the fields of 4.9, each list at most 200 and saying when it is cut; 404 and 403; no rate elsewhere', async () => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w, '8877.77');
    await h.ownerQuery(
      `WITH made AS (
         INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
         SELECT $1, gen_random_uuid(), $2, $3, 'Gate bulk', $4, DATE '2030-01-01' + i, $5 FROM generate_series(1, 201) AS i
         RETURNING job_id)
       INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by)
       SELECT $1, gen_random_uuid(), job_id, $6, $5 FROM made`,
      [w.companyId, w.clientId, w.siteId, w.pm1.userId, w.ceo.userId, worker.userId],
    );
    const pm = await addUser(h, g, w.companyId, 'pm');
    const managed = await seedJob(h, w.companyId, { siteId: w.siteId, clientId: w.clientId, createdBy: w.ceo.userId, assignedPmId: pm.user.userId, status: 'pending_closure' });
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(worker.userId);
    await life.archive(pm.user.userId);
    h.logs.clear();
    const prompt = async (userId: string) => data(await call(g, 'get', `/auth/users/${userId}/reactivation`, w.tokens.ceo)).work;
    await unchanged(h, [w.companyId], async () => {
      const work = await prompt(worker.userId);
      expect(work.profile).toEqual({ type: 'worker', classification: 'employee', baseRate: '8877.77' });
      expect([work.assignments.items.length, work.assignments.truncated]).toEqual([200, true]);
      expect(Object.keys(work.assignments.items[0]).sort()).toEqual(['assignmentId', 'jobId', 'jobName', 'jobStatus', 'overrideRate']);
      expect([work.assignments.items[0].jobName, work.assignments.items[0].jobStatus]).toEqual(['Gate bulk', 'draft']);
      expect([work.managedJobs, work.managedSites, work.openShift]).toEqual([{ items: [], truncated: false }, { items: [], truncated: false }, null]);
      const theirs = await prompt(pm.user.userId);
      expect(theirs.managedJobs).toEqual({ items: [{ jobId: managed, name: 'Gate Job', status: 'pending_closure' }], truncated: false });
      expect(theirs.managedSites).toEqual({ items: [{ siteId, name: MARKERS.siteName }], truncated: false });
      refused(await call(g, 'get', `/auth/users/${randomUUID()}/reactivation`, w.tokens.ceo), 'NOT_FOUND');
      const b = await seedOperational(h);
      refused(await call(g, 'get', `/auth/users/${b.worker1.userId}/reactivation`, w.tokens.ceo), 'NOT_FOUND');
      for (const token of [w.tokens.pm1, w.tokens.worker1]) refused(await call(g, 'get', `/auth/users/${worker.userId}/reactivation`, token), 'FORBIDDEN');
    });
    const held = (value: unknown) => JSON.stringify(value).includes('8877.77');
    expect(h.logs.lines().filter(held)).toEqual([]);
    expect([...(await auditEntries(h, w.companyId)).filter(held), ...(await recordedEvents(h, w.companyId)).filter(held)]).toEqual([]);
  });
});

describe('G3-131 a job whose PM is archived', () => {
  it('G3-131: the CEO runs it and finds it; another PM is 403 until named', async () => {
    const { h, g, w } = await rows.fresh();
    const pm = await addUser(h, g, w.companyId, 'pm');
    const second = await addUser(h, g, w.companyId, 'ceo');
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    const their = async (status: JobStatus, assignedPmId = pm.user.userId) =>
      (await job(h, w, { siteId, assignedPmId, status, workers: [w.worker1.userId, w.worker2.userId] }));
    const draft = await their('draft');
    const active = await their('active');
    const done = await their('pending_closure');
    const closed = await their('closed');
    const spare = await their('scheduled');
    const seconds = await job(h, w, { assignedPmId: second.user.userId });
    const secondSite = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: second.user.userId });
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(pm.user.userId);
    const unavailable = async (path: '/jobs' | '/sites') =>
      (await listed(g, w.tokens.ceo, `${path}?managerUnavailable=true`)).map((r) => r.jobId ?? r.siteId);
    const jobs = await unavailable('/jobs');
    for (const made of [draft, active, done, spare]) expect(jobs).toContain(made.jobId);
    expect(jobs).not.toContain(closed.jobId);
    expect(jobs).not.toContain(w.jobs.draft);
    expect(await unavailable('/sites')).toContain(siteId);
    expect(await unavailable('/sites')).not.toContain(w.siteId);
    refused(await call(g, 'get', '/jobs?managerUnavailable=true', w.tokens.pm2), 'FORBIDDEN');
    refused(await call(g, 'patch', `/jobs/${draft.jobId}`, w.tokens.pm2, { title: 'Gate P2' }), 'FORBIDDEN');

    const run = async (path: string, body: unknown = {}, status = 200) => data(await call(g, 'post', path, w.tokens.ceo, body), status, path);
    data(await call(g, 'patch', `/jobs/${draft.jobId}`, w.tokens.ceo, { title: 'Gate by CEO' }));
    await run(`/jobs/${draft.jobId}/dates`, { scheduledDate: day(950), scheduledEndDate: null });
    const extra = await addWorker(h, w);
    const added = await run(`/jobs/${draft.jobId}/assignments`, { workerId: extra.userId }, 201);
    await run(`/jobs/${draft.jobId}/assignments/${added.assignmentId}/rate`, { rate: '31.00' });
    await run(`/jobs/${draft.jobId}/assignments/${added.assignmentId}/remove`);
    await run(`/jobs/${active.jobId}/pending-closure`);
    await run(`/jobs/${done.jobId}/reopen`);
    await run(`/jobs/${spare.jobId}/cancel`);
    await run(`/jobs/${draft.jobId}/pm`, { assignedPmId: w.pm2.userId });
    data(await call(g, 'patch', `/jobs/${draft.jobId}`, w.tokens.pm2, { title: 'Gate P2' }));
    expect(await unavailable('/jobs')).not.toContain(draft.jobId);

    g.clock.advanceSteps();
    await life.archive(second.user.userId, again(g));
    expect(await unavailable('/jobs')).toContain(seconds.jobId);
    expect(await unavailable('/sites')).toContain(secondSite);
    await life.reactivate(pm.user.userId, 'pm');
    expect(await unavailable('/jobs')).toContain(done.jobId);
    expect(await unavailable('/sites')).toContain(siteId);
  });
});

describe('G3-133 an archived person keeps their name', () => {
  it('G3-133: job, schedule, assignments, worker list and site mark them; no picker offers them', async () => {
    const { h, g, w } = await rows.fresh();
    const pm = await addUser(h, g, w.companyId, 'pm');
    const worker = await addWorker(h, w);
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    const { jobId } = await job(h, w, { siteId, assignedPmId: pm.user.userId, from: day(0), status: 'scheduled', workers: [worker.userId, w.worker1.userId] });
    await lifecycle(h, g, w.companyId, w.tokens.ceo).archive(worker.userId);
    await lifecycle(h, g, w.companyId, w.tokens.ceo).archive(pm.user.userId);
    const mark = (person: any) => [person.userId, person.archived, typeof person.displayName === 'string' && person.displayName.length > 0];
    const read = async (path: string) => data(await call(g, 'get', path, w.tokens.ceo), 200, path);
    expect(mark((await read(`/jobs/${jobId}`)).assignedPm)).toEqual([pm.user.userId, true, true]);
    expect(mark((await read(`/sites/${siteId}`)).assignedPm)).toEqual([pm.user.userId, true, true]);
    const crew = [[worker.userId, true, true], [w.worker1.userId, false, true]].sort();
    expect((await read(`/jobs/${jobId}/assignments`)).map((a: any) => mark(a.worker)).sort()).toEqual(crew);
    const entry = (await listed(g, w.tokens.ceo, `/schedule?from=${day(0)}&to=${day(0)}`)).find((e) => e.jobId === jobId);
    expect(entry.crew.map(mark).sort()).toEqual(crew);
    expect(mark(await read(`/workers/${worker.userId}`))).toEqual([worker.userId, true, true]);
    for (const path of ['/workers/assignable', '/workers/managers']) {
      const offered = (await listed(g, w.tokens.ceo, path)).map((r) => r.userId);
      expect(offered).not.toContain(worker.userId);
      expect(offered).not.toContain(pm.user.userId);
    }
  });
});

describe('G3-134, 142 the calendar', () => {
  // One instant for the test and the product, so that midnight cannot pass between a job's date and "today".
  const oneDay = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A worker's jobs of every kind the row names, seeded as the owner. */
  async function calendar({ h, g, w }: Awaited<ReturnType<typeof rows.fresh>>, pmId?: string) {
    const worker = await addWorker(h, w);
    const manager = pmId ?? w.pm1.userId;
    const make = async (from: number, to: number | undefined, status: JobStatus) =>
      job(h, w, { assignedPmId: manager, from: day(from), ...(to === undefined ? {} : { to: day(to) }), status, workers: [worker.userId] });
    const jobs = {
      closed: await make(-40, -38, 'closed'),
      cancelled: await make(-37, -35, 'cancelled'),
      closedWhileAway: await make(-34, -32, 'pending_closure'),
      removed: await make(-1, 1, 'scheduled'),
      remade: await make(-1, 1, 'scheduled'),
      inside: await make(0, 2, 'scheduled'),
      overdueActive: await make(-30, -28, 'active'),
      overdueNever: await make(-27, -25, 'scheduled'),
      overdueOneDay: await make(-1, undefined, 'scheduled'),
      overdueRemoved: await make(-24, -22, 'active'),
      doneToday: await make(-2, 2, 'active'),
      donePast: await make(-21, -20, 'pending_closure'),
    };
    await removeAssignment(h, w.companyId, jobs.removed.assignments[0]!, w.ceo.userId);
    await removeAssignment(h, w.companyId, jobs.overdueRemoved.assignments[0]!, w.ceo.userId);
    await removeAssignment(h, w.companyId, jobs.remade.assignments[0]!, w.ceo.userId);
    await seedAssignment(h, w.companyId, jobs.remade.jobId, worker.userId, w.ceo.userId);
    return { h, g, w, worker, jobs, id: (name: keyof typeof jobs) => jobs[name].jobId };
  }

  it('G3-134: today, a wide window and a past one, before and after the worker returns', async () => {
    oneDay();
    const c = await calendar(await rows.fresh());
    const { h, g, w, worker, id } = c;
    type Name = keyof typeof c.jobs;
    const these = Object.keys(c.jobs).map((n) => id(n as Name));
    /** The CEO's schedule for the three windows, as far as it holds these jobs. */
    const scheduled = async () => {
      const found: string[][] = [];
      for (const [from, to] of [[0, 0], [-41, 20], [-21, -20]] as const) {
        const entries = await listed(g, w.tokens.ceo, `/schedule?from=${day(from)}&to=${day(to)}`);
        found.push(entries.map((e) => e.jobId as string).filter((j) => these.includes(j)).sort());
      }
      return found;
    };
    const exactly = (...names: Name[]) => names.map(id).sort();
    const atZero: Name[] = ['overdueActive', 'overdueNever', 'overdueOneDay', 'overdueRemoved', 'removed', 'remade', 'inside', 'doneToday'];
    expect(await scheduled()).toEqual([exactly(...atZero), exactly(...atZero, 'closedWhileAway', 'donePast'), exactly('donePast')]);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(worker.userId);
    await moveJob(h, w.companyId, id('closedWhileAway'), 'closed', w.ceo.userId);
    await moveJob(h, w.companyId, id('doneToday'), 'pending_closure', w.ceo.userId);
    await life.reactivate(worker.userId, 'worker');
    const token = await life.comeBack(worker, 'worker');
    const mine = async (from: number, to: number) => listed(g, token, `/workers/me/jobs?from=${day(from)}&to=${day(to)}`);
    const ids = (entries: any[]) => entries.map((e) => e.jobId).sort();
    const overdue = ['overdueActive', 'overdueNever', 'overdueOneDay'] as const;
    const current = ['inside', 'remade', 'doneToday', ...overdue] as const;

    const today = await mine(0, 0);
    expect(ids(today)).toEqual(current.map(id).sort());
    expect(today.filter((e) => e.overdue).map((e) => e.jobId).sort()).toEqual(overdue.map(id).sort());
    expect(today.find((e) => e.jobId === id('doneToday')).status).toBe('pending_closure');
    expect(ids(await mine(-41, 20))).toEqual([...current, 'donePast'].map((n) => id(n as keyof typeof c.jobs)).sort());
    // Past window after the overdue jobs' ends: no overdue row, the finished one on its dates.
    expect(ids(await mine(-21, -20))).toEqual([id('donePast')]);
    for (const name of ['closed', 'cancelled', 'closedWhileAway', 'removed', 'overdueRemoved'] as const) {
      refused(await call(g, 'get', `/workers/me/jobs/${id(name)}`, token), 'NOT_FOUND', name);
    }
    const schedule = await listed(g, w.tokens.ceo, `/schedule?from=${day(0)}&to=${day(0)}`);
    const kept = schedule.find((e) => e.jobId === id('overdueRemoved'));
    expect([kept.overdue, kept.crew.map((p: any) => p.userId)]).toEqual([true, []]);
    // The same as before, but for the job closed meanwhile.
    expect(await scheduled()).toEqual([exactly(...atZero), exactly(...atZero, 'donePast'), exactly('donePast')]);
  });

  it('G3-142: overdue jobs reach every CEO and PM when today is asked, a worker their own, and no other company', async () => {
    oneDay();
    const scene = await rows.fresh();
    const { h, g, w } = scene;
    const pm = await addUser(h, g, w.companyId, 'pm');
    const c = await calendar(scene, pm.user.userId);
    const b = await seedOperational(h);
    const theirs = await seedJob(h, b.companyId, {
      siteId: b.siteId, clientId: b.clientId, createdBy: b.ceo.userId, assignedPmId: b.pm1.userId, from: day(-10), status: 'active',
    });
    const other = (await job(h, w, { from: day(-12), status: 'active', assignedPmId: w.pm2.userId, workers: [w.worker2.userId] })).jobId;
    const future = (await job(h, w, { from: day(40), status: 'scheduled', workers: [w.worker2.userId] })).jobId;
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(pm.user.userId);
    await life.reactivate(pm.user.userId, 'pm');
    const pm1 = await life.comeBack(pm.user, 'pm');
    const own = [c.id('overdueActive'), c.id('overdueNever'), c.id('overdueOneDay')];
    const all = [...own, c.id('overdueRemoved'), other];
    // `closed` and `cancelled` are never returned; `pending_closure` only on its own dates (4.12).
    const gone = [c.id('closed'), c.id('cancelled')];
    const finished = [c.id('closedWhileAway'), c.id('donePast')];
    const window = async (token: string, path: string, from: number, to: number) =>
      (await listed(g, token, `${path}?from=${day(from)}&to=${day(to)}`)).map((e) => e.jobId as string);
    for (const token of [w.tokens.ceo, pm1, w.tokens.pm2]) {
      const now = await window(token, '/schedule', 0, 0);
      expect(now).toEqual(expect.arrayContaining(all));
      for (const hidden of [...gone, ...finished, theirs, future]) expect(now).not.toContain(hidden);
      const past = await window(token, '/schedule', -40, -3);
      expect([...past].sort()).toEqual(
        [...finished, c.id('overdueActive'), c.id('overdueNever'), c.id('overdueRemoved'), other].sort(),
      );
    }
    const workerToken = (await g.signIn(c.worker)).accessToken;
    const now = await window(workerToken, '/workers/me/jobs', 0, 0);
    expect(now).toEqual(expect.arrayContaining(own));
    for (const hidden of [other, theirs, c.id('overdueRemoved'), ...gone, ...finished]) expect(now).not.toContain(hidden);
    expect((await window(workerToken, '/workers/me/jobs', -40, -3)).sort()).toEqual(
      [...finished, c.id('overdueActive'), c.id('overdueNever')].sort(),
    );
  });
});
