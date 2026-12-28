/**
 * The fixtures of part 3.2: jobs in every status and the rows that hang from them, written by the owner. A job is
 * inserted `draft` and moved only through the changes of 4.2, so its trigger sees what a command would do. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.6, 3.7, 3.13, 9.1.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { seedOperational, type OperationalSeed } from './part-1.ts';

/** Amounts no other fixture uses: a PM may see what they asked, never a rate, so the two must differ (9.1). */
export const MARKERS_32 = { specialRate: '5529.07', askedAmount: '4471.53' } as const;

export type JobStatus = 'draft' | 'scheduled' | 'active' | 'pending_closure' | 'closed' | 'cancelled';

async function row(h: Harness, table: string, values: Record<string, unknown>): Promise<void> {
  const names = Object.keys(values).filter((n) => values[n] !== undefined);
  await h.ownerQuery(
    `INSERT INTO operational.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((n) => values[n]),
  );
}

export interface JobValues {
  readonly siteId: string;
  readonly clientId: string;
  readonly createdBy: string;
  readonly assignedPmId: string;
  readonly jobId?: string;
  readonly title?: string;
  /** `YYYY-MM-DD`; default a day no other seeded job has. */
  readonly from?: string;
  readonly to?: string;
  readonly status?: JobStatus;
  /** For `cancelled`: the status it is cancelled from. */
  readonly cancelledFrom?: 'draft' | 'scheduled' | 'active';
}

const london = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today in Europe/London (4.12), and so many days from it. */
export const day = (offset = 0): string => {
  const today = new Date(`${london.format(new Date())}T12:00:00Z`).getTime();
  return new Date(today + offset * 86_400_000).toISOString().slice(0, 10);
};

/** A date of its own for each job seeded without one, so that only a row that means to makes two jobs clash. */
let ownDates = 0;
const nextDate = (): string => day(100 + 3 * (ownDates += 1));

const PATH: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed'];

/** Moves a job one allowed change (4.2). `by` closes or cancels it. */
export async function moveJob(h: Harness, companyId: string, jobId: string, to: JobStatus, by: string): Promise<void> {
  const change: Record<JobStatus, string> = {
    draft: `status = 'draft'`,
    scheduled: `status = 'scheduled'`,
    active: `status = 'active', completed_at = NULL`,
    pending_closure: `status = 'pending_closure', completed_at = now()`,
    closed: `status = 'closed', closed_at = now(), closed_by = $3`,
    cancelled: `status = 'cancelled', cancelled_at = now(), cancelled_by = $3, cancellation_reason = 'Gate cancelled'`,
  };
  const values = change[to].includes('$3') ? [companyId, jobId, by] : [companyId, jobId];
  await h.ownerQuery(`UPDATE operational.jobs SET ${change[to]}, updated_at = now() WHERE company_id = $1 AND job_id = $2`, values);
}

/**
 * Walks a job from the status it has to `to`, one allowed step at a time (the database refuses a jump). `cancelled` is
 * reached from `active` at the latest. A shift goes in while the job is not yet closed or cancelled.
 */
export async function walkJob(h: Harness, companyId: string, jobId: string, to: JobStatus, by: string): Promise<void> {
  const found = await h.ownerQuery<{ status: JobStatus }>('SELECT status FROM operational.jobs WHERE company_id = $1 AND job_id = $2', [companyId, jobId]);
  const from = found.rows[0]!.status;
  if (to === 'cancelled') {
    if (from === 'pending_closure') await moveJob(h, companyId, jobId, 'active', by);
    await moveJob(h, companyId, jobId, 'cancelled', by);
    return;
  }
  for (const next of PATH.slice(PATH.indexOf(from) + 1, PATH.indexOf(to) + 1)) await moveJob(h, companyId, jobId, next, by);
}

export async function seedJob(h: Harness, companyId: string, values: JobValues): Promise<string> {
  const jobId = values.jobId ?? randomUUID();
  await row(h, 'jobs', {
    company_id: companyId, job_id: jobId, client_id: values.clientId, site_id: values.siteId, title: values.title ?? 'Gate Job',
    assigned_pm_id: values.assignedPmId, scheduled_date: values.from ?? nextDate(), scheduled_end_date: values.to, created_by: values.createdBy,
  });
  const status = values.status ?? 'draft';
  const upTo = status === 'cancelled' ? (values.cancelledFrom ?? 'draft') : status;
  for (const next of PATH.slice(1, PATH.indexOf(upTo) + 1)) await moveJob(h, companyId, jobId, next, values.createdBy);
  if (status === 'cancelled') await moveJob(h, companyId, jobId, 'cancelled', values.createdBy);
  return jobId;
}

export async function seedAssignment(
  h: Harness,
  companyId: string,
  jobId: string,
  workerId: string,
  assignedBy: string,
  options: { assignmentId?: string; assignedAt?: string } = {},
): Promise<string> {
  const assignmentId = options.assignmentId ?? randomUUID();
  await row(h, 'job_assignments', {
    company_id: companyId, assignment_id: assignmentId, job_id: jobId, worker_id: workerId, assigned_by: assignedBy, assigned_at: options.assignedAt,
  });
  return assignmentId;
}

export async function removeAssignment(h: Harness, companyId: string, assignmentId: string, by: string): Promise<void> {
  await h.ownerQuery(
    `UPDATE operational.job_assignments SET removed_at = t.at, items_until = t.at + interval '72 hours', removed_by = $3, updated_at = now()
       FROM (SELECT clock_timestamp() AS at) AS t WHERE company_id = $1 AND assignment_id = $2`,
    [companyId, assignmentId, by],
  );
}

/** A row of T3-7; `rate: null` removes the special rate. */
export async function seedJobRate(
  h: Harness,
  companyId: string,
  jobId: string,
  workerId: string,
  setBy: string,
  rate: string | null,
): Promise<string> {
  const jobRateId = randomUUID();
  await row(h, 'job_worker_rates', {
    company_id: companyId, job_rate_id: jobRateId, job_id: jobId, worker_id: workerId,
    rate: rate === null ? undefined : rate, rate_currency: 'GBP', set_by: setBy,
  });
  return jobRateId;
}

export interface RateRequestValues {
  readonly jobId: string;
  readonly workerId: string;
  readonly requestedBy: string;
  readonly requestId?: string;
  readonly kind?: 'normal' | 'special';
  readonly amount?: string;
  readonly note?: string;
  readonly requestedAt?: string;
}

/** A `pending` rate request. */
export async function seedRateRequest(h: Harness, companyId: string, values: RateRequestValues): Promise<string> {
  const requestId = values.requestId ?? randomUUID();
  await row(h, 'rate_requests', {
    company_id: companyId, request_id: requestId, kind: values.kind ?? 'normal', job_id: values.jobId, worker_id: values.workerId,
    amount: values.amount ?? MARKERS_32.askedAmount, currency: 'GBP', note: values.note, requested_by: values.requestedBy, requested_at: values.requestedAt,
  });
  return requestId;
}

export interface CancellationRequestValues {
  readonly jobId: string;
  readonly requestedBy: string;
  readonly requestId?: string;
  readonly reason?: string;
  readonly requestedAt?: string;
}

/** A `pending` cancellation request. */
export async function seedCancellationRequest(h: Harness, companyId: string, values: CancellationRequestValues): Promise<string> {
  const requestId = values.requestId ?? randomUUID();
  await row(h, 'cancellation_requests', {
    company_id: companyId, request_id: requestId, job_id: values.jobId, reason: values.reason ?? 'Gate reason', requested_by: values.requestedBy,
    requested_at: values.requestedAt,
  });
  return requestId;
}

/** A declined or withdrawn request, for the limits and lists. */
export async function decideRequest(
  h: Harness,
  table: 'rate_requests' | 'cancellation_requests',
  companyId: string,
  requestId: string,
  status: 'declined' | 'withdrawn',
  by: string,
): Promise<void> {
  await h.ownerQuery(
    `UPDATE operational.${table} SET status = $3, decided_by = $4, decided_at = now(), updated_at = now() WHERE company_id = $1 AND request_id = $2`,
    [companyId, requestId, status, by],
  );
}

export interface WorkSeed extends OperationalSeed {
  /** PM1's draft job on PM1's site, with worker1 assigned. */
  readonly jobId: string;
  /** A second draft job of the same site, with nothing on it. */
  readonly spareJobId: string;
  readonly assignmentId: string;
  readonly jobRateId: string;
  /** Pending, both asked by PM1. */
  readonly rateRequestId: string;
  readonly cancellationRequestId: string;
}

/** `seedOperational` and one row in every table of part 3.2. */
export async function seedWork(h: Harness): Promise<WorkSeed> {
  const base = await seedOperational(h);
  const { companyId, ceo, pm1, worker1, siteId, clientId } = base;
  const job = { siteId, clientId, createdBy: ceo.userId, assignedPmId: pm1.userId };
  const jobId = await seedJob(h, companyId, job);
  const spareJobId = await seedJob(h, companyId, job);
  const assignmentId = await seedAssignment(h, companyId, jobId, worker1.userId, ceo.userId);
  const jobRateId = await seedJobRate(h, companyId, jobId, worker1.userId, ceo.userId, MARKERS_32.specialRate);
  const rateRequestId = await seedRateRequest(h, companyId, { jobId, workerId: worker1.userId, requestedBy: pm1.userId });
  const cancellationRequestId = await seedCancellationRequest(h, companyId, { jobId, requestedBy: pm1.userId });
  return { ...base, jobId, spareJobId, assignmentId, jobRateId, rateRequestId, cancellationRequestId };
}

/** True when M2a's tables are there: seeds that need them are skipped otherwise, so that only their rows fail. */
export const hasPart2 = async (h: Harness): Promise<boolean> =>
  (await h.ownerQuery<{ found: unknown }>(`SELECT to_regclass('operational.cancellation_requests') AS found`)).rows[0]!.found !== null;
