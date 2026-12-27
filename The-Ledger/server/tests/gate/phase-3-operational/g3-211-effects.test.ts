/**
 * Part 3.2: what a command leaves behind, what it cannot reach, and the lists exactly: G3-18, 19, 66, 67 and 109. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.3, 4.13, 5.3, 5.7, 5.8, 6.1, 6.3 to 6.5.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { call, everyRow, unchanged, world, type Method } from '../../support/phase3/api.ts';
import {
  addWorker, bench, closer, data, gate32, job, newJob, newRateRequest, refused, type Closer, type Gate32,
} from '../../support/phase3/api-2.ts';
import { operationalState, seedClient, seedSite, seedWorkerProfile, seedWorkerRate } from '../../support/phase3/part-1.ts';
import {
  day, decideRequest, removeAssignment, seedAssignment, seedCancellationRequest, seedJob, seedRateRequest,
} from '../../support/phase3/part-2.ts';
import { seedUser } from '../../support/users.ts';
import type { Harness } from '../../support/harness.ts';

let review: Closer;
const rows = bench(async (h): Promise<Gate32> => {
  review = await closer();
  return gate32(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

type Row = Record<string, any>;
type At = { g: Gate32; h: Harness };

const done = async ({ g }: At, method: Method, path: string, token: string, body?: unknown, status = 200): Promise<any> =>
  data(await call(g, method, path, token, body), status, `${method} ${path}`);
const pick = (row: Row, like: Row): Row => Object.fromEntries(Object.keys(like).map((key) => [key, row[key]]));
const idsOf = async (g: Gate32, path: string, token: string, key: string): Promise<string[]> =>
  (await everyRow(g, path, token, 1)).map((r) => String(r[key]));
const sorted = (ids: string[]): string[] => [...ids].sort();

describe('G3-66 what a command of part 3.2 leaves is what is read back', () => {
  it('G3-66: every field of a job, through its commands', async () => {
    const at = await rows.fresh();
    const { w } = at;
    const t = w.tokens.ceo;
    const worker = await addWorker(at.h, w);
    const body = { ...newJob(w, { title: 'Gate Full Job', description: 'Gate full description', scheduledDate: day(1100), scheduledEndDate: day(1102) }) };
    const { jobId, assignedPmId, ...fields } = body as Row;
    const path = `/jobs/${jobId}`;
    const read = () => done(at, 'get', path, t);
    await done(at, 'post', '/jobs', t, body, 201);
    const made = await read();
    expect(pick(made, { ...fields, status: '' })).toEqual({ ...fields, status: 'draft' });
    expect([made.assignedPm.userId, made.completedAt, made.closedAt, made.cancelledAt]).toEqual([assignedPmId, null, null, null]);
    for (const edit of [{ title: 'Gate Other Title', description: 'Gate other description' }, { description: null }]) {
      await done(at, 'patch', path, t, edit);
      expect(pick(await read(), edit)).toEqual(edit);
    }
    for (const dates of [{ scheduledDate: day(1103), scheduledEndDate: day(1104) }, { scheduledDate: day(1105), scheduledEndDate: null }]) {
      await done(at, 'post', `${path}/dates`, t, dates);
      expect(pick(await read(), dates)).toEqual(dates);
    }
    await done(at, 'post', `${path}/assignments`, t, { workerId: worker.userId }, 201);
    await done(at, 'post', `${path}/schedule`, t, {});
    expect((await read()).status).toBe('scheduled');
    await done(at, 'post', `${path}/pm`, t, { assignedPmId: w.pm2.userId });
    expect((await read()).assignedPm.userId).toBe(w.pm2.userId);
    await done(at, 'post', `${path}/cancel`, t, { reason: 'Gate why' });
    const cancelled = await read();
    expect([cancelled.status, cancelled.cancellationReason]).toEqual(['cancelled', 'Gate why']);
    expect(cancelled.cancelledAt).toEqual(expect.any(String));
  });

  it('G3-66: pending closure, reopening and closing', async () => {
    const at = await rows.fresh();
    const { w } = at;
    const t = w.tokens.ceo;
    const { jobId } = await job(at.h, w, { status: 'active', workers: [w.worker1.userId] });
    const read = () => done(at, 'get', `/jobs/${jobId}`, t);
    await done(at, 'post', `/jobs/${jobId}/pending-closure`, t, {});
    const pending = await read();
    expect([pending.status, typeof pending.completedAt]).toEqual(['pending_closure', 'string']);
    await done(at, 'post', `/jobs/${jobId}/reopen`, t, {});
    const again = await read();
    expect([again.status, again.completedAt]).toEqual(['active', null]);
    await done(at, 'post', `/jobs/${jobId}/pending-closure`, t, {});
    await done(at, 'post', `/__close/${jobId}`, t, { notes: 'Gate closing words' });
    const closed = await read();
    expect([closed.status, closed.closureNotes, closed.closedBy.userId, typeof closed.closedAt]).toEqual(['closed', 'Gate closing words', w.ceo.userId, 'string']);
  });

  it('G3-66: an assignment, its special rate and its removal, and an archived site', async () => {
    const at = await rows.fresh();
    const { w } = at;
    const t = w.tokens.ceo;
    const { jobId } = await job(at.h, w);
    const list = `/jobs/${jobId}/assignments`;
    const made = await done(at, 'post', list, t, { workerId: w.worker2.userId }, 201);
    const held = async (): Promise<Row[]> => (await everyRow(at.g, list, t, 1)) as Row[];
    expect((await held()).map((a) => [a.assignmentId, a.worker.userId, a.removedAt, a.overrideRate])).toEqual([[made.assignmentId, w.worker2.userId, null, null]]);
    const rate = `${list}/${made.assignmentId}/rate`;
    await done(at, 'post', rate, t, { rate: '31.07' });
    expect((await held()).map((a) => [Number(a.overrideRate), a.rateCurrency])).toEqual([[31.07, 'GBP']]);
    await done(at, 'post', rate, t, { rate: null });
    expect((await held()).map((a) => a.overrideRate)).toEqual([null]);
    await done(at, 'post', `${list}/${made.assignmentId}/remove`, t);
    expect((await held()).map((a) => [a.assignmentId, typeof a.removedAt])).toEqual([[made.assignmentId, 'string']]);

    await done(at, 'post', `/sites/${w.emptySiteId}/archive`, t);
    const site = await done(at, 'get', `/sites/${w.emptySiteId}`, t);
    expect([site.status, typeof site.archivedAt]).toEqual(['archived', 'string']);
  });

  it.each(['approve', 'decline', 'withdraw'] as const)('G3-66: a rate request and a cancellation request: ask, then %s', async (verb) => {
    const at = await rows.fresh();
    const { w } = at;
    const worker = await addWorker(at.h, w);
    const one = await job(at.h, w, { status: 'active', workers: [worker.userId] });
    const asked = { requestId: randomUUID(), kind: 'normal', jobId: one.jobId, workerId: worker.userId, amount: '41.17', note: 'Gate asking' };
    const special = { ...asked, requestId: randomUUID(), kind: 'special', amount: '42.19' };
    const cancel = { requestId: randomUUID(), jobId: one.jobId, reason: 'Gate stop' };
    const token = verb === 'withdraw' ? w.tokens.pm1 : w.tokens.ceo;
    const note = verb === 'withdraw' ? {} : { note: 'Gate answer' };
    const status = { approve: 'approved', decline: 'declined', withdraw: 'withdrawn' }[verb];
    const decider = verb === 'withdraw' ? w.pm1.userId : w.ceo.userId;
    const check = async (path: string, more: Row) => {
      const read = await done(at, 'get', path, w.tokens.ceo);
      expect(pick(read, more)).toEqual(more);
      expect([read.status, read.decidedBy.userId, typeof read.decidedAt, read.decisionNote, read.requestedBy.userId]).toEqual([
        status, decider, 'string', verb === 'withdraw' ? null : 'Gate answer', w.pm1.userId,
      ]);
    };

    for (const body of [asked, special]) {
      const path = `/rate-requests/${body.requestId}`;
      await done(at, 'post', '/rate-requests', w.tokens.pm1, body, 201);
      const pending = await done(at, 'get', path, w.tokens.ceo);
      expect([pending.status, pending.kind, pending.worker.userId, Number(pending.amount), pending.note, pending.decidedBy]).toEqual([
        'pending', body.kind, worker.userId, Number(body.amount), 'Gate asking', null,
      ]);
      const seen = verb !== 'approve' ? {} : {
        normalRateId: pending.current.normalRateId,
        ...(body.kind === 'special' ? { specialRateRowId: pending.current.specialRateRowId } : {}),
      };
      await done(at, 'post', `${path}/${verb}`, token, { ...seen, ...note });
      await check(path, { jobId: one.jobId, kind: body.kind });
    }
    if (verb === 'approve') {
      expect(Number((await done(at, 'get', `/workers/${worker.userId}`, w.tokens.ceo)).baseRate)).toBe(41.17);
      expect((await everyRow(at.g, `/jobs/${one.jobId}/assignments`, w.tokens.ceo, 1)).map((a) => Number(a.overrideRate))).toEqual([42.19]);
    }

    const path = `/cancellation-requests/${cancel.requestId}`;
    await done(at, 'post', '/cancellation-requests', w.tokens.pm1, cancel, 201);
    const pending = await done(at, 'get', path, w.tokens.ceo);
    expect([pending.status, pending.reason, pending.jobId, pending.decidedBy]).toEqual(['pending', 'Gate stop', one.jobId, null]);
    await done(at, 'post', `${path}/${verb}`, token, note);
    await check(path, { jobId: one.jobId, reason: 'Gate stop' });
    const after = await done(at, 'get', `/jobs/${one.jobId}`, w.tokens.ceo);
    expect([after.status, after.cancellationReason]).toEqual(verb === 'approve' ? ['cancelled', 'Gate stop'] : ['active', null]);
  });
});

describe('G3-18 an assignment is reached only under its own job', () => {
  it("G3-18: its PM and the CEO naming another job's assignment under this job: 404, nothing written", async () => {
    const at = await rows.fresh();
    const { w } = at;
    const here = await job(at.h, w, { workers: [w.worker1.userId, w.worker2.userId] });
    const there = await job(at.h, w, { workers: [w.worker1.userId, w.worker2.userId] });
    const wrong = `/jobs/${here.jobId}/assignments/${there.assignments[0]}`;
    await unchanged(at.h, [w.companyId], async () => {
      for (const token of [w.tokens.pm1, w.tokens.ceo]) refused(await call(at.g, 'post', `${wrong}/remove`, token), 'NOT_FOUND');
      refused(await call(at.g, 'post', `${wrong}/rate`, w.tokens.ceo, { rate: '12.34' }), 'NOT_FOUND');
    });
    await done(at, 'post', `/jobs/${there.jobId}/assignments/${there.assignments[0]}/remove`, w.tokens.pm1);
  });
});

describe('G3-19 two companies that use the same ids, part 3.2', () => {
  it("G3-19: every write of B on the shared ids changes B's rows only, and B's lists are B's alone", async () => {
    const at = await rows.fresh();
    const { h, g, w: a } = at;
    const b = await world(h, g);
    const { companyId } = b;
    await seedWorkerProfile(h, companyId, b.worker2.userId, b.ceo.userId);
    await seedWorkerRate(h, companyId, b.worker2.userId, b.ceo.userId);
    // A has, besides the world, a second request of each kind to share.
    const rate2 = await seedRateRequest(h, a.companyId, { kind: 'special', jobId: a.jobs.scheduled, workerId: a.worker1.userId, requestedBy: a.pm1.userId });
    const cancel2 = await seedCancellationRequest(h, a.companyId, { jobId: a.jobs.scheduled, requestedBy: a.pm1.userId });

    await seedClient(h, companyId, b.ceo.userId, a.clientId);
    for (const siteId of [a.siteId, a.emptySiteId]) await seedSite(h, companyId, a.clientId, b.ceo.userId, { siteId, assignedPmId: b.pm1.userId });
    const shared = [
      [a.jobs.draft, 'draft'], [a.jobs.active, 'active'], [a.jobs.pending_closure, 'pending_closure'],
      [a.jobs.scheduled, 'scheduled'], [a.spareActiveId, 'active'], [a.jobs.closed, 'pending_closure'],
    ] as const;
    for (const [i, [jobId, status]] of shared.entries()) {
      // Assigned while a draft, then moved.
      await seedJob(h, companyId, { jobId, siteId: a.siteId, clientId: a.clientId, createdBy: b.ceo.userId, assignedPmId: b.pm1.userId, from: day(10 + 2 * i) });
      await seedAssignment(h, companyId, jobId, b.worker1.userId, b.ceo.userId, i === 0 ? { assignmentId: a.assignments.draft } : {});
      const path = ['scheduled', 'active', 'pending_closure'];
      for (const next of path.slice(0, path.indexOf(status) + 1)) {
        const completed = next === 'pending_closure' ? ', completed_at = now()' : '';
        await h.ownerQuery(`UPDATE operational.jobs SET status = $3${completed} WHERE company_id = $1 AND job_id = $2`, [companyId, jobId, next]);
      }
    }
    const worker = b.worker1.userId;
    await seedRateRequest(h, companyId, { requestId: a.rateRequestId, jobId: a.jobs.draft, workerId: worker, requestedBy: b.pm1.userId });
    await seedRateRequest(h, companyId, { requestId: rate2, kind: 'special', jobId: a.jobs.scheduled, workerId: worker, requestedBy: b.pm1.userId });
    await seedCancellationRequest(h, companyId, { requestId: a.cancellationRequestId, jobId: a.spareActiveId, requestedBy: b.pm1.userId });
    await seedCancellationRequest(h, companyId, { requestId: cancel2, jobId: a.jobs.scheduled, requestedBy: b.pm1.userId });

    const rowsOfA = async () => (await operationalState(h, a.companyId)).rows;
    const before = await rowsOfA();
    const t = b.tokens.ceo;
    const pm = b.tokens.pm1;
    const post = (path: string, body: unknown = {}, token = t, status = 200) => done(at, 'post', path, token, body, status);
    const draft = `/jobs/${a.jobs.draft}`;

    await done(at, 'patch', draft, t, { title: 'Gate B Job' });
    await post(`${draft}/dates`, { scheduledDate: day(40), scheduledEndDate: null });
    await post(`/rate-requests/${a.rateRequestId}/approve`, { normalRateId: b.rateId });
    await post(`/rate-requests/${rate2}/decline`);
    await post(`/cancellation-requests/${cancel2}/withdraw`, {}, pm);
    const added = await post(`${draft}/assignments`, { workerId: b.worker2.userId }, t, 201);
    await post(`${draft}/assignments/${a.assignments.draft}/rate`, { rate: '33.33' });
    await post(`${draft}/assignments/${a.assignments.draft}/remove`);
    await post(`${draft}/schedule`);
    await post(`${draft}/pm`, { assignedPmId: b.pm2.userId });
    await post(`/jobs/${a.jobs.active}/pending-closure`);
    await post(`/__close/${a.jobs.active}`, { notes: 'Gate B closed' });
    await post(`/jobs/${a.jobs.pending_closure}/reopen`);
    await post(`/jobs/${a.jobs.pending_closure}/pending-closure`);
    await post(`/__close/${a.jobs.closed}`, { blocked: { timesheet: 1, report: 0, expense: 0 } });
    await post(`/jobs/${a.jobs.scheduled}/cancel`, { reason: 'Gate B' });
    await post(`/cancellation-requests/${a.cancellationRequestId}/approve`);
    await post(`/sites/${a.emptySiteId}/archive`);

    expect(await rowsOfA()).toEqual(before);

    const jobs = shared.map(([jobId]) => jobId);
    const range = `from=${day(0)}&to=${day(61)}`;
    const lists: Array<[path: string, token: string, key: string, want: string[]]> = [
      ['/clients', t, 'clientId', [b.clientId, a.clientId]],
      ['/sites', t, 'siteId', [b.siteId, a.siteId, a.emptySiteId]],
      ['/jobs', t, 'jobId', jobs],
      // Scheduled, active and pending closure only (4.5).
      [`/schedule?${range}`, t, 'jobId', [a.jobs.draft, a.jobs.pending_closure, a.jobs.closed]],
      [`/workers/me/jobs?${range}`, b.tokens.worker1, 'jobId', [a.jobs.pending_closure, a.jobs.closed]],
      ['/rate-requests', t, 'requestId', [a.rateRequestId, rate2]],
      ['/cancellation-requests', t, 'requestId', [a.cancellationRequestId, cancel2]],
      [`${draft}/assignments`, t, 'assignmentId', [a.assignments.draft, added.assignmentId]],
    ];
    for (const [path, token, key, want] of lists) expect([path, sorted(await idsOf(g, path, token, key))]).toEqual([path, sorted(want)]);
    expect((await done(at, 'get', draft, t)).title).toBe('Gate B Job');
  });
});

describe('G3-109 the lists of part 3.2 and their filters, from the seed', () => {
  /** By date, then id (6.5). */
  const byDate = (list: Array<{ id: string; date: number }>): string[] =>
    [...list].sort((x, y) => x.date - y.date || (x.id < y.id ? -1 : 1)).map((x) => x.id);

  it('G3-109: jobs and the schedule, every filter, one row a page', async () => {
    const at = await rows.fresh();
    const { h, g } = at;
    const w = await world(h, g);
    const client2 = await seedClient(h, w.companyId, w.ceo.userId);
    const site2 = await seedSite(h, w.companyId, client2, w.ceo.userId, { assignedPmId: w.pm2.userId });
    const gone = await seedUser(h, { companyId: w.companyId, role: 'pm', status: 'deactivated' });
    const make = async (date: number, status: 'draft' | 'scheduled' | 'active' | 'closed' | 'cancelled', pm: string, site = w.siteId, client = w.clientId) => ({
      id: await seedJob(h, w.companyId, { siteId: site, clientId: client, createdBy: w.ceo.userId, assignedPmId: pm, from: day(date), status }),
      date,
    });
    const scheduled = [await make(10, 'scheduled', w.pm1.userId), await make(10, 'scheduled', w.pm1.userId), await make(10, 'scheduled', w.pm1.userId)];
    const draft = await make(12, 'draft', w.pm2.userId, site2, client2);
    const closed = await make(5, 'closed', w.pm1.userId);
    const cancelled = await make(20, 'cancelled', w.pm1.userId);
    const orphan = await make(8, 'active', gone.userId);
    // A finished job of an archived PM is nobody's problem (5.7).
    const past = await make(6, 'closed', gone.userId);

    const here = [...scheduled, closed, cancelled, orphan, past];
    const range = `from=${day(0)}&to=${day(30)}`;
    const lists: Array<[string, Array<{ id: string; date: number }>]> = [
      ['/jobs', [...here, draft]],
      ['/jobs?status=scheduled', scheduled],
      ['/jobs?status=draft', [draft]],
      [`/jobs?clientId=${client2}`, [draft]],
      [`/jobs?siteId=${w.siteId}`, here],
      [`/jobs?assignedPmId=${w.pm2.userId}`, [draft]],
      [`/jobs?assignedPmId=${w.pm1.userId}&status=closed`, [closed]],
      ['/jobs?managerUnavailable=true', [orphan]],
      [`/schedule?${range}`, [...scheduled, orphan]],
      [`/schedule?${range}&assignedPmId=${w.pm1.userId}`, scheduled],
      [`/schedule?${range}&assignedPmId=${w.pm2.userId}`, []],
    ];
    for (const [path, want] of lists) expect([path, await idsOf(g, path, w.tokens.ceo, 'jobId')]).toEqual([path, byDate(want)]);
    refused(await call(g, 'get', '/jobs?managerUnavailable=true', w.tokens.pm1), 'FORBIDDEN');
  });

  it('G3-109: both request lists, newest first and then by id, by status, and a PM their own; assignments by worker', async () => {
    const at = await rows.fresh();
    const { h, g } = at;
    const w = await world(h, g);
    await seedWorkerProfile(h, w.companyId, w.worker2.userId, w.ceo.userId);
    const times = ['2026-01-02T03:04:05.000001Z', '2026-01-02T03:04:05.000003Z', '2026-01-02T03:04:05.000002Z', '2026-01-02T03:04:05.000002Z', '2026-01-01T00:00:00Z'];
    const rate: Array<{ id: string; at: string }> = [];
    const cancel: Array<{ id: string; at: string }> = [];
    for (const [i, when] of times.entries()) {
      const pm = i === 4 ? w.pm2.userId : w.pm1.userId;
      const jobId = await seedJob(h, w.companyId, { siteId: w.siteId, clientId: w.clientId, createdBy: w.ceo.userId, assignedPmId: pm });
      // The first written of the two at one instant has the higher id.
      const tie = i === 2 || i === 3 ? `${i === 2 ? 'ffffffff' : '00000000'}-${randomUUID().slice(9)}` : randomUUID();
      rate.push({ id: await seedRateRequest(h, w.companyId, { requestId: tie, kind: 'special', jobId, workerId: w.worker1.userId, requestedBy: pm, requestedAt: when }), at: when });
      cancel.push({ id: await seedCancellationRequest(h, w.companyId, { requestId: tie, jobId, requestedBy: pm, requestedAt: when }), at: when });
    }
    for (const [table, list] of [['rate_requests', rate], ['cancellation_requests', cancel]] as const) {
      await decideRequest(h, table, w.companyId, list[0]!.id, 'declined', w.ceo.userId);
      const path = `/${table.replace('_', '-')}`;
      // Microseconds of one second: newest first, then the higher id.
      const want = [1, 2, 3, 0, 4].map((i) => list[i]!.id);
      expect([path, await idsOf(g, path, w.tokens.ceo, 'requestId')]).toEqual([path, want]);
      expect([path, await idsOf(g, `${path}?status=declined`, w.tokens.ceo, 'requestId')]).toEqual([path, [list[0]!.id]]);
      expect([path, await idsOf(g, `${path}?status=pending`, w.tokens.ceo, 'requestId')]).toEqual([path, want.filter((id) => id !== list[0]!.id)]);
      expect([path, await idsOf(g, path, w.tokens.pm2, 'requestId')]).toEqual([path, [list[4]!.id]]);
    }

    const jobId = await seedJob(h, w.companyId, { siteId: w.siteId, clientId: w.clientId, createdBy: w.ceo.userId, assignedPmId: w.pm1.userId });
    const assigned: Array<[worker: string, id: string]> = [];
    const add = async (workerId: string, prefix: string) => {
      const assignmentId = `${prefix}-${randomUUID().slice(9)}`;
      await seedAssignment(h, w.companyId, jobId, workerId, w.ceo.userId, { assignmentId });
      assigned.push([workerId, assignmentId]);
      return assignmentId;
    };
    // One worker twice: removed, then on again with a lower id.
    await removeAssignment(h, w.companyId, await add(w.worker1.userId, 'ffffffff'), w.ceo.userId);
    await add(w.worker2.userId, '88888888');
    await add(w.worker1.userId, '00000000');
    const want = [...assigned].sort((x, y) => (x.join() < y.join() ? -1 : 1)).map(([, id]) => id);
    expect(await idsOf(g, `/jobs/${jobId}/assignments`, w.tokens.ceo, 'assignmentId')).toEqual(want);
  });
});

describe('G3-67 the second write of an approval fails', () => {
  it.each([
    ['normal', 'operational.worker_rates'],
    ['special', 'operational.job_worker_rates'],
  ] as const)('G3-67: a %s rate approved with no INSERT on %s is 500 and the request stays pending', async (kind, table) => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    // For worker2: the world holds a pending normal rate request of PM1 for worker1 (one per requester and worker).
    const theirs = await job(h, w, { workers: [w.worker2.userId] });
    const body = newRateRequest(w, { kind, amount: '47.11', jobId: theirs.jobId, workerId: w.worker2.userId });
    await done(at, 'post', '/rate-requests', w.tokens.pm1, body, 201);
    const read = await done(at, 'get', `/rate-requests/${body.requestId}`, w.tokens.ceo);
    const seen = { normalRateId: read.current.normalRateId, ...(kind === 'special' ? { specialRateRowId: read.current.specialRateRowId } : {}) };
    const approve = () => call(g, 'post', `/rate-requests/${body.requestId}/approve`, w.tokens.ceo, seen).then((x) => x);
    await unchanged(h, [w.companyId], async () => {
      const res = await withRevoked(h, table, 'INSERT', approve);
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    expect(data(await approve()).status).toBe('approved');
  });
});

