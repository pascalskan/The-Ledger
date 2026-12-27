/**
 * Two commands, or a command and a change of the actor, that overlap in part 3.2: G3-21, 22 (the new routes), 72, 75,
 * 76, 79, 118, 122, 155. Spec: docs/backend/phases/PHASE-3-operational.md 4.10, 9.11, 9.12. A request is held on a row
 * lock the gate takes, so that the other change commits, or queues behind it, while it is under way.
 */
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Harness } from '../../support/harness.ts';
import { bounded, deferred } from '../../support/latch.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, LOCK_USER } from '../../support/phase2/seed.ts';
import { call, tokenOf, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, addWorker, bench, data, job, nameOf32, newCancellation, newJob, newRateRequest, refused, ROUTES_32, send32, type Route32,
} from '../../support/phase3/api-2.ts';
import { auditEntries, loadOperational, seedClient, seedSite } from '../../support/phase3/part-1.ts';
import { day, seedCancellationRequest, seedRateRequest } from '../../support/phase3/part-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import { seedUser } from '../../support/users.ts';

const rows = bench();

const LOCK_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';
const LOCK_SITE = 'SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE';
const LOCK_WORKER = 'SELECT 1 FROM operational.worker_profiles WHERE user_id = $1 FOR NO KEY UPDATE';
const LOCK_CLIENT = 'SELECT 1 FROM operational.clients WHERE client_id = $1 FOR NO KEY UPDATE';

/** Whoever waits, waits for a row of this module: two requests of one account would only queue on its own user row. */
async function notOnTheActor(h: Harness): Promise<void> {
  const waiting = await h.ownerQuery<{ query: string }>(
    `SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  );
  expect(waiting.rows.filter((r) => !/operational/.test(r.query)).map((r) => r.query)).toEqual([]);
}

/** Holds `lock`, sends each request once the one before is waiting on it, lets them go and answers in order. */
async function inTurn(lock: string, id: string, sends: Array<() => ReturnType<typeof call>>): Promise<Response[]> {
  const h = rows.harness();
  const hold = await holdThenCommit(h, lock, [id]);
  const answers: Array<Promise<Response>> = [];
  try {
    for (const send of sends) {
      answers.push(start(send()));
      await waitForLockWaiters(h, answers.length);
      await notOnTheActor(h);
    }
  } finally {
    await hold.release();
  }
  return Promise.all(answers);
}

describe('G3-22 the list of routes of part 3.2', () => {
  interface Layer { route?: { path: string; methods: Record<string, boolean> } }

  it('G3-22: the routers hold every route these rows go through', async () => {
    const { operationalModule } = await loadOperational();
    const anything = { ports: { get: () => ({}), find: () => undefined } } as never;
    const found: string[] = [];
    for (const [prefix, build] of Object.entries(operationalModule.apiRouters ?? {})) {
      for (const { route } of (build(anything) as unknown as { stack: Layer[] }).stack) {
        if (route === undefined) continue;
        const path = `${prefix}${route.path === '/' ? '' : route.path}`;
        for (const method of Object.keys(route.methods)) found.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(ROUTES_32.map(nameOf32).filter((name) => !found.includes(name))).toEqual([]);
  });
});

const writes = ROUTES_32.filter((r) => r.method !== 'get').map((r) => [nameOf32(r), r] as const);

describe('G3-22 the actor changes while a write of part 3.2 is under way', () => {
  const held = async (r: Route32) => {
    const { h, g, w } = await rows.fresh();
    const ceoOnly = !r.roles.includes('pm');
    const user = ceoOnly ? await seedUser(h, { companyId: w.companyId, role: 'ceo' }) : w.pm1;
    const token = ceoOnly ? await tokenOf(g, user) : w.tokens.pm1;
    const hold = await holdThenCommit(h, ceoOnly ? LOCK_GUARD_AND_USER : LOCK_USER, [user.userId]);
    return { h, g, w, user, token, hold, newRole: ceoOnly ? 'pm' : 'worker' };
  };

  it.each(writes)('G3-22: control, %s held and released succeeds', async (_name, r) => {
    const { h, g, w, token, hold } = await held(r);
    let answer: Promise<Response>;
    try {
      answer = start(send32(g, r.on(w), token));
      await waitForLockWaiters(h, 1);
    } finally {
      await hold.release();
    }
    data(await answer, r.ok, nameOf32(r));
  });

  describe.each(['demoted', 'deactivated'])('the actor is %s', (change) => {
    it.each(writes)('G3-22: %s is 403 and writes nothing', async (_name, r) => {
      const { h, g, w, user, token, hold, newRole } = await held(r);
      await unchanged(h, [w.companyId], async () => {
        let answer: Promise<Response>;
        try {
          answer = start(send32(g, r.on(w), token));
          await waitForLockWaiters(h, 1);
          await hold.commit(
            change === 'demoted'
              ? ['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, newRole]]
              : [`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [user.userId]],
          );
        } finally {
          await hold.release();
        }
        refused(await answer, 'FORBIDDEN', nameOf32(r));
      });
    });
  });
});

describe('G3-22 a CEO is made a PM while a command both roles may use is under way', () => {
  // The right of a CEO would still pass these, so only the changed role can refuse them (5, step 3; v1.0.2).
  const shared = writes.filter(([, r]) => r.roles.includes('ceo') && r.roles.includes('pm'));

  it.each(shared)('G3-22: %s by that CEO is 403 and writes nothing', async (_name, r) => {
    const { h, g, w } = await rows.fresh();
    const user = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const token = await tokenOf(g, user);
    // They also manage every site and job, so that the right of a PM would pass too.
    await h.ownerQuery('UPDATE operational.sites SET assigned_pm_id = $2 WHERE company_id = $1', [w.companyId, user.userId]);
    // A finished job takes no change (its trigger).
    await h.ownerQuery(`UPDATE operational.jobs SET assigned_pm_id = $2 WHERE company_id = $1 AND status NOT IN ('closed', 'cancelled')`, [w.companyId, user.userId]);
    const hold = await holdThenCommit(h, LOCK_GUARD_AND_USER, [user.userId]);
    await unchanged(h, [w.companyId], async () => {
      let answer: Promise<Response>;
      try {
        answer = start(send32(g, r.on(w), token));
        await waitForLockWaiters(h, 1);
        await hold.commit(['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, 'pm']]);
      } finally {
        await hold.release();
      }
      refused(await answer, 'FORBIDDEN', nameOf32(r));
    });
  });
});

describe('G3-21 and 79 the job\'s PM changes while the old PM writes', () => {
  it.each(['title', 'dates', 'assignment'] as const)('G3-21: P1\'s %s write, held on the job while it is passed to P2, is 403', async (what) => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w);
    const send = {
      title: () => call(g, 'patch', `/jobs/${jobId}`, w.tokens.pm1, { title: 'Gate too late' }),
      dates: () => call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(960), scheduledEndDate: null }),
      assignment: () => call(g, 'post', `/jobs/${jobId}/assignments`, w.tokens.pm1, { workerId: w.worker2.userId }),
    }[what];
    const hold = await holdThenCommit(h, LOCK_JOB, [jobId]);
    let answer: Promise<Response>;
    try {
      answer = start(send());
      await waitForLockWaiters(h, 1);
      await hold.commit(['UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.pm2.userId]]);
    } finally {
      await hold.release();
    }
    refused(await answer, 'FORBIDDEN');
    expect(await auditEntries(h, w.companyId, { sourceObjectId: jobId })).toEqual([]);
  });

  it('G3-79: the CEO\'s PM change first, then the old PM\'s edit: refused', async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w);
    const [change, edit] = await inTurn(LOCK_JOB, jobId, [
      () => call(g, 'post', `/jobs/${jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }),
      () => call(g, 'patch', `/jobs/${jobId}`, w.tokens.pm1, { title: 'Gate too late' }),
    ]);
    data(change!);
    refused(edit!, 'FORBIDDEN');
  });
});

describe('G3-72 one worker, two jobs at once', () => {
  it.each(['assign', 'dates'] as const)('G3-72: an assignment against %s: the second gets the clash', async (other) => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const first = (await job(h, w, { from: day(980) })).jobId;
    const second = await job(h, w, { assignedPmId: w.pm2.userId, from: day(other === 'assign' ? 980 : 990), workers: other === 'dates' ? [worker.userId] : [] });
    const [a, b] = await inTurn(LOCK_WORKER, worker.userId, [
      () => call(g, 'post', `/jobs/${first}/assignments`, w.tokens.pm1, { workerId: worker.userId }),
      () =>
        other === 'assign'
          ? call(g, 'post', `/jobs/${second.jobId}/assignments`, w.tokens.pm2, { workerId: worker.userId })
          : call(g, 'post', `/jobs/${second.jobId}/dates`, w.tokens.pm2, { scheduledDate: day(980), scheduledEndDate: null }),
    ]);
    data(a!, 201);
    refused(b!, 'SCHEDULING_CONFLICT');
  });
});

describe('G3-75 and 76 a parent closes while a child is made', () => {
  const siteOf = async () => {
    const { h, g, w } = await rows.open();
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    return { h, g, w, siteId };
  };

  it('G3-75: archive first, the job is refused; the job first, the archive is', async () => {
    for (const first of ['archive', 'job'] as const) {
      const { g, w, siteId } = await siteOf();
      const archive = () => call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo);
      const make = () => call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { siteId }));
      const [one, two] = await inTurn(LOCK_SITE, siteId, first === 'archive' ? [archive, make] : [make, archive]);
      if (first === 'archive') {
        data(one!);
        refused(two!, 'SITE_NOT_ACTIVE');
      } else {
        data(one!, 201);
        refused(two!, 'SITE_HAS_OPEN_JOBS');
      }
    }
  });

  it('G3-75: a site made inactive first takes no job', async () => {
    const { g, w, siteId } = await siteOf();
    const [status, make] = await inTurn(LOCK_SITE, siteId, [
      () => call(g, 'post', `/sites/${siteId}/status`, w.tokens.ceo, { status: 'inactive' }),
      () => call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { siteId })),
    ]);
    data(status!);
    refused(make!, 'SITE_NOT_ACTIVE');
  });

  it.each(['site', 'job'] as const)('G3-76: a client made inactive first takes no new %s', async (child) => {
    const { h, g, w } = await rows.open();
    const clientId = await seedClient(h, w.companyId, w.ceo.userId);
    const siteId = await seedSite(h, w.companyId, clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    const second = await addUser(h, g, w.companyId, 'ceo');
    const [status, make] = await inTurn(LOCK_CLIENT, clientId, [
      () => call(g, 'post', `/clients/${clientId}/status`, second.token, { status: 'inactive' }),
      () =>
        child === 'job'
          ? call(g, 'post', '/jobs', w.tokens.ceo, newJob(w, { siteId, clientId }))
          : call(g, 'post', '/sites', w.tokens.ceo, {
              siteId: newJob(w).jobId, clientId, name: 'Gate Late Site', siteType: 'office',
              address: { street: 'Gate Street 3', city: 'Gateford', postcode: 'GA3 3TE', country: 'GB' },
            }),
    ]);
    data(status!);
    refused(make!, 'NOT_ELIGIBLE');
  });
});

describe('G3-118 a cancellation and an intake of the Review Centre', () => {
  const activeJob = async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w, { status: 'active', workers: [w.worker1.userId] });
    return { h, g, w, jobId, cancel: () => call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate' }) };
  };

  it('G3-118: the correction first: the cancel waits, and then counts it', async () => {
    const { h, g, jobId, cancel } = await activeJob();
    const intake = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR SHARE', [jobId]);
    let answer: Promise<Response>;
    try {
      answer = start(cancel());
      await waitForLockWaiters(h, 1);
      expect(g.reviewer.asked.filter((a) => a.jobId === jobId)).toEqual([]);
      g.reviewer.pending.set(jobId, { timesheet: 1, report: 0, expense: 0 });
    } finally {
      await intake.release();
    }
    refused(await answer, 'PENDING_SUBMISSIONS');
  });

  it('G3-118: the cancel first: the intake waits and finds the job cancelled', async () => {
    const { h, g, jobId, cancel } = await activeJob();
    const counting = deferred<void>();
    const go = deferred<void>();
    g.reviewer.before = async (asked) => {
      if (asked !== jobId) return;
      counting.resolve();
      await go.promise;
    };
    try {
      const answer = start(cancel());
      await bounded(counting.promise, undefined, 'the port was not asked');
      const intake = h.pools.owner.withClient(async (client) =>
        (await client.query('SELECT status FROM operational.jobs WHERE job_id = $1 FOR SHARE', [jobId])).rows[0] as { status: string });
      await waitForLockWaiters(h, 1);
      go.resolve();
      data(await answer);
      expect((await intake).status).toBe('cancelled');
    } finally {
      go.resolve();
      g.reviewer.before = undefined;
    }
  });
});

describe('G3-122 a site another module is using', () => {
  it.each(['the use', 'the archive'] as const)('G3-122: %s first', async (first) => {
    const { h, g, w } = await rows.open();
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId);
    const r = await operationalRunner(h);
    const lockSite = r.index.lockSiteForUse as (uow: unknown, id: string) => Promise<{ status: string } | null>;
    const archive = () => call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo);
    if (first === 'the use') {
      const held = deferred<void>();
      const release = deferred<void>();
      const use = r.unit('identity', w.ceo, async (uow) => {
        const found = await lockSite(uow, siteId);
        held.resolve();
        await release.promise;
        return found;
      });
      try {
        await bounded(held.promise, undefined, 'the site was not locked');
        const answer = start(archive());
        await waitForLockWaiters(h, 1);
        release.resolve();
        data(await answer);
      } finally {
        release.resolve();
      }
      expect((await use)?.status).toBe('active');
    } else {
      const hold = await holdThenCommit(h, LOCK_SITE, [siteId]);
      let answer: Promise<Response>;
      let use: Promise<{ status: string } | null>;
      try {
        answer = start(archive());
        await waitForLockWaiters(h, 1);
        use = r.unit('identity', w.ceo, (uow) => lockSite(uow, siteId));
        await waitForLockWaiters(h, 2);
      } finally {
        await hold.release();
      }
      data(await answer);
      expect((await use)?.status).toBe('archived');
    }
  });
});

describe('G3-155 two decisions at once', () => {
  const rateRows = async (workerId: string) =>
    (await rows.harness().ownerQuery('SELECT 1 FROM operational.worker_rates WHERE worker_id = $1', [workerId])).rows.length;

  it.each(['another approval', 'a withdrawal'] as const)('G3-155: an approval against %s: one decision, at most one rate row', async (other) => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w, '8811.11');
    const { jobId } = await job(h, w, { workers: [worker.userId] });
    const requestId = await seedRateRequest(h, w.companyId, { jobId, workerId: worker.userId, requestedBy: w.pm1.userId });
    const rateId = (await h.ownerQuery<{ rate_id: string }>('SELECT rate_id FROM operational.worker_rates WHERE worker_id = $1', [worker.userId])).rows[0]!.rate_id;
    const second = await addUser(h, g, w.companyId, 'ceo');
    const approve = (token: string) => () => call(g, 'post', `/rate-requests/${requestId}/approve`, token, { normalRateId: rateId });
    const [a, b] = await inTurn('SELECT 1 FROM operational.rate_requests WHERE request_id = $1 FOR NO KEY UPDATE', requestId, [
      approve(w.tokens.ceo),
      other === 'another approval' ? approve(second.token) : () => call(g, 'post', `/rate-requests/${requestId}/withdraw`, w.tokens.pm1, {}),
    ]);
    const answers = [a!, b!].map((res) => [res.status, res.body.error?.code]);
    expect(answers.sort()).toEqual([[200, undefined], [409, 'REQUEST_NOT_PENDING']]);
    expect(await rateRows(worker.userId)).toBe(a!.status === 200 ? 2 : 1);
  });

  it.each(['the approval', 'the cancel'] as const)('G3-155: approving a cancellation against the CEO\'s own cancel, %s first', async (first) => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w, { status: 'active', workers: [w.worker1.userId] });
    const requestId = await seedCancellationRequest(h, w.companyId, { jobId, requestedBy: w.pm1.userId });
    const approve = () => call(g, 'post', `/cancellation-requests/${requestId}/approve`, w.tokens.ceo, {});
    const second = await addUser(h, g, w.companyId, 'ceo');
    const cancel = () => call(g, 'post', `/jobs/${jobId}/cancel`, second.token, { reason: 'Gate own' });
    const [a, b] = await inTurn(LOCK_JOB, jobId, first === 'the approval' ? [approve, cancel] : [cancel, approve]);
    data(a!);
    if (first === 'the approval') data(b!);
    else expect(refused(b!, 'REQUEST_BLOCKED')).toEqual({ blocker: 'job_cancelled' });
    expect((await auditEntries(h, w.companyId, { type: 'job_cancelled', sourceObjectId: jobId })).length).toBe(1);
  });

  it('G3-155: two requests of one PM for one target at once: one is pending', async () => {
    const { h, g, w } = await rows.open();
    const worker = await addWorker(h, w);
    const { jobId } = await job(h, w, { workers: [worker.userId] });
    const ask = () => call(g, 'post', '/rate-requests', w.tokens.pm1, newRateRequest(w, { jobId, workerId: worker.userId }));
    // One account's two requests run in turn on its own row (4.13), so that is where both are held.
    const hold = await holdThenCommit(h, LOCK_USER, [w.pm1.userId]);
    let answers: Array<Promise<Response>> = [];
    try {
      answers = [start(ask()), start(ask())];
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const [a, b] = (await Promise.all(answers)).sort((x, y) => x.status - y.status);
    data(a!, 201);
    refused(b!, 'REQUEST_PENDING');
  });

  it('G3-155: after a change of manager the new PM asks and is approved; the old request is blocked `job_cancelled`', async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w, { status: 'active', workers: [w.worker1.userId] });
    const old = await seedCancellationRequest(h, w.companyId, { jobId, requestedBy: w.pm1.userId });
    data(await call(g, 'post', `/jobs/${jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }));
    const body = newCancellation(jobId);
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm2, body), 201);
    data(await call(g, 'post', `/cancellation-requests/${body.requestId}/approve`, w.tokens.ceo, {}));
    const read = data(await call(g, 'get', `/cancellation-requests/${old}`, w.tokens.ceo));
    expect([read.status, read.blocker]).toEqual(['pending', 'job_cancelled']);
  });
});
