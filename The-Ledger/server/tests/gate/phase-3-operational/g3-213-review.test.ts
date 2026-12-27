/**
 * Closed doors and repeats of part 3.2, a requester who is not active, ids of another company that are only compared,
 * and London's date: G3-15, 16, 19, 26, 51, 61, 62, 118, 128, 134, 149, 151, 154, 176.
 * Spec: docs/backend/phases/PHASE-3-operational.md 4.2, 4.9, 4.11, 4.12, 4.13, 6.4, 8, 9.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bounded, deferred } from '../../support/latch.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_USER } from '../../support/phase2/seed.ts';
import { call, tokenOf, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, addWorker, bench, data, job, loss, newCancellation, newJob, newRateRequest, refused,
} from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';
import {
  auditEntries, recordedEvents, seedClient, seedOperational, seedSite, seedWorkerProfile, seedWorkerRate,
} from '../../support/phase3/part-1.ts';
import {
  day, moveJob, seedCancellationRequest, seedJob, seedJobRate, seedRateRequest,
} from '../../support/phase3/part-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import { seedUser } from '../../support/users.ts';

const rows = bench();
const LOCK_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';

describe('G3-16 a job that is pending closure', () => {
  it('G3-16: a date change and an assignment are INVALID_TRANSITION, and write nothing', async () => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs.pending_closure;
    await unchanged(h, [w.companyId], async () => {
      for (const token of [w.tokens.pm1, w.tokens.ceo]) {
        refused(await call(g, 'post', `/jobs/${jobId}/dates`, token, { scheduledDate: day(1800), scheduledEndDate: null }), 'INVALID_TRANSITION');
        refused(await call(g, 'post', `/jobs/${jobId}/assignments`, token, { workerId: w.worker2.userId }), 'INVALID_TRANSITION');
      }
    });
  });
});

describe('G3-154 a cancellation request decided twice', () => {
  it.each(['approve', 'decline', 'withdraw'] as const)('G3-154: after %s, the same again is 200 and writes nothing; another decision is 409', async (first) => {
    const { h, g, w } = await rows.fresh();
    const second = await addUser(h, g, w.companyId, 'ceo');
    const path = `/cancellation-requests/${w.cancellationRequestId}`;
    const by = first === 'withdraw' ? w.tokens.pm1 : w.tokens.ceo;
    const made = data(await call(g, 'post', `${path}/${first}`, by, {}));
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', `${path}/${first}`, by, {}))).toEqual(made);
      for (const other of ['approve', 'decline'] as const) {
        if (other !== first) refused(await call(g, 'post', `${path}/${other}`, w.tokens.ceo, {}), 'REQUEST_NOT_PENDING', other);
      }
      if (first !== 'withdraw') refused(await call(g, 'post', `${path}/withdraw`, w.tokens.pm1, {}), 'REQUEST_NOT_PENDING', 'withdraw');
      // The same decision by another person is not a repeat.
      if (first !== 'withdraw') refused(await call(g, 'post', `${path}/${first}`, second.token, {}), 'REQUEST_NOT_PENDING', 'second CEO');
    });
  });
});

describe('G3-61 and 62 sent again after the row was edited, or for something else', () => {
  it('G3-62: a job: 200 with the row as it now is; the same creator and id with another site is ID_IN_USE', async () => {
    const { h, g, w } = await rows.fresh();
    const body = newJob(w);
    data(await call(g, 'post', '/jobs', w.tokens.pm1, body), 201);
    data(await call(g, 'patch', `/jobs/${body.jobId}`, w.tokens.pm1, { title: 'Gate renamed' }));
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', '/jobs', w.tokens.pm1, body)).title).toBe('Gate renamed');
      refused(await call(g, 'post', '/jobs', w.tokens.pm1, { ...body, siteId: w.emptySiteId }), 'ID_IN_USE');
    });
  });

  it('G3-62: a cancellation request: 200 with the row as it now is; the same id for another job is ID_IN_USE', async () => {
    const { h, g, w } = await rows.fresh();
    const body = newCancellation(w.spareActiveId);
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, body), 201);
    data(await call(g, 'post', `/cancellation-requests/${body.requestId}/decline`, w.tokens.ceo, { note: 'Gate no' }));
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, body)).status).toBe('declined');
      refused(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, { ...body, jobId: w.jobs.active }), 'ID_IN_USE');
    });
  });

  it.each(['one person', 'two people'] as const)('G3-61: an assignment sent twice at once by %s: one row, one entry, one event', async (who) => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w);
    const tokens = [w.tokens.pm1, who === 'one person' ? w.tokens.pm1 : w.tokens.ceo];
    // One account's two requests run in turn on its own row, so that is where they are held.
    const hold = who === 'one person' ? await holdThenCommit(h, LOCK_USER, [w.pm1.userId]) : await holdThenCommit(h, LOCK_JOB, [jobId]);
    let answers: Array<Promise<Response>> = [];
    try {
      answers = tokens.map((token) => start(call(g, 'post', `/jobs/${jobId}/assignments`, token, { workerId: w.worker2.userId })));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const got = await Promise.all(answers);
    expect(got.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(got[0]!.body.data.assignmentId).toBe(got[1]!.body.data.assignmentId);
    const made = await h.ownerQuery('SELECT 1 FROM operational.job_assignments WHERE job_id = $1', [jobId]);
    expect(made.rows.length).toBe(1);
    expect((await auditEntries(h, w.companyId, { type: 'job_worker_assigned', sourceObjectId: jobId })).length).toBe(1);
    const events = await recordedEvents(h, w.companyId, { sourceObjectId: jobId });
    expect(events.filter((e) => e.event_type === 'WorkerAssignedToJob').length).toBe(1);
  });
});

describe('G3-151 a requester who is no longer active', () => {
  it.each(['demoted', 'invited'] as const)('G3-151: the requester %s: neither kind can be approved', async (what) => {
    const { h, g, w } = await rows.fresh();
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(w.pm1.userId);
    await life.reactivate(w.pm1.userId, what === 'demoted' ? 'worker' : 'pm');
    if (what === 'demoted') await life.comeBack(w.pm1, 'worker');
    for (const [path, body] of [
      [`/rate-requests/${w.rateRequestId}`, { normalRateId: w.rateId }],
      [`/cancellation-requests/${w.cancellationRequestId}`, {}],
    ] as const) {
      expect(data(await call(g, 'get', path, w.tokens.ceo)).blocker).toBe('requester_inactive');
      await unchanged(h, [w.companyId], async () => {
        expect(refused(await call(g, 'post', `${path}/approve`, w.tokens.ceo, body), 'REQUEST_BLOCKED').blocker).toBe('requester_inactive');
      });
    }
  });

  it('G3-151: a rate request on a job that is pending closure can still be approved', async () => {
    const { h, g, w } = await rows.fresh();
    const requestId = await seedRateRequest(h, w.companyId, {
      jobId: w.spareActiveId, workerId: w.worker1.userId, requestedBy: w.pm1.userId, kind: 'special',
    });
    data(await call(g, 'post', `/jobs/${w.spareActiveId}/pending-closure`, w.tokens.pm1, {}));
    const view = data(
      await call(g, 'post', `/rate-requests/${requestId}/approve`, w.tokens.ceo, { normalRateId: w.rateId, specialRateRowId: null }),
    );
    expect(view.status).toBe('approved');
  });
});

describe('G3-149 a special amount already in force', () => {
  it('G3-149: approving it writes no row and links the special row found', async () => {
    const { h, g, w } = await rows.fresh();
    await seedJobRate(h, w.companyId, w.spareActiveId, w.worker1.userId, w.ceo.userId, '8844.44');
    const read = async () =>
      (await h.ownerQuery<{ job_rate_id: string }>('SELECT job_rate_id FROM operational.job_worker_rates WHERE job_id = $1', [w.spareActiveId])).rows;
    const [inForce] = await read();
    const body = newRateRequest(w, { jobId: w.spareActiveId, kind: 'special', amount: '8844.44' });
    data(await call(g, 'post', '/rate-requests', w.tokens.pm1, body), 201);
    data(
      await call(g, 'post', `/rate-requests/${body.requestId}/approve`, w.tokens.ceo, {
        normalRateId: w.rateId, specialRateRowId: inForce!.job_rate_id,
      }),
    );
    expect(await read()).toEqual([inForce]);
    const link = await h.ownerQuery('SELECT job_rate_id FROM operational.rate_requests WHERE request_id = $1', [body.requestId]);
    expect(link.rows).toEqual([inForce]);
  });
});

describe("G3-15 a PM's reads over planted rates", () => {
  it('G3-15: the schedule, jobs, assignments, workers and site hold no rate and no rate key', async () => {
    const { h, g, w } = await rows.fresh();
    const jobId = w.jobs.scheduled;
    await seedJobRate(h, w.companyId, jobId, w.worker1.userId, w.ceo.userId, '8833.33');
    const { scheduledDate } = data(await call(g, 'get', `/jobs/${jobId}`, w.tokens.ceo));
    const rateKeys = (value: unknown): string[] =>
      typeof value !== 'object' || value === null
        ? []
        : Object.entries(value).flatMap(([key, inner]) => [...(/rate/i.test(key) ? [key] : []), ...rateKeys(inner)]);
    const paths = [
      `/schedule?from=${scheduledDate}&to=${scheduledDate}`, `/jobs/${jobId}`, '/jobs?limit=100', `/jobs/${jobId}/assignments`,
      `/workers/${w.worker1.userId}`, `/sites/${w.siteId}`, '/workers/assignable',
    ];
    for (const path of paths) {
      const res = await call(g, 'get', path, w.tokens.pm1);
      data(res, 200, path);
      expect([path, rateKeys(res.body), JSON.stringify(res.body).includes('8833.33')]).toEqual([path, [], false]);
    }
    const [entry] = data(await call(g, 'get', paths[0]!, w.tokens.pm1)).filter((e: any) => e.jobId === jobId);
    expect(entry.crew.map((p: any) => p.userId)).toEqual([w.worker1.userId]);
  });
});

describe('G3-176 the wait a refusal names', () => {
  it.each([['day', 50, 1, 20], ['week', 100, 30, 130]] as const)(
    'G3-176: the %s limit: Retry-After equals details.retryAfterSeconds, withdrawn requests counted',
    async (_window, n, newestHours, spreadHours) => {
      const { h, g, w } = await rows.fresh();
      // The world holds two pending requests already.
      await h.ownerQuery(
        `INSERT INTO operational.cancellation_requests
           (company_id, request_id, job_id, reason, requested_by, requested_at, status, decided_by, decided_at)
         SELECT $1, gen_random_uuid(), $2, 'Gate old', $3, now() - make_interval(secs => $5::float8 * 3600 + ($6::float8 * 3600 * i) / $4), 'withdrawn', $3, now()
           FROM generate_series(1, $4::int) AS i`,
        [w.companyId, w.spareActiveId, w.pm1.userId, n, newestHours, spreadHours],
      );
      const res = await call(g, 'post', '/cancellation-requests', w.tokens.pm1, newCancellation(w.spareActiveId));
      const { retryAfterSeconds } = refused(res, 'REQUEST_LIMIT');
      expect(Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0).toBe(true);
      expect(res.headers['retry-after']).toBe(String(retryAfterSeconds));
    },
  );
});

describe("G3-154 the reason of a cancel that is not of an active job", () => {
  it('G3-154: a draft and a scheduled job keep their reason out of the history and the logs', async () => {
    const { h, g, w } = await rows.fresh();
    for (const [status, who] of [['draft', 'ceo'], ['scheduled', 'pm1']] as const) {
      h.logs.clear();
      const reason = `Gate private reason ${status}`;
      data(await call(g, 'post', `/jobs/${w.jobs[status]}/cancel`, w.tokens[who], { reason }));
      expect(data(await call(g, 'get', `/jobs/${w.jobs[status]}`, w.tokens.ceo)).cancellationReason).toBe(reason);
      const history = JSON.stringify([await auditEntries(h, w.companyId), await recordedEvents(h, w.companyId)]);
      expect(history).toContain(w.jobs[status]);
      expect(history).not.toContain(reason);
      expect(h.logs.raw()).not.toContain(reason);
    }
  });
});

describe('G3-118 through lockJobForSubmission itself', () => {
  type Locked = (uow: unknown, jobId: string) => Promise<string | { status: string } | null>;
  const status = (found: Awaited<ReturnType<Locked>>) => (typeof found === 'object' && found !== null ? found.status : found);

  it.each(['the intake', 'the cancel'] as const)('G3-118: %s first', async (first) => {
    const { h, g, w } = await rows.fresh();
    const { jobId } = await job(h, w, { status: 'active', workers: [w.worker1.userId] });
    const r = await operationalRunner(h);
    const lock = r.index.lockJobForSubmission as Locked;
    const cancel = () => call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate' });
    const held = deferred<void>();
    const release = deferred<void>();
    if (first === 'the intake') {
      const intake = r.unit('identity', w.ceo, async (uow) => {
        const found = await lock(uow, jobId);
        held.resolve();
        await release.promise;
        return found;
      });
      try {
        await bounded(held.promise, undefined, 'the job was not locked');
        const answer = start(cancel());
        await waitForLockWaiters(h, 1);
        g.reviewer.pending.set(jobId, { timesheet: 1, report: 0, expense: 0 });
        release.resolve();
        refused(await answer, 'PENDING_SUBMISSIONS');
      } finally {
        release.resolve();
      }
      expect(status(await intake)).toBe('active');
    } else {
      g.reviewer.before = async (asked) => {
        if (asked !== jobId) return;
        held.resolve();
        await release.promise;
      };
      try {
        const answer = start(cancel());
        await bounded(held.promise, undefined, 'the port was not asked');
        const intake = r.unit('identity', w.ceo, (uow) => lock(uow, jobId));
        await waitForLockWaiters(h, 1);
        release.resolve();
        data(await answer);
        expect(status(await intake)).toBe('cancelled');
      } finally {
        release.resolve();
        g.reviewer.before = undefined;
      }
    }
  });
});

describe('G3-19 ids of another company that are only compared', () => {
  async function two() {
    const { h, g, w } = await rows.fresh();
    const b = await seedOperational(h);
    const token = await tokenOf(g, b.ceo);
    const bJob = (from: number, status: 'draft' | 'active', workers: string[]) =>
      job(h, b as unknown as Parameters<typeof job>[1], { from: day(from), status, workers });
    return { h, g, w, b, token, bJob };
  }

  it("G3-19: B naming A's pair in overrideConflicts is answered as with a made-up one", async () => {
    const { h, g, w, b, token, bJob } = await two();
    const other = await bJob(1810, 'draft', [b.worker1.userId]);
    const target = await bJob(1810, 'draft', []);
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const pair of [{ workerId: w.worker1.userId, jobId: w.jobs.draft }, { workerId: randomUUID(), jobId: randomUUID() }]) {
        const res = await call(g, 'post', `/jobs/${target.jobId}/assignments`, token, { workerId: b.worker1.userId, overrideConflicts: [pair] });
        expect(refused(res, 'SCHEDULING_CONFLICT').clashes.map((c: any) => c.jobId)).toEqual([other.jobId]);
      }
    });
  });

  it("G3-19: B acknowledging A's loss is answered as with a made-up one", async () => {
    const { h, g, w, b, token, bJob } = await two();
    const mine = await bJob(1820, 'active', [b.worker1.userId]);
    const theirs = loss();
    const own = loss();
    g.reviewer.losses.set(w.jobs.active, [theirs]);
    g.reviewer.losses.set(mine.jobId, [own]);
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const id of [theirs.submissionId, randomUUID()]) {
        const res = await call(g, 'post', `/jobs/${mine.jobId}/cancel`, token, { reason: 'Gate', acknowledgedLosses: [id] });
        expect(refused(res, 'UNRESOLVED_LOSSES').losses).toEqual([own]);
      }
    });
  });

  it("G3-19: B approving with A's rate row is RATE_CHANGED, as with a made-up one", async () => {
    const { h, g, w, b, token, bJob } = await two();
    const mine = await bJob(1830, 'draft', [b.worker1.userId]);
    const requestId = await seedRateRequest(h, b.companyId, { jobId: mine.jobId, workerId: b.worker1.userId, requestedBy: b.pm1.userId });
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const normalRateId of [w.rateId, randomUUID()]) {
        refused(await call(g, 'post', `/rate-requests/${requestId}/approve`, token, { normalRateId }), 'RATE_CHANGED');
      }
    });
  });

  it("G3-19: B approving with A's special rate row is RATE_CHANGED, as with a made-up one", async () => {
    const { h, g, w, b, token, bJob } = await two();
    await seedJobRate(h, w.companyId, w.jobs.draft, w.worker1.userId, w.ceo.userId, '8855.55');
    const theirs = (await h.ownerQuery<{ job_rate_id: string }>('SELECT job_rate_id FROM operational.job_worker_rates WHERE company_id = $1', [w.companyId])).rows[0]!;
    const mine = await bJob(1831, 'draft', [b.worker1.userId]);
    const requestId = await seedRateRequest(h, b.companyId, {
      jobId: mine.jobId, workerId: b.worker1.userId, requestedBy: b.pm1.userId, kind: 'special',
    });
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const specialRateRowId of [theirs.job_rate_id, randomUUID()]) {
        const res = await call(g, 'post', `/rate-requests/${requestId}/approve`, token, { normalRateId: b.rateId, specialRateRowId });
        refused(res, 'RATE_CHANGED');
      }
    });
  });

  it("G3-19: B's worker cannot be put on A's job by either company", async () => {
    const { h, g, w, b, token } = await two();
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const by of [w.tokens.ceo, w.tokens.pm1, token]) {
        refused(await call(g, 'post', `/jobs/${w.emptyJobId}/assignments`, by, { workerId: b.worker1.userId }), 'NOT_FOUND');
      }
    });
  });
});

describe('G3-26 the demo company: jobs, assignments, the schedule and requests', () => {
  it('G3-26: neither reads nor writes the other', async () => {
    const { h, g, w } = await rows.fresh();
    const companyId = h.ids.companyD;
    const ceo = await seedUser(h, { companyId, role: 'ceo' });
    const pm = await seedUser(h, { companyId, role: 'pm' });
    const clientId = await seedClient(h, companyId, ceo.userId);
    const siteId = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm.userId });
    const jobId = await seedJob(h, companyId, {
      siteId, clientId, createdBy: ceo.userId, assignedPmId: pm.userId, from: day(1840), status: 'active',
    });
    const requestId = await seedCancellationRequest(h, companyId, { jobId, requestedBy: pm.userId });
    const worker = await seedUser(h, { companyId, role: 'worker' });
    await seedWorkerProfile(h, companyId, worker.userId, ceo.userId);
    await seedWorkerRate(h, companyId, worker.userId, ceo.userId, { rate: '21.00' });
    const rateRequestId = await seedRateRequest(h, companyId, { jobId, workerId: worker.userId, requestedBy: pm.userId });
    const demo = { token: await tokenOf(g, ceo), jobId, clientId, siteId, requestId, rateRequestId, workerId: worker.userId };
    const real = {
      token: w.tokens.ceo, jobId: w.jobs.active, clientId: w.clientId, siteId: w.siteId, requestId: w.cancellationRequestId,
      rateRequestId: w.rateRequestId, workerId: w.worker2.userId,
    };
    const realDate = data(await call(g, 'get', `/jobs/${real.jobId}`, real.token)).scheduledDate as string;
    await unchanged(h, [companyId, w.companyId], async () => {
      for (const [me, other, date] of [[demo, real, realDate], [real, demo, day(1840)]] as const) {
        refused(await call(g, 'get', `/jobs/${other.jobId}`, me.token), 'NOT_FOUND');
        refused(await call(g, 'post', `/jobs/${other.jobId}/cancel`, me.token, { reason: 'Gate' }), 'NOT_FOUND');
        refused(await call(g, 'post', '/jobs', me.token, newJob(w, { siteId: other.siteId, clientId: other.clientId })), 'NOT_FOUND');
        refused(await call(g, 'get', `/cancellation-requests/${other.requestId}`, me.token), 'NOT_FOUND');
        refused(await call(g, 'post', `/cancellation-requests/${other.requestId}/approve`, me.token, {}), 'NOT_FOUND');
        refused(await call(g, 'get', `/rate-requests/${other.rateRequestId}`, me.token), 'NOT_FOUND');
        refused(await call(g, 'post', `/rate-requests/${other.rateRequestId}/approve`, me.token, { normalRateId: w.rateId }), 'NOT_FOUND');
        refused(await call(g, 'post', `/jobs/${me.jobId}/assignments`, me.token, { workerId: other.workerId }), 'NOT_FOUND', 'their worker');
        const ids = async (path: string) => (data(await call(g, 'get', path, me.token)) as any[]).map((r) => r.jobId);
        for (const path of [`/schedule?from=${date}&to=${date}&limit=100`, '/jobs?limit=100', '/cancellation-requests?limit=100', '/rate-requests?limit=100']) {
          expect(await ids(path), path).not.toContain(other.jobId);
        }
      }
    });
  });
});

describe('G3-128 more managed jobs and sites than a list holds', () => {
  it('G3-128: each is cut at 200 and says so', async () => {
    const { h, g, w } = await rows.fresh();
    const pm = await addUser(h, g, w.companyId, 'pm');
    await h.ownerQuery(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
       SELECT $1, gen_random_uuid(), $2, $3, 'Gate bulk', $4, DATE '2031-01-01' + i, $5 FROM generate_series(1, 201) AS i`,
      [w.companyId, w.clientId, w.siteId, pm.user.userId, w.ceo.userId],
    );
    for (let i = 0; i < 201; i += 1) await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    await lifecycle(h, g, w.companyId, w.tokens.ceo).archive(pm.user.userId);
    const { work } = data(await call(g, 'get', `/auth/users/${pm.user.userId}/reactivation`, w.tokens.ceo));
    for (const list of [work.managedJobs, work.managedSites]) expect([list.items.length, list.truncated]).toEqual([200, true]);
  });
});

describe("G3-134 today is London's date", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['2027-03-27T23:30:00Z', '2027-03-26', '2027-03-27', 'the night the clocks go forward'],
    ['2027-03-28T23:30:00Z', '2027-03-28', '2027-03-29', 'the first night of summer time, a day ahead of UTC'],
    ['2027-10-30T23:30:00Z', '2027-10-30', '2027-10-31', 'the last night of summer time, a day ahead of UTC'],
    ['2027-10-31T23:30:00Z', '2027-10-30', '2027-10-31', 'the first night of winter time'],
  ])('G3-134: at %s, a job of %s is overdue on %s (%s)', async (instant, before, today) => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w);
    const late = await job(h, w, { from: before, status: 'active', workers: [worker.userId] });
    const due = await job(h, w, { from: today, status: 'active', workers: [worker.userId] });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
    const ceo = (await g.signIn(w.ceo)).accessToken;
    const mine = (await g.signIn(worker)).accessToken;
    for (const [path, token] of [['/schedule', ceo], ['/workers/me/jobs', mine]] as const) {
      const entries = data(await call(g, 'get', `${path}?from=${today}&to=${today}&limit=100`, token), 200, path) as any[];
      const found = entries.filter((e) => [late.jobId, due.jobId].includes(e.jobId)).map((e) => [e.jobId, e.overdue]);
      expect(found.sort(), path).toEqual([[late.jobId, true], [due.jobId, false]].sort());
    }
  });
});
