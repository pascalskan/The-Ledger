/**
 * The database rules of part 3.2 that are not the same for every table: G3-05, 07, 08, 27, 92, 103, 104 and the frozen
 * decided request of G3-151. The generic rows (G3-01 to 04, 06, 09, 92 by name, 102) take the five tables from
 * support/phase3/schema.ts. Spec: docs/backend/phases/PHASE-3-operational.md 3.5 to 3.7, 3.12, 3.13, 4.2, 9. Every
 * statement under test is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner, asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { once } from '../../support/phase3/api.ts';
import { seedClient } from '../../support/phase3/part-1.ts';
import {
  decideRequest, moveJob, removeAssignment, seedAssignment, seedCancellationRequest, seedJob, seedRateRequest, seedWork, type JobStatus,
  type WorkSeed,
} from '../../support/phase3/part-2.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

/** A's and B's work. Built on first use, so that without the tables every row fails by itself. */
const seeds = once(async (): Promise<{ a: WorkSeed; b: WorkSeed }> => ({ a: await seedWork(h), b: await seedWork(h) }));

type Values = Record<string, unknown>;
type Table = 'jobs' | 'job_assignments' | 'job_worker_rates' | 'rate_requests' | 'cancellation_requests';

/** A new row of each table that satisfies every rule. */
const good = (a: WorkSeed, table: Table): Values =>
  ({
    jobs: {
      company_id: a.companyId, job_id: randomUUID(), client_id: a.clientId, site_id: a.siteId, title: 'Gate job', assigned_pm_id: a.pm1.userId,
      scheduled_date: '2026-03-01', created_by: a.ceo.userId,
    },
    job_assignments: {
      company_id: a.companyId, assignment_id: randomUUID(), job_id: a.spareJobId, worker_id: a.worker1.userId, assigned_by: a.ceo.userId,
    },
    job_worker_rates: {
      company_id: a.companyId, job_rate_id: randomUUID(), job_id: a.jobId, worker_id: a.worker1.userId, rate: '12.00', rate_currency: 'GBP',
      set_by: a.ceo.userId,
    },
    rate_requests: {
      company_id: a.companyId, request_id: randomUUID(), kind: 'normal', job_id: a.jobId, worker_id: a.worker1.userId, amount: '12.00',
      currency: 'GBP', requested_by: a.pm2.userId,
    },
    cancellation_requests: { company_id: a.companyId, request_id: randomUUID(), job_id: a.jobId, reason: 'Gate reason', requested_by: a.pm2.userId },
  })[table];

const statement = (table: Table, values: Values): [string, unknown[]] => [
  `INSERT INTO operational.${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`).join(', ')})`,
  Object.values(values),
];
const insert = (table: Table, values: Values): Promise<Outcome> => asOwner(h, ...statement(table, values));
const check = (constraint: string | RegExp) => ({
  ok: false,
  code: '23514',
  constraint: typeof constraint === 'string' ? constraint : (expect.stringMatching(constraint) as unknown as string),
});
const denied = (outcome: Outcome): [boolean, string | undefined] => [outcome.ok, outcome.code];
const REFUSED: [boolean, string] = [false, '42501'];
const long = (n: number): string => 'a'.repeat(n);
const now = () => new Date();

const completed = (): Values => ({ status: 'pending_closure', completed_at: now() });
const closed = (a: WorkSeed): Values => ({ status: 'closed', completed_at: now(), closed_at: now(), closed_by: a.ceo.userId });
const cancelled = (a: WorkSeed): Values => ({ status: 'cancelled', cancelled_at: now(), cancelled_by: a.ceo.userId });
const decided = (a: WorkSeed, status: string): Values => ({ status, decided_by: a.ceo.userId, decided_at: now() });

type Case = [table: Table, what: string, change: (a: WorkSeed) => Values, constraint: string | RegExp];

const BAD: Case[] = [
  ['jobs', 'an empty title', () => ({ title: '' }), 'jobs_title_check'],
  ['jobs', 'a title of 201 characters', () => ({ title: long(201) }), 'jobs_title_check'],
  ['jobs', 'a title of two lines', () => ({ title: 'a\nb' }), 'jobs_title_check'],
  ['jobs', 'an empty description', () => ({ description: '' }), 'jobs_description_check'],
  ['jobs', 'a description of 4001 characters', () => ({ description: long(4001) }), 'jobs_description_check'],
  ['jobs', 'an unknown status', () => ({ status: 'open' }), /^jobs_(status|completed_at|closed|cancelled)_check$/],
  ['jobs', 'a completion time on a draft', () => ({ completed_at: now() }), 'jobs_completed_at_check'],
  ['jobs', 'pending closure with no completion time', () => ({ status: 'pending_closure' }), 'jobs_completed_at_check'],
  ['jobs', 'closed with no time or person', () => ({ status: 'closed', completed_at: now() }), 'jobs_closed_check'],
  ['jobs', 'closed with no person', (a) => ({ ...closed(a), closed_by: null }), 'jobs_closed_check'],
  ['jobs', 'a closing time and person on a draft', (a) => ({ closed_at: now(), closed_by: a.ceo.userId }), 'jobs_closed_check'],
  ['jobs', 'closure notes on a draft', () => ({ closure_notes: 'done' }), 'jobs_closure_notes_check'],
  ['jobs', 'closure notes of 4001 characters', (a) => ({ ...closed(a), closure_notes: long(4001) }), 'jobs_closure_notes_check'],
  ['jobs', 'cancelled with no time or person', () => ({ status: 'cancelled' }), 'jobs_cancelled_check'],
  ['jobs', 'a cancelling time and person on a draft', (a) => ({ cancelled_at: now(), cancelled_by: a.ceo.userId }), 'jobs_cancelled_check'],
  ['job_assignments', 'a removal time with no person', () => { const at = now(); return { removed_at: at, items_until: at }; }, 'job_assignments_removed_check'],
  ['job_assignments', 'a remover with no time', (a) => ({ removed_by: a.ceo.userId }), 'job_assignments_removed_check'],
  ['job_assignments', 'a removal before the assignment', (a) => { const at = new Date(Date.now() - 86_400_000); return { removed_at: at, items_until: at, removed_by: a.ceo.userId }; }, 'job_assignments_removed_check'],
  ['job_worker_rates', 'a rate of 0', () => ({ rate: '0.00' }), 'job_worker_rates_rate_check'],
  ['job_worker_rates', 'a negative rate', () => ({ rate: '-1.00' }), 'job_worker_rates_rate_check'],
  ['job_worker_rates', 'another currency', () => ({ rate_currency: 'EUR' }), 'job_worker_rates_rate_currency_check'],
  ['rate_requests', 'an unknown kind', () => ({ kind: 'bonus' }), 'rate_requests_kind_check'],
  ['rate_requests', 'an amount of 0', () => ({ amount: '0.00' }), 'rate_requests_amount_check'],
  ['rate_requests', 'another currency', () => ({ currency: 'EUR' }), 'rate_requests_currency_check'],
  ['rate_requests', 'an empty note', () => ({ note: '' }), 'rate_requests_note_check'],
  ['rate_requests', 'a note of 1001 characters', () => ({ note: long(1001) }), 'rate_requests_note_check'],
  ['rate_requests', 'an unknown status', () => ({ status: 'held' }), /^rate_requests_(status|decision)_check$/],
  ['rate_requests', 'a decider on a pending request', (a) => ({ decided_by: a.ceo.userId, decided_at: now() }), 'rate_requests_decision_check'],
  ['rate_requests', 'declined with no decision time', (a) => ({ status: 'declined', decided_by: a.ceo.userId }), 'rate_requests_decision_check'],
  ['rate_requests', 'approved with no rate row', (a) => decided(a, 'approved'), 'rate_requests_decision_check'],
  ['rate_requests', 'a normal request approved with a special rate row', (a) => ({ ...decided(a, 'approved'), job_rate_id: a.jobRateId }), 'rate_requests_decision_check'],
  ['rate_requests', 'declined with a rate row', (a) => ({ ...decided(a, 'declined'), rate_id: a.rateId }), 'rate_requests_decision_check'],
  ['cancellation_requests', 'an empty reason', () => ({ reason: '' }), 'cancellation_requests_reason_check'],
  ['cancellation_requests', 'a reason of 1001 characters', () => ({ reason: long(1001) }), 'cancellation_requests_reason_check'],
  ['cancellation_requests', 'an unknown status', () => ({ status: 'held' }), /^cancellation_requests_(status|decision)_check$/],
  ['cancellation_requests', 'a decider on a pending request', (a) => ({ decided_by: a.ceo.userId, decided_at: now() }), 'cancellation_requests_decision_check'],
  ['cancellation_requests', 'approved with no decision time', (a) => ({ status: 'approved', decided_by: a.ceo.userId }), 'cancellation_requests_decision_check'],
];

const ACCEPTED: Array<[table: Table, what: string, change: (a: WorkSeed) => Values]> = [
  ['jobs', 'a title of 200 characters and a description of 4000 on two lines', () => ({ title: long(200), description: `${long(3998)}\nb` })],
  ['jobs', 'a job pending closure with its completion time', completed],
  ['jobs', 'a closed job with notes on two lines', (a) => ({ ...closed(a), closure_notes: 'a\nb' })],
  ['jobs', 'a job cancelled with no reason', cancelled],
  ['job_assignments', 'a removed assignment', (a) => { const at = new Date(Date.now() + 60_000); return { removed_at: at, items_until: at, removed_by: a.ceo.userId }; }],
  ['job_worker_rates', 'a removed special rate', () => ({ rate: null })],
  ['job_worker_rates', 'a rate of one penny', () => ({ rate: '0.01' })],
  ['rate_requests', 'a special request with a note of 1000 characters on two lines', () => ({ kind: 'special', note: `${long(998)}\nb` })],
  ['rate_requests', 'a declined request', (a) => decided(a, 'declined')],
  ['rate_requests', 'an approved normal request with its row', (a) => ({ ...decided(a, 'approved'), rate_id: a.rateId })],
  ['rate_requests', 'an approved special request with its row', (a) => ({ ...decided(a, 'approved'), kind: 'special', job_rate_id: a.jobRateId })],
  ['cancellation_requests', 'a reason of 1000 characters on two lines', () => ({ reason: `${long(998)}\nb` })],
  ['cancellation_requests', 'a withdrawn request', (a) => decided(a, 'withdrawn')],
];

describe('G3-92 each CHECK of part 3.2 refuses, under its name', () => {
  it.each(BAD)('G3-92: %s refuses %s', async (table, _what, change, constraint) => {
    const { a } = await seeds();
    expect(await insert(table, { ...good(a, table), ...change(a) })).toMatchObject(check(constraint));
  });

  it.each(ACCEPTED)('G3-92: twin, %s accepts %s', async (table, _what, change) => {
    const { a } = await seeds();
    expect(await insert(table, { ...good(a, table), ...change(a) })).toEqual({ ok: true });
  });
});

/** [constraint, table, the column that names B's row, B's value]. */
const CROSS: Array<[string, Table, string, (b: WorkSeed) => string]> = [
  ['jobs_site_id_fkey', 'jobs', 'site_id', (b) => b.siteId],
  ['jobs_created_by_fkey', 'jobs', 'created_by', (b) => b.ceo.userId],
  ['jobs_assigned_pm_id_fkey', 'jobs', 'assigned_pm_id', (b) => b.pm1.userId],
  ['job_assignments_job_id_fkey', 'job_assignments', 'job_id', (b) => b.spareJobId],
  ['job_assignments_worker_id_fkey', 'job_assignments', 'worker_id', (b) => b.worker1.userId],
  ['job_assignments_assigned_by_fkey', 'job_assignments', 'assigned_by', (b) => b.ceo.userId],
  ['job_worker_rates_job_id_fkey', 'job_worker_rates', 'job_id', (b) => b.jobId],
  ['job_worker_rates_worker_id_fkey', 'job_worker_rates', 'worker_id', (b) => b.worker1.userId],
  ['job_worker_rates_set_by_fkey', 'job_worker_rates', 'set_by', (b) => b.ceo.userId],
  ['rate_requests_job_id_fkey', 'rate_requests', 'job_id', (b) => b.jobId],
  ['rate_requests_worker_id_fkey', 'rate_requests', 'worker_id', (b) => b.worker1.userId],
  ['rate_requests_requested_by_fkey', 'rate_requests', 'requested_by', (b) => b.pm1.userId],
  ['cancellation_requests_job_id_fkey', 'cancellation_requests', 'job_id', (b) => b.jobId],
  ['cancellation_requests_requested_by_fkey', 'cancellation_requests', 'requested_by', (b) => b.pm1.userId],
];

/** [constraint, the change of A's row that names B's, B's value]: columns an insert by the app does not name. */
const CROSS_UPDATE: Array<[string, (a: WorkSeed) => string, (a: WorkSeed) => string, (b: WorkSeed) => string]> = [
  [
    'jobs_closed_by_fkey',
    (a) => `UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $1 WHERE job_id = '${a.spareJobId}'`,
    (a) => a.ceo.userId, (b) => b.ceo.userId,
  ],
  [
    'jobs_cancelled_by_fkey',
    (a) => `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $1 WHERE job_id = '${a.spareJobId}'`,
    (a) => a.ceo.userId, (b) => b.ceo.userId,
  ],
  [
    'job_assignments_removed_by_fkey',
    (a) => `UPDATE operational.job_assignments SET removed_at = now(), items_until = now(), removed_by = $1 WHERE assignment_id = '${a.assignmentId}'`,
    (a) => a.ceo.userId, (b) => b.ceo.userId,
  ],
  [
    'rate_requests_decided_by_fkey',
    (a) => `UPDATE operational.rate_requests SET status = 'declined', decided_by = $1, decided_at = now() WHERE request_id = '${a.rateRequestId}'`,
    (a) => a.ceo.userId, (b) => b.ceo.userId,
  ],
  [
    'rate_requests_rate_id_fkey',
    (a) => `UPDATE operational.rate_requests SET status = 'approved', decided_by = '${a.ceo.userId}', decided_at = now(), rate_id = $1 WHERE request_id = '${a.rateRequestId}'`,
    (a) => a.rateId, (b) => b.rateId,
  ],
  [
    'rate_requests_job_rate_id_fkey',
    (a) => `UPDATE operational.rate_requests SET status = 'approved', decided_by = '${a.ceo.userId}', decided_at = now(), job_rate_id = $1 WHERE request_id = '${a.rateRequestId}'`,
    (a) => a.jobRateId, (b) => b.jobRateId,
  ],
  [
    'cancellation_requests_decided_by_fkey',
    (a) => `UPDATE operational.cancellation_requests SET status = 'declined', decided_by = $1, decided_at = now() WHERE request_id = '${a.cancellationRequestId}'`,
    (a) => a.ceo.userId, (b) => b.ceo.userId,
  ],
];

describe('G3-05 a row of A cannot name a row of B (part 3.2)', () => {
  it.each(CROSS)('G3-05: %s', async (constraint, table, column, value) => {
    const { a, b } = await seeds();
    expect(await insert(table, good(a, table))).toEqual({ ok: true });
    expect(await insert(table, { ...good(a, table), [column]: value(b) })).toMatchObject({ ok: false, code: '23503', constraint });
  });

  it.each(CROSS_UPDATE)('G3-05: %s', async (constraint, sql, own, theirs) => {
    const { a, b } = await seeds();
    let text = sql(a);
    if (constraint === 'jobs_closed_by_fkey') {
      // Only a job pending closure may be closed.
      const jobId = await seedJob(h, a.companyId, {
        siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId, status: 'pending_closure',
      });
      text = text.replace(a.spareJobId, jobId);
    }
    if (constraint === 'rate_requests_job_rate_id_fkey') {
      // Only a special request takes a special rate row: one on a job of its own.
      const jobId = await seedJob(h, a.companyId, { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId });
      const requestId = await seedRateRequest(h, a.companyId, { jobId, workerId: a.worker1.userId, requestedBy: a.ceo.userId, kind: 'special' });
      text = text.replace(a.rateRequestId, requestId);
    }
    expect(await asOwner(h, text, [own(a)])).toEqual({ ok: true });
    expect(await asOwner(h, text, [theirs(b)])).toMatchObject({ ok: false, code: '23503', constraint });
  });
});

describe('G3-27 a job belongs to one site of one client (invariant 13)', () => {
  it('G3-27: no site is refused; another client of the company with that site, and B\'s site and client, are refused by the key', async () => {
    const { a, b } = await seeds();
    const other = await seedClient(h, a.companyId, a.ceo.userId);
    expect(await insert('jobs', good(a, 'jobs'))).toEqual({ ok: true });
    for (const column of ['site_id', 'client_id']) {
      expect(await insert('jobs', { ...good(a, 'jobs'), [column]: null })).toMatchObject({ ok: false, code: '23502' });
    }
    const key = { ok: false, code: '23503', constraint: 'jobs_site_id_fkey' };
    expect(await insert('jobs', { ...good(a, 'jobs'), client_id: other })).toMatchObject(key);
    expect(await insert('jobs', { ...good(a, 'jobs'), site_id: b.siteId, client_id: b.clientId })).toMatchObject(key);
  });
});

describe('G3-104 a job runs for at most 1,096 days', () => {
  /** 2026-01-01 and so many days after it. */
  const to = (days: number) => new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10);

  it.each<[string, number]>([['one day', 0], ['1,096 days', 1095]])('G3-104: a job of %s is accepted', async (_what, days) => {
    const { a } = await seeds();
    expect(await insert('jobs', { ...good(a, 'jobs'), scheduled_date: to(0), scheduled_end_date: to(days) })).toEqual({ ok: true });
  });

  it.each<[string, number]>([['1,097 days', 1096], ['an end before its start', -1]])('G3-104: a job of %s is refused by jobs_end_date_check', async (_what, days) => {
    const { a } = await seeds();
    expect(await insert('jobs', { ...good(a, 'jobs'), scheduled_date: to(0), scheduled_end_date: to(days) })).toMatchObject(check('jobs_end_date_check'));
  });
});

const STATUSES: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed', 'cancelled'];
/** 4.2. */
const ALLOWED = [
  'draft>scheduled', 'scheduled>active', 'active>pending_closure', 'pending_closure>active', 'pending_closure>closed', 'draft>cancelled',
  'scheduled>cancelled', 'active>cancelled',
];

describe('G3-08 the changes of a job\'s status (INV3-01)', () => {
  /** One job in each status. */
  const jobs = once(async () => {
    const { a } = await seeds();
    const base = { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId };
    const found = {} as Record<JobStatus, string>;
    for (const status of STATUSES) found[status] = await seedJob(h, a.companyId, { ...base, status });
    return { a, found };
  });

  /** The columns that go with a status, so that only the change itself can be at fault. */
  const to = (status: JobStatus, by: string): string =>
    ({
      draft: `status = 'draft', completed_at = NULL`,
      scheduled: `status = 'scheduled', completed_at = NULL`,
      active: `status = 'active', completed_at = NULL`,
      pending_closure: `status = 'pending_closure', completed_at = now()`,
      closed: `status = 'closed', completed_at = coalesce(completed_at, now()), closed_at = now(), closed_by = '${by}'`,
      cancelled: `status = 'cancelled', completed_at = NULL, cancelled_at = now(), cancelled_by = '${by}', cancellation_reason = 'Gate'`,
    })[status];

  const pairs = STATUSES.flatMap((from) => STATUSES.filter((next) => next !== from).map((next): [JobStatus, JobStatus] => [from, next]));

  it.each(pairs)('G3-08: %s to %s is taken or refused as 4.2 says, by app and owner', async (from, next) => {
    const { a, found } = await jobs();
    const update = `UPDATE operational.jobs SET ${to(next, a.ceo.userId)} WHERE job_id = '${found[from]}'`;
    const outcomes = [await asRole(h, 'ledger_app', update), await asOwner(h, update)];
    for (const outcome of outcomes) {
      if (ALLOWED.includes(`${from}>${next}`)) expect(outcome).toEqual({ ok: true });
      else expect(denied(outcome)).toEqual(REFUSED);
    }
  });

  it('G3-08: an active job is not cancelled without a reason', async () => {
    const { a, found } = await jobs();
    const update = `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = '${a.ceo.userId}' WHERE job_id = '${found.active}'`;
    expect(denied(await asRole(h, 'ledger_app', update))).toEqual(REFUSED);
    expect(denied(await asOwner(h, update))).toEqual(REFUSED);
  });

  it.each(['closed', 'cancelled'] as const)('G3-08: a %s job takes no update at all', async (status) => {
    const { a, found } = await jobs();
    for (const change of ["title = 'other'", "description = 'other'", `assigned_pm_id = '${a.pm2.userId}'`, 'updated_at = clock_timestamp()']) {
      const update = `UPDATE operational.jobs SET ${change} WHERE job_id = '${found[status]}'`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
  });
});

describe('G3-151 a decided request takes no update', () => {
  it.each(['rate_requests', 'cancellation_requests'] as const)('G3-151: %s, declined, is frozen for app and owner', async (table) => {
    const { a } = await seeds();
    const job = await seedJob(h, a.companyId, { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId });
    const requestId =
      table === 'rate_requests'
        ? await seedRateRequest(h, a.companyId, { jobId: job, workerId: a.worker1.userId, requestedBy: a.ceo.userId })
        : await seedCancellationRequest(h, a.companyId, { jobId: job, requestedBy: a.ceo.userId });
    const change = `UPDATE operational.${table} SET updated_at = clock_timestamp() WHERE request_id = '${requestId}'`;
    expect(await asRole(h, 'ledger_app', change)).toEqual({ ok: true });
    await decideRequest(h, table, a.companyId, requestId, 'declined', a.ceo.userId);
    expect(denied(await asRole(h, 'ledger_app', change))).toEqual(REFUSED);
    expect(denied(await asOwner(h, change))).toEqual(REFUSED);
  });
});

describe('G3-92 one pending request for one target, one current assignment', () => {
  const taken = (constraint: string) => ({ ok: false, code: '23505', constraint });

  it('G3-92: a second current assignment of a worker on a job is refused; after a removal it is accepted', async () => {
    const { a } = await seeds();
    const job = await seedJob(h, a.companyId, { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId });
    const first = await seedAssignment(h, a.companyId, job, a.worker1.userId, a.ceo.userId);
    const again = { ...good(a, 'job_assignments'), job_id: job };
    expect(await insert('job_assignments', again)).toMatchObject(taken('job_assignments_current_key'));
    await removeAssignment(h, a.companyId, first, a.ceo.userId);
    expect(await insert('job_assignments', again)).toEqual({ ok: true });
  });

  it('G3-92: the pending keys: normal by requester and worker, special by job too, cancellation by requester and job', async () => {
    const { a } = await seeds();
    // PM1 holds a pending normal request for worker1 and a pending cancellation request on the seeded job.
    const normal = { ...good(a, 'rate_requests'), requested_by: a.pm1.userId, job_id: a.spareJobId };
    expect(await insert('rate_requests', normal)).toMatchObject(taken('rate_requests_pending_normal_key'));
    expect(await insert('rate_requests', { ...normal, kind: 'special' })).toEqual({ ok: true });
    await seedRateRequest(h, a.companyId, { jobId: a.jobId, workerId: a.worker1.userId, requestedBy: a.ceo.userId, kind: 'special' });
    const special = { ...good(a, 'rate_requests'), kind: 'special', requested_by: a.ceo.userId };
    expect(await insert('rate_requests', special)).toMatchObject(taken('rate_requests_pending_special_key'));
    expect(await insert('rate_requests', { ...special, job_id: a.spareJobId })).toEqual({ ok: true });
    const cancel = { ...good(a, 'cancellation_requests'), requested_by: a.pm1.userId };
    expect(await insert('cancellation_requests', cancel)).toMatchObject(taken('cancellation_requests_pending_key'));
    expect(await insert('cancellation_requests', { ...cancel, job_id: a.spareJobId })).toEqual({ ok: true });
  });
});

describe('G3-07 the same caller-made id in two companies (part 3.2)', () => {
  it('G3-07: company B stores a job, a rate request and a cancellation request under the ids A used', async () => {
    const { a, b } = await seeds();
    const jobId = randomUUID();
    const rateRequest = randomUUID();
    const cancellation = randomUUID();
    for (const c of [a, b]) {
      await seedJob(h, c.companyId, { jobId, siteId: c.siteId, clientId: c.clientId, createdBy: c.ceo.userId, assignedPmId: c.pm1.userId });
      await seedRateRequest(h, c.companyId, { requestId: rateRequest, jobId, workerId: c.worker1.userId, requestedBy: c.pm2.userId });
      await seedCancellationRequest(h, c.companyId, { requestId: cancellation, jobId, requestedBy: c.pm2.userId });
    }
    const found = await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM operational.jobs WHERE job_id = $1', [jobId]);
    expect(found.rows[0]!.n).toBe(2);
  });
});

describe('G3-103 removed_at and removed_by of an assignment are final', () => {
  it('G3-103: once set they cannot be changed or cleared, by app or owner', async () => {
    const { a } = await seeds();
    const job = await seedJob(h, a.companyId, { siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId });
    const id = await seedAssignment(h, a.companyId, job, a.worker1.userId, a.ceo.userId);
    const where = `assignment_id = '${id}'`;
    const set = `UPDATE operational.job_assignments SET removed_at = now(), items_until = now(), removed_by = '${a.ceo.userId}' WHERE ${where}`;
    expect(await asRole(h, 'ledger_app', set)).toEqual({ ok: true });
    await removeAssignment(h, a.companyId, id, a.ceo.userId);
    for (const change of [
      "removed_at = removed_at + interval '1 day'",
      `removed_by = '${a.pm1.userId}'`,
      'removed_at = NULL, removed_by = NULL',
      'removed_at = NULL',
      'removed_by = NULL',
    ]) {
      const update = `UPDATE operational.job_assignments SET ${change} WHERE ${where}`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
  });
});

/** `moveJob` is what the other files of part 3.2 seed with: it must walk every allowed change. */
describe('G3-00 the job fixtures', () => {
  it('G3-00: a job is moved to pending closure, back to active, and closed', async () => {
    const { a } = await seeds();
    const job = await seedJob(h, a.companyId, {
      siteId: a.siteId, clientId: a.clientId, createdBy: a.ceo.userId, assignedPmId: a.pm1.userId, status: 'pending_closure',
    });
    for (const status of ['active', 'pending_closure', 'closed'] as const) await moveJob(h, a.companyId, job, status, a.ceo.userId);
    const found = await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [job]);
    expect(found.rows[0]!.status).toBe('closed');
  });
});
