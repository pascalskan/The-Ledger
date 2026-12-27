/**
 * No money to a worker, a PM's scope, the worker's views and the special rate: G3-10, 11, 13, 16, 18, 23, 24, 98, 99,
 * 146. Spec: docs/backend/phases/PHASE-3-operational.md 4.3, 4.4, 4.5, 6, 9.3, 9.4.
 */
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { call, ROUTES, send, unchanged } from '../../support/phase3/api.ts';
import { bench, data, job, keys, refused, ROUTES_32, send32, VIEWS_32, type World32 } from '../../support/phase3/api-2.ts';
import {
  auditEntries, MARKERS, recordedEvents, seedContact, seedWorkerProfile, seedWorkerRate,
} from '../../support/phase3/part-1.ts';
import { day, MARKERS_32, seedAssignment, seedJobRate } from '../../support/phase3/part-2.ts';

const rows = bench();

const AMOUNTS: readonly string[] = [MARKERS.baseRate, MARKERS.secondRate, MARKERS_32.specialRate, MARKERS_32.askedAmount];
const AMOUNT_TYPES: readonly string[] = [
  'worker_rate_changed', 'job_assignment_rate_changed', 'rate_requested', 'rate_request_approved', 'rate_request_declined', 'rate_request_withdrawn',
];
const MONEY_KEY = /rate|classification|paymentterms/i;

const keysOf = (value: unknown, found: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, found));
  else if (value !== null && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      found.push(key);
      keysOf(v, found);
    }
  }
  return found;
};

/** A body, an error or a header holds no amount and no key that is about money. */
function noMoney(res: Response, label: string): void {
  const text = JSON.stringify([res.body, res.headers]);
  expect([label, AMOUNTS.filter((a) => text.includes(a))]).toEqual([label, []]);
  expect([label, keysOf(res.body).filter((k) => MONEY_KEY.test(k))]).toEqual([label, []]);
}

/** Worker1's special rate on the draft, scheduled and active jobs. */
async function plant(w: World32): Promise<void> {
  const h = rows.harness();
  for (const jobId of [w.jobs.draft, w.jobs.scheduled, w.jobs.active]) {
    await seedJobRate(h, w.companyId, jobId, w.worker1.userId, w.ceo.userId, MARKERS_32.specialRate);
  }
}

/** Every route of the pinned list, as worker1: as written, with `?include=rate`, extra body keys and ids of others. */
async function everyCallOfAWorker(): Promise<Response[]> {
  const { g, w } = await rows.open();
  const made: Response[] = [];
  for (const r of ROUTES) {
    made.push(await send(g, r, w, w.tokens.worker1));
    made.push(await call(g, r.method, `${r.at(w)}?include=rate`, w.tokens.worker1, r.method === 'get' ? undefined : { rate: '1.00', include: 'rate' }));
  }
  for (const r of ROUTES_32) {
    const c = r.on(w);
    made.push(await send32(g, c, w.tokens.worker1));
    const query = c.path.includes('?') ? '&include=rate' : '?include=rate';
    made.push(await call(g, c.method, `${c.path}${query}`, w.tokens.worker1, c.method === 'get' ? undefined : { ...(c.body as object), rate: '1.00' }));
  }
  for (const jobId of Object.values(w.jobs)) made.push(await call(g, 'get', `/workers/me/jobs/${jobId}`, w.tokens.worker1));
  for (const path of ['/workers/me/jobs/not-a-uuid', `/workers/me/jobs?from=${day(0)}&to=${day(61)}&workerId=${w.worker2.userId}`]) {
    made.push(await call(g, 'get', path, w.tokens.worker1));
  }
  return made;
}

describe('G3-10, 11 no money reaches a worker, a log or an event', () => {
  it('G3-10: every call of a worker answers with no rate, classification or payment term', async () => {
    const { w } = await rows.open();
    await plant(w);
    const made = await everyCallOfAWorker();
    expect(made.some((res) => res.status === 200)).toBe(true);
    made.forEach((res, i) => noMoney(res, `call ${i}`));
  });

  it('G3-11: after the calls, and a rate set and a request approved, no log or event holds an amount, and only the amount types of the audit do', async () => {
    const { h, g, w } = await rows.open();
    await plant(w);
    h.logs.clear();
    await everyCallOfAWorker();
    data(await call(g, 'post', `/jobs/${w.jobs.scheduled}/assignments/${w.assignments.scheduled}/rate`, w.tokens.ceo, { rate: MARKERS.secondRate }));
    data(await call(g, 'post', `/rate-requests/${w.rateRequestId}/approve`, w.tokens.ceo, { normalRateId: w.rateId }));
    const holds = (value: unknown) => AMOUNTS.some((a) => JSON.stringify(value).includes(a));
    expect(h.logs.lines().filter(holds)).toEqual([]);
    expect((await recordedEvents(h, w.companyId)).filter(holds)).toEqual([]);
    const entries = await auditEntries(h, w.companyId);
    expect(entries.filter(holds).length).toBeGreaterThan(0);
    expect(entries.filter((e) => holds(e) && !AMOUNT_TYPES.includes(e.entry_type))).toEqual([]);
  });
});

describe('G3-13, 23, 24 the worker\'s job views', () => {
  const list = async () => {
    const { g, w } = await rows.open();
    return data(await call(g, 'get', `/workers/me/jobs?from=${day(0)}&to=${day(61)}&limit=100`, w.tokens.worker1)) as any[];
  };
  const make = async (status: 'scheduled' | 'active' | 'pending_closure' | 'draft' | 'closed' | 'cancelled') => {
    const { h, w } = await rows.open();
    const made = await job(h, w, { from: day(0), to: day(1), status, workers: [w.worker1.userId] });
    return made;
  };

  it('G3-13, 24: scheduled and active jobs carry access notes and the contacts not removed; exactly the keys of 6.3', async () => {
    const { h, g, w } = await rows.open();
    const removed = await seedContact(h, w.companyId, w.siteId, w.ceo.userId);
    await h.ownerQuery(
      `UPDATE operational.site_contacts SET name = 'MARKER-REMOVED', removed_at = now(), removed_by = $2 WHERE contact_id = $1`,
      [removed, w.ceo.userId],
    );
    for (const status of ['scheduled', 'active'] as const) {
      const { jobId } = await make(status);
      const view = data(await call(g, 'get', `/workers/me/jobs/${jobId}`, w.tokens.worker1));
      keys(view, 'workerJob');
      expect(view).toMatchObject({ jobId, status, accessNotes: MARKERS.accessNotes });
      expect(view.siteContacts.map((c: any) => c.name)).toEqual([MARKERS.contactName]);
      keys(view.siteContacts[0], 'siteContact');
      expect(Object.keys(view.siteAddress).sort()).toEqual(['city', 'country', 'postcode', 'street']);
      const entry = (await list()).find((e) => e.jobId === jobId);
      expect(Object.keys(entry).sort()).toEqual([...VIEWS_32.workerJob].sort());
    }
  });

  it('G3-24: a job pending closure is listed without notes or contacts, and has both again when reopened', async () => {
    const { h, g, w } = await rows.fresh();
    // A day of their own: the reopened job must clash with none.
    const { jobId } = await job(h, w, { from: day(40), status: 'pending_closure', workers: [w.worker1.userId] });
    const read = async () => data(await call(g, 'get', `/workers/me/jobs/${jobId}`, w.tokens.worker1));
    expect(await read()).toMatchObject({ status: 'pending_closure', accessNotes: null, siteContacts: [] });
    const list = async () => data(await call(g, 'get', `/workers/me/jobs?from=${day(0)}&to=${day(61)}&limit=100`, w.tokens.worker1)) as any[];
    expect((await list()).find((e) => e.jobId === jobId)).toMatchObject({ accessNotes: null, siteContacts: [] });
    data(await call(g, 'post', `/jobs/${jobId}/reopen`, w.tokens.pm1, {}));
    const after = await read();
    expect([after.status, after.accessNotes, after.siteContacts.length]).toEqual(['active', MARKERS.accessNotes, 1]);
  });

  it('G3-23: a job the worker is not on or was removed from, a draft, a closed and a cancelled one are 404 and not listed', async () => {
    const { h, g, w } = await rows.open();
    const others = (await job(h, w, { from: day(0), status: 'scheduled', workers: [w.worker2.userId] })).jobId;
    const left = await job(h, w, { from: day(0), status: 'scheduled', workers: [w.worker1.userId, w.worker2.userId] });
    data(await call(g, 'post', `/jobs/${left.jobId}/assignments/${left.assignments[0]}/remove`, w.tokens.pm1));
    const hidden = [others, left.jobId];
    for (const status of ['draft', 'closed', 'cancelled'] as const) hidden.push((await make(status)).jobId);
    const listed = (await list()).map((e) => e.jobId);
    for (const jobId of hidden) {
      refused(await call(g, 'get', `/workers/me/jobs/${jobId}`, w.tokens.worker1), 'NOT_FOUND', jobId);
      expect(listed).not.toContain(jobId);
    }
    const shown = (await make('scheduled')).jobId;
    expect((await list()).map((e) => e.jobId)).toContain(shown);
  });
});

describe('G3-16, 18 another PM\'s job', () => {
  it('G3-16: PM2 reads PM1\'s job by every read route, and every write is 403', async () => {
    const { g, w } = await rows.open();
    for (const path of [`/jobs/${w.jobs.scheduled}`, `/jobs/${w.jobs.scheduled}/assignments`, '/jobs', `/schedule?from=${day(0)}&to=${day(30)}`]) {
      const res = await call(g, 'get', path, w.tokens.pm2);
      expect([path, res.status]).toEqual([path, 200]);
      noMoney(res, path);
    }
    keys((data(await call(g, 'get', `/jobs/${w.jobs.scheduled}/assignments`, w.tokens.pm2)) as any[])[0], 'assignmentForPm');
    const writes: Array<['post' | 'patch', string, unknown]> = [
      ['patch', `/jobs/${w.jobs.draft}`, { title: 'Gate other' }],
      ['patch', `/jobs/${w.jobs.draft}`, { title: 'MARKER-JOB-draft' }],
      ['post', `/jobs/${w.jobs.draft}/dates`, { scheduledDate: day(903), scheduledEndDate: null }],
      ['post', `/jobs/${w.jobs.draft}/schedule`, {}],
      ['post', `/jobs/${w.jobs.scheduled}/schedule`, {}],
      ['post', `/jobs/${w.jobs.active}/pending-closure`, {}],
      ['post', `/jobs/${w.jobs.pending_closure}/reopen`, {}],
      ['post', `/jobs/${w.jobs.scheduled}/cancel`, { reason: 'Gate' }],
      ['post', `/jobs/${w.jobs.scheduled}/assignments`, { workerId: w.worker2.userId }],
      ['post', `/jobs/${w.jobs.scheduled}/assignments`, { workerId: w.worker1.userId }],
      ['post', `/jobs/${w.jobs.scheduled}/assignments/${w.assignments.scheduled}/remove`, {}],
      ['post', '/rate-requests', { requestId: '00000000-0000-4000-8000-000000000001', kind: 'normal', jobId: w.jobs.scheduled, workerId: w.worker1.userId, amount: '1.00' }],
      ['post', '/cancellation-requests', { requestId: '00000000-0000-4000-8000-000000000002', jobId: w.jobs.active, reason: 'Gate' }],
    ];
    await unchanged(rows.harness(), [w.companyId], async () => {
      for (const [method, path, body] of writes) refused(await call(g, method, path, w.tokens.pm2, body), 'FORBIDDEN', `${path} ${JSON.stringify(body)}`);
    });
  });

  it('G3-18: an item of one job under another\'s id is 403 or 404, and nothing is written', async () => {
    const { h, g, w } = await rows.open();
    const theirs = await job(h, w, { assignedPmId: w.pm2.userId, workers: [w.worker2.userId] });
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${theirs.jobId}/assignments/${w.assignments.draft}/remove`, w.tokens.pm1), 'FORBIDDEN');
      refused(await call(g, 'post', `/jobs/${w.jobs.draft}/assignments/${theirs.assignments[0]}/remove`, w.tokens.pm1), 'NOT_FOUND');
      refused(await call(g, 'post', `/jobs/${w.jobs.draft}/assignments/${theirs.assignments[0]}/rate`, w.tokens.ceo, { rate: '1.00' }), 'NOT_FOUND');
    });
  });
});

describe('G3-98, 99, 146 the special rate', () => {
  const rateRows = async (jobId: string) =>
    (await rows.harness().ownerQuery<{ rate: string | null }>(`SELECT rate FROM operational.job_worker_rates WHERE job_id = $1 ORDER BY seq`, [jobId])).rows.map((r) => r.rate);
  const path = (jobId: string, assignmentId: string) => `/jobs/${jobId}/assignments/${assignmentId}/rate`;

  it('G3-98: a PM is 403; a CEO\'s rate equal to the base rate writes a row once; removing none writes nothing; no PM read shows a rate', async () => {
    const { h, g, w } = await rows.open();
    const made = await job(h, w, { status: 'scheduled', workers: [w.worker1.userId] });
    const url = path(made.jobId, made.assignments[0]!);
    await unchanged(h, [w.companyId], async () => {
      for (const rate of ['12.00', null]) refused(await call(g, 'post', url, w.tokens.pm1, { rate }), 'FORBIDDEN');
      data(await call(g, 'post', url, w.tokens.ceo, { rate: null }));
    });
    const view = data(await call(g, 'post', url, w.tokens.ceo, { rate: MARKERS.baseRate }));
    keys(view, 'assignmentForCeo');
    expect([view.overrideRate, view.rateCurrency]).toEqual([MARKERS.baseRate, 'GBP']);
    expect(await rateRows(made.jobId)).toEqual([MARKERS.baseRate]);
    await unchanged(h, [w.companyId], async () => {
      data(await call(g, 'post', url, w.tokens.ceo, { rate: MARKERS.baseRate }));
    });
    for (const read of [`/jobs/${made.jobId}`, `/jobs/${made.jobId}/assignments`, `/workers/${w.worker1.userId}`, '/workers', '/jobs', `/schedule?from=${day(0)}&to=${day(61)}`]) {
      const res = await call(g, 'get', read, w.tokens.pm1);
      expect([read, res.status]).toEqual([read, 200]);
      const text = JSON.stringify(res.body);
      expect([read, text.includes(MARKERS.baseRate), keysOf(res.body).filter((k) => /rate|paymentterms/i.test(k))]).toEqual([read, false, []]);
    }
    const entries = await auditEntries(h, w.companyId, { type: 'job_assignment_rate_changed', sourceObjectId: made.jobId });
    expect(entries.length).toBe(1);
    expect(entries[0]!.metadata.assignmentId).toBe(made.assignments[0]);
    expect(JSON.stringify(entries[0]!.previous_value)).not.toContain(MARKERS.baseRate);
    data(await call(g, 'post', url, w.tokens.ceo, { rate: null }));
    expect(await rateRows(made.jobId)).toEqual([MARKERS.baseRate, null]);
  });

  it('G3-99: a CEO with a profile and an assignment sets no rate of their own; a PM in the same place is 403 FORBIDDEN', async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w);
    for (const [userId, token, code] of [
      [w.ceo.userId, w.tokens.ceo, 'OWN_PAY'],
      [w.pm1.userId, w.tokens.pm1, 'FORBIDDEN'],
    ] as const) {
      await seedWorkerProfile(h, w.companyId, userId, w.ceo.userId);
      await seedWorkerRate(h, w.companyId, userId, w.ceo.userId, { rate: '11.00' });
      const assignmentId = await seedAssignment(h, w.companyId, jobId, userId, w.ceo.userId);
      await unchanged(h, [w.companyId], async () => {
        for (const rate of ['12.00', null]) refused(await call(g, 'post', path(jobId, assignmentId), token, { rate }), code, `${code} ${rate}`);
      });
    }
  });

  it('G3-146: the special rate stays with the job and worker across a removal, and no other job has it', async () => {
    const { h, g, w } = await rows.open();
    const worker = w.worker2.userId;
    const first = await job(h, w, { workers: [worker] });
    const second = await job(h, w, { workers: [worker] });
    data(await call(g, 'post', path(first.jobId, first.assignments[0]!), w.tokens.ceo, { rate: MARKERS_32.specialRate }));
    const read = async (jobId: string) =>
      (data(await call(g, 'get', `/jobs/${jobId}/assignments`, w.tokens.ceo)) as any[]).map((a) => a.overrideRate);
    const prompt = async () => {
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [worker]);
      const found = data(await call(g, 'get', `/auth/users/${worker}/reactivation`, w.tokens.ceo)).work.assignments.items as any[];
      await h.ownerQuery(`UPDATE identity.users SET status = 'invited', deactivated_at = NULL WHERE user_id = $1`, [worker]);
      // The prompt lists all of the person's assignments: those of this row's two jobs.
      return found.filter((a) => [first.jobId, second.jobId].includes(a.jobId)).map((a) => [a.jobId, a.overrideRate]).sort();
    };
    const both = [[first.jobId, MARKERS_32.specialRate], [second.jobId, null]].sort();
    expect(await read(first.jobId)).toEqual([MARKERS_32.specialRate]);
    expect(await prompt()).toEqual(both);
    data(await call(g, 'post', `/jobs/${first.jobId}/assignments/${first.assignments[0]}/remove`, w.tokens.pm1));
    expect(await read(first.jobId)).toEqual([MARKERS_32.specialRate]);
    expect(await prompt()).toEqual([[second.jobId, null]]);
    data(await call(g, 'post', `/jobs/${first.jobId}/assignments`, w.tokens.pm1, { workerId: worker }), 201);
    expect(await read(first.jobId)).toEqual([MARKERS_32.specialRate, MARKERS_32.specialRate]);
    expect(await read(second.jobId)).toEqual([null]);
    expect(await prompt()).toEqual(both);
    expect(await rateRows(first.jobId)).toEqual([MARKERS_32.specialRate]);
    expect(await rateRows(second.jobId)).toEqual([]);
  });
});
