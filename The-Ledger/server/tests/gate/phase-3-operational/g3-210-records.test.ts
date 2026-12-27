/**
 * The growing rows of part 3.1 about creating twice and what is recorded, over part 3.2: G3-61, 63, 65, 66, 67, 68, 69,
 * 70. Spec: docs/backend/phases/PHASE-3-operational.md 4.8, 4.11, 7, 8, 9.9, 9.10.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import {
  addWorker, bench, data, job, nameOf32, newCancellation, newJob, newRateRequest, refused, ROUTES_32, send32, type World32,
} from '../../support/phase3/api-2.ts';
import { auditEntries, loadOperational, recordedEvents } from '../../support/phase3/part-1.ts';
import { day } from '../../support/phase3/part-2.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';

const rows = bench();

/** 8.1 and 8.2, part 3.2: [type, jobRequired]. */
const AUDIT_32: ReadonlyArray<[string, boolean]> = [
  ...[
    'job_created', 'job_created_at_site', 'job_scheduled', 'job_schedule_updated', 'job_worker_assigned', 'job_worker_removed',
    'job_pending_closure', 'job_cancelled', 'job_pm_reassigned', 'job_closed', 'job_closure_blocked', 'scheduling_conflict_override',
    'job_updated', 'job_reopened', 'job_assignment_rate_changed', 'rate_requested', 'rate_request_approved', 'rate_request_declined',
    'rate_request_withdrawn', 'job_cancellation_requested', 'job_cancellation_approved', 'job_cancellation_declined',
    'job_cancellation_withdrawn',
  ].map((type): [string, boolean] => [type, true]),
  ['site_archived', false],
];
const EVENTS_32: ReadonlyArray<[string, boolean]> = [
  ...[
    'JobCreated', 'JobPendingClosure', 'JobClosed', 'JobCancelled', 'WorkerAssignedToJob', 'WorkerRemovedFromJob',
    'SchedulingConflictDetected', 'SchedulingConflictOverridden',
  ].map((type): [string, boolean] => [type, true]),
  ['SiteArchived', false],
];

describe('G3-66 the types of part 3.2', () => {
  it('G3-66: each is registered to the module with the job flag of section 8', async () => {
    const { operationalModule } = await loadOperational();
    for (const [registered, wanted] of [[operationalModule.auditEntryTypes, AUDIT_32], [operationalModule.producesEvents, EVENTS_32]] as const) {
      const found = wanted.map(([type]) => [type, registered?.find((r) => r.type === type)?.jobRequired]);
      expect(found).toEqual(wanted);
    }
  });

  it('G3-66: each command of a job writes its entries, by the actor, on the job, with the values of 8', async () => {
    const { h, g, w } = await rows.fresh();
    const worker = await addWorker(h, w);
    const body = newJob(w, { scheduledDate: day(1010) });
    const id = body.jobId;
    const since = async () => (await auditEntries(h, w.companyId)).filter((e) => e.job_id === id);
    let seen = 0;
    const step = async (what: string, path: string, actorId: string, token: string, send: unknown, status: number, types: string[], holds: string[]) => {
      data(await call(g, what as 'post', path, token, send), status, path);
      const added = (await since()).slice(seen);
      seen += added.length;
      expect([path, added.map((e) => e.entry_type).sort()]).toEqual([path, [...types].sort()]);
      expect([path, added.map((e) => e.actor_id)]).toEqual([path, added.map(() => actorId)]);
      expect([path, added.map((e) => e.site_id === null || e.site_id === w.siteId)]).toEqual([path, added.map(() => true)]);
      const text = JSON.stringify(added.map((e) => [e.new_value, e.metadata]));
      expect([path, holds.filter((v) => !text.includes(v))]).toEqual([path, []]);
    };
    const base = `/jobs/${id}`;
    const pm = [w.pm1.userId, w.tokens.pm1] as const;
    await step('post', '/jobs', ...pm, body, 201, ['job_created', 'job_created_at_site'], ['draft', w.pm1.userId, day(1010), w.siteId]);
    await step('patch', base, ...pm, { title: 'Gate renamed' }, 200, ['job_updated'], ['title']);
    await step('post', `${base}/dates`, ...pm, { scheduledDate: day(1011), scheduledEndDate: day(1012) }, 200, ['job_schedule_updated'], [day(1011), day(1012)]);
    await step('post', `${base}/assignments`, ...pm, { workerId: worker.userId }, 201, ['job_worker_assigned'], [worker.userId]);
    await step('post', `${base}/schedule`, ...pm, {}, 200, ['job_scheduled'], ['scheduled', day(1011), worker.userId]);
    const ceo = [w.ceo.userId, w.tokens.ceo] as const;
    await step('post', `${base}/pm`, ...ceo, { assignedPmId: w.pm2.userId }, 200, ['job_pm_reassigned'], [w.pm2.userId]);
    await step('post', `${base}/cancel`, ...ceo, {}, 200, ['job_cancelled'], ['cancelled']);
    const events = await recordedEvents(h, w.companyId, { sourceObjectId: id });
    expect(events.map((e) => e.event_type)).toEqual(['JobCreated', 'WorkerAssignedToJob', 'JobCancelled']);
    expect(events[0]!.payload).toEqual({ jobId: id, siteId: w.siteId, clientId: w.clientId, assignedPmId: w.pm1.userId, scheduledDate: day(1010) });
    expect(Object.keys(events[1]!.payload).sort()).toEqual(['assignmentId', 'jobId', 'workerId']);
  });
});

type Create = readonly [what: string, path: string, table: string, idColumn: string, who: 'pm1', body: (w: World32) => Record<string, unknown>, type: string];
const CREATES: readonly Create[] = [
  ['a job', '/jobs', 'jobs', 'job_id', 'pm1', (w) => newJob(w), 'job_created'],
  ['a rate request', '/rate-requests', 'rate_requests', 'request_id', 'pm1', (w) => newRateRequest(w), 'rate_requested'],
  ['a cancellation request', '/cancellation-requests', 'cancellation_requests', 'request_id', 'pm1', (w) => newCancellation(w.spareActiveId), 'job_cancellation_requested'],
];
const idOf = (body: Record<string, unknown>, column: string): string => String(body[column === 'job_id' ? 'jobId' : 'requestId']);

/**
 * Sends both while the written table is held, so that neither has seen the other's row and both are inside their
 * write when it is let go.
 */
async function held(h: Harness, table: string, sends: Array<() => ReturnType<typeof call>>) {
  const hold = await holdThenCommit(h, `LOCK TABLE operational.${table} IN EXCLUSIVE MODE`, []);
  let answers: Array<ReturnType<typeof start>> = [];
  try {
    answers = sends.map((send) => start(send()));
    await waitForLockWaiters(h, sends.length);
  } finally {
    await hold.release();
  }
  return Promise.all(answers);
}

describe('G3-61 two people send the same new id of part 3.2 at once', () => {
  it('G3-61: a job by its PM and the CEO: one 201 and one 409, never 500', async () => {
    const { h, g, w } = await rows.fresh();
    const body = newJob(w);
    const got = await held(h, 'jobs', [w.tokens.pm1, w.tokens.ceo].map((token) => () => call(g, 'post', '/jobs', token, body)));
    expect(got.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'ID_IN_USE']]);
  });

  it.each(['rate_requests', 'cancellation_requests'] as const)('G3-61: a row of %s by two PMs, each for their own job: one 201 and one 409', async (table) => {
    const { h, g, w } = await rows.fresh();
    const theirs = await job(h, w, { assignedPmId: w.pm2.userId, status: 'active', workers: [w.worker2.userId] });
    const requestId = randomUUID();
    const path = `/${table.replace('_', '-')}`;
    const bodies = table === 'rate_requests'
      ? [newRateRequest(w, { requestId }), newRateRequest(w, { requestId, jobId: theirs.jobId, workerId: w.worker2.userId })]
      : [newCancellation(w.spareActiveId, { requestId }), newCancellation(theirs.jobId, { requestId })];
    const got = await held(h, table, [w.tokens.pm1, w.tokens.pm2].map((token, i) => () => call(g, 'post', path, token, bodies[i])));
    expect(got.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'ID_IN_USE']]);
  });
});

describe('G3-61 and 63 each create of part 3.2 sent twice', () => {
  it.each(CREATES)('G3-61: %s, twice at once: one 201 and one 200, one row, one audit set', async (_what, path, table, column, who, make, type) => {
    const { h, g, w } = await rows.fresh();
    const body = make(w);
    const answers = await held(h, table, [() => call(g, 'post', path, w.tokens[who], body), () => call(g, 'post', path, w.tokens[who], body)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
    await unchanged(h, [w.companyId], async () => {
      data(await call(g, 'post', path, w.tokens[who], body));
    });
    const found = await h.ownerQuery(`SELECT 1 FROM operational.${table} WHERE ${column} = $1`, [idOf(body, column)]);
    expect(found.rows.length).toBe(1);
    expect((await auditEntries(h, w.companyId, { type, sourceObjectId: idOf(body, column) })).length).toBe(1);
  });

  it.each(CREATES)('G3-63: %s, the same id by another creator is 409 ID_IN_USE with no row data', async (_what, path, _table, _column, who, make) => {
    const { h, g, w } = await rows.fresh();
    const body = make(w);
    data(await call(g, 'post', path, w.tokens[who], body), 201);
    await unchanged(h, [w.companyId], async () => {
      const res = await call(g, 'post', path, w.tokens.ceo, body);
      // A request is a PM's to make: the CEO is refused before the id is read.
      if (path === '/jobs') {
        refused(res, 'ID_IN_USE');
        expect(JSON.stringify(res.body)).not.toContain('Gate New Job');
      } else refused(res, 'FORBIDDEN');
    });
  });
});

describe('G3-65 the same value again', () => {
  it('G3-65: the status, dates, title, PM, assignment and special rate already held write nothing', async () => {
    const { h, g, w } = await rows.fresh();
    const { jobId, assignments } = await job(h, w, { from: day(1020), workers: [w.worker1.userId] });
    const rate = `/jobs/${jobId}/assignments/${assignments[0]}/rate`;
    data(await call(g, 'post', rate, w.tokens.ceo, { rate: '12.34' }));
    await unchanged(h, [w.companyId], async () => {
      data(await call(g, 'patch', `/jobs/${jobId}`, w.tokens.pm1, { title: 'Gate Job' }));
      data(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(1020), scheduledEndDate: null }));
      data(await call(g, 'post', `/jobs/${jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm1.userId }));
      data(await call(g, 'post', `/jobs/${jobId}/assignments`, w.tokens.pm1, { workerId: w.worker1.userId }));
      data(await call(g, 'post', rate, w.tokens.ceo, { rate: '12.34' }));
    });
  });
});

describe('G3-65 the lists of what the user was shown hold at most 5,000 items (4.5)', () => {
  const pair = () => ({ workerId: randomUUID(), jobId: randomUUID() });
  type Capped = readonly [what: string, field: string, item: () => unknown, bad: unknown, ok: number, on: (w: World32) => [string, Record<string, unknown>]];
  const CAPPED: readonly Capped[] = [
    ['assign', 'overrideConflicts', pair, { workerId: 'x' }, 201, (w) => [`/jobs/${w.emptyJobId}/assignments`, { workerId: w.worker2.userId }]],
    ['dates', 'overrideConflicts', pair, { workerId: 'x' }, 200, (w) => [`/jobs/${w.jobs.draft}/dates`, { scheduledDate: day(1600), scheduledEndDate: null }]],
    ['reopen', 'overrideConflicts', pair, { workerId: 'x' }, 200, (w) => [`/jobs/${w.jobs.pending_closure}/reopen`, {}]],
    ['cancel', 'acknowledgedLosses', randomUUID, 'x', 200, (w) => [`/jobs/${w.jobs.scheduled}/cancel`, {}]],
    ['approving a cancellation', 'acknowledgedLosses', randomUUID, 'x', 200, (w) => [`/cancellation-requests/${w.cancellationRequestId}/approve`, {}]],
  ];

  it.each(CAPPED)('G3-65: %s: 900 KB of bad items and 5,001 good ones are 400 naming %s alone; 5,000 are taken', async (_what, field, item, bad, ok, on) => {
    const { h, g, w } = await rows.fresh();
    const [path, body] = on(w);
    const huge = Array.from({ length: Math.floor(900_000 / (JSON.stringify(bad).length + 1)) }, () => bad);
    await unchanged(h, [w.companyId], async () => {
      for (const list of [huge, Array.from({ length: 5001 }, item)]) {
        const res = await call(g, 'post', path, w.tokens.ceo, { ...body, [field]: list });
        refused(res, 'VALIDATION_ERROR', `${list.length} items`);
        expect(Object.keys(res.body.error.details)).toEqual([field]);
        expect(JSON.stringify(res.body).length).toBeLessThan(10_240);
      }
    });
    data(await call(g, 'post', path, w.tokens.ceo, { ...body, [field]: Array.from({ length: 5000 }, item) }), ok, path);
  });
});

describe('G3-65 one bad id inside the named pairs', () => {
  it.each([
    ['assign', (w: World32) => [`/jobs/${w.emptyJobId}/assignments`, { workerId: w.worker2.userId }] as const],
    ['dates', (w: World32) => [`/jobs/${w.jobs.draft}/dates`, { scheduledDate: day(1601), scheduledEndDate: null }] as const],
    ['reopen', (w: World32) => [`/jobs/${w.jobs.pending_closure}/reopen`, {}] as const],
  ])('G3-65: %s: a bad worker or job id is a 400 on overrideConflicts', async (_what, on) => {
    const { h, g, w } = await rows.fresh();
    const [path, body] = on(w);
    await unchanged(h, [w.companyId], async () => {
      for (const pair of [{ workerId: 'x', jobId: randomUUID() }, { workerId: randomUUID(), jobId: 'x' }]) {
        const res = await call(g, 'post', path, w.tokens.ceo, { ...body, overrideConflicts: [pair] });
        refused(res, 'VALIDATION_ERROR');
        expect(Object.keys(res.body.error.details)).toEqual(['overrideConflicts']);
      }
    });
  });
});

describe('G3-67 a failed audit or outbox write', () => {
  it.each(ROUTES_32.filter((r) => r.method !== 'get').map((r) => [nameOf32(r), r] as const))(
    'G3-67: %s changes nothing when the audit write fails',
    async (_name, r) => {
      const { h, g, w } = await rows.fresh();
      const token = r.roles.includes('ceo') ? w.tokens.ceo : w.tokens.pm1;
      await unchanged(h, [w.companyId], async () => {
        const res = await withAuditInsertRevoked(h, async () => send32(g, r.on(w), token).then((x) => x));
        expect([res.status, res.body.data]).toEqual([500, undefined]);
      });
    },
  );

  it.each<[string, (w: World32) => [string, unknown]]>([
    ['creating a job', (w) => ['/jobs', newJob(w)]],
    ['an assignment', (w) => [`/jobs/${w.emptyJobId}/assignments`, { workerId: w.worker2.userId }]],
    ['declaring pending closure', (w) => [`/jobs/${w.jobs.active}/pending-closure`, {}]],
    ['a cancellation', (w) => [`/jobs/${w.jobs.scheduled}/cancel`, {}]],
    ['archiving a site', (w) => [`/sites/${w.emptySiteId}/archive`, {}]],
  ])('G3-67: %s changes nothing when the outbox write fails', async (_what, make) => {
    const { h, g, w } = await rows.fresh();
    const [path, body] = make(w);
    await unchanged(h, [w.companyId], async () => {
      const res = await withRevoked(h, 'intelligence.event_outbox', 'INSERT', async () => call(g, 'post', path, w.tokens.ceo, body).then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    expect([200, 201]).toContain((await call(g, 'post', path, w.tokens.ceo, body)).status);
  });
});

describe('G3-68 words stay in their columns', () => {
  it('G3-68: titles, descriptions, notes and reasons are in no entry, event, log or error, but an active cancellation\'s reason in job_cancelled', async () => {
    const { h, g, w } = await rows.fresh();
    const tag = randomUUID().slice(0, 8);
    const mark = (what: string) => `Zq${what}${tag}`;
    h.logs.clear();
    const body = newJob(w, { title: mark('Title'), description: mark('Description') });
    data(await call(g, 'post', '/jobs', w.tokens.pm1, body), 201);
    data(await call(g, 'patch', `/jobs/${body.jobId}`, w.tokens.pm1, { title: mark('Second'), description: mark('Third') }));
    const rate = newRateRequest(w, { note: mark('Note') });
    data(await call(g, 'post', '/rate-requests', w.tokens.pm1, rate), 201);
    data(await call(g, 'post', `/rate-requests/${rate.requestId}/decline`, w.tokens.ceo, { note: mark('Decision') }));
    const cancellation = newCancellation(w.spareActiveId, { reason: mark('Asked') });
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, cancellation), 201);
    data(await call(g, 'post', `/cancellation-requests/${cancellation.requestId}/decline`, w.tokens.ceo, { note: mark('No') }));
    const error = await call(g, 'post', `/jobs/${w.jobs.active}/cancel`, w.tokens.pm1, { reason: mark('Refused') });
    refused(error, 'FORBIDDEN');
    data(await call(g, 'post', `/jobs/${w.jobs.active}/cancel`, w.tokens.ceo, { reason: mark('Final') }));
    const markers = ['Title', 'Description', 'Second', 'Third', 'Note', 'Decision', 'Asked', 'No', 'Refused'].map(mark);
    const entries = await auditEntries(h, w.companyId);
    const places = JSON.stringify([entries, await recordedEvents(h, w.companyId), h.logs.lines(), error.body]);
    expect(markers.filter((m) => places.includes(m))).toEqual([]);
    expect(entries.filter((e) => JSON.stringify(e).includes(mark('Final'))).map((e) => e.entry_type)).toEqual(['job_cancelled']);
    expect(JSON.stringify([await recordedEvents(h, w.companyId), h.logs.lines()])).not.toContain(mark('Final'));
  });
});

describe('G3-69 another module and the types of part 3.2', () => {
  const probe: ModuleRegistration = { name: 'gate_probe' };
  it('G3-69: no other module writes a job type or records a job event', async () => {
    const { h, w } = await rows.fresh();
    const r = await operationalRunner(h, [probe]);
    for (const entryType of ['job_created', 'rate_requested', 'job_closed']) {
      await expect(
        r.unit('gate_probe', w.ceo, (uow) => uow.audit.append({ entryType, sourceObjectType: 'job', sourceObjectId: randomUUID(), jobId: randomUUID() })),
      ).rejects.toThrow();
    }
    await expect(
      r.unit('gate_probe', w.ceo, (uow) =>
        uow.events.record({ eventType: 'JobCreated', sourceObjectType: 'job', sourceObjectId: randomUUID(), jobId: randomUUID(), payload: {} })),
    ).rejects.toThrow();
  });
});

describe('G3-70 route parameters are UUIDs', () => {
  it('G3-70: a parameter that is not a UUID is 400 on every route of part 3.2', async () => {
    const { g, w } = await rows.fresh();
    for (const r of ROUTES_32) {
      const c = r.on(w);
      if (!/[0-9a-f]{8}-/.test(c.path)) continue;
      const token = r.roles.includes('ceo') ? w.tokens.ceo : r.roles.includes('pm') ? w.tokens.pm1 : w.tokens.worker1;
      // Each parameter in turn.
      for (const [id] of c.path.matchAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g)) {
        const path = c.path.replace(id, 'not-a-uuid');
        refused(await send32(g, { ...c, path }, token), 'VALIDATION_ERROR', path);
      }
    }
  });
});
