/**
 * Rows of part 4.4: a company of one test, jobs ready to close, what closing may and may not change, and two requests
 * held behind one job row. Spec: docs/backend/phases/PHASE-4-review-centre.md 4.9, 4.12 and 6.3.
 */
import { randomUUID } from 'node:crypto';
import type { Response, Test } from 'supertest';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { waitForLockWaiters } from '../phase1/race.ts';
import { start } from '../phase2/http.ts';
import { holdThenCommit } from '../phase2/seed.ts';
import type { Gate32 } from '../phase3/api-2.ts';
import { call } from '../phase3/api.ts';
import { walkJob, type JobStatus } from '../phase3/part-2.ts';
import { seedShift } from '../phase3/shifts.ts';
import { seedScene, at, type Scene } from './app.ts';
import { get, issue, jobIn, post, sent, still, tokenFor, type Body } from './intake.ts';
import { sentReport, type Bench } from './review.ts';

export interface World {
  readonly s: Scene;
  readonly c: string;
  readonly p1: string;
  readonly p2: string;
  readonly w1: string;
}

/** A company of its own for one test. */
export async function world(h: Harness): Promise<World> {
  const s = await seedScene(h);
  return { s, c: await tokenFor(h, s.ceo), p1: await tokenFor(h, s.pm1), p2: await tokenFor(h, s.pm2), w1: await tokenFor(h, s.worker1) };
}

export interface Job {
  readonly jobId: string;
  /** Worker1's assignment on it. */
  readonly assignmentId: string;
}

/** PM1's job with worker1: `build` runs while it is active, and the job then goes on to `status`. */
export async function readyJob(h: Harness, w: World, build?: (job: Job) => Promise<unknown>, status: JobStatus = 'pending_closure'): Promise<Job> {
  const made = await jobIn(h, w.s, 'active', [w.s.worker1.userId]);
  const job: Job = { jobId: made.jobId, assignmentId: made.assignments[0]! };
  await build?.(job);
  await walkJob(h, w.s.companyId, job.jobId, status, w.s.ceo.userId);
  return job;
}

let slot = 0;
/** An ended shift of worker1 on the job, with no timesheet, on a stretch of its own. */
export async function bareShift(h: Harness, w: World, job: Job): Promise<string> {
  const startedAt = at(w.s, -20 * 86400 + (slot += 1) * 7200);
  return seedShift(h, {
    companyId: w.s.companyId, jobId: job.jobId, workerId: w.s.worker1.userId, assignmentId: job.assignmentId,
    startedAt, endedAt: new Date(new Date(startedAt).getTime() + 3_600_000).toISOString(),
  });
}

export const reportOn = async (h: Harness, app: Bench, w: World, job: Job): Promise<string> =>
  sentReport(app, w.w1, await bareShift(h, w, job));

export async function sentIssue(app: Bench, token: string, jobId: string, more: Body = {}): Promise<string> {
  const body = issue(jobId, more);
  sent(await post(app.gate, token, '/me/issues', body));
  return body.issueId as string;
}

export const issueStep = async (app: Bench, token: string, id: string, step: 'acknowledge' | 'start' | 'resolve') =>
  sent(await post(app.gate, token, `/issues/${id}/${step}`, step === 'resolve' ? { resolutionNote: 'Gate resolved' } : {}), 200);

export const preview = (app: Bench, token: string, jobId: string) => get(app.gate, token, `/jobs/${jobId}/closure`);
export const close = (app: Bench, token: string, jobId: string, body: Body = {}) => post(app.gate, token, `/jobs/${jobId}/closure`, body);
export const cancel = (app: Bench, token: string, jobId: string, more: Body = {}) =>
  call(app.gate as unknown as Gate32, 'post', `/jobs/${jobId}/cancel`, token, { reason: 'Gate reason', ...more });

/** The refusals of 6.4 these rows meet, with their statuses. */
const STATUS = {
  FORBIDDEN: 403, VALIDATION_ERROR: 400, UNFINISHED_ITEMS: 409, ALREADY_DECIDED: 409, UNRESOLVED_LOSSES: 409, JOB_NOT_OPEN: 422,
  ISSUE_UNACKNOWLEDGED: 422, INVALID_TRANSITION: 422, SHIFT_IN_PROGRESS: 422, PENDING_SUBMISSIONS: 422, UPLOAD_CLOSED: 422,
} as const;

export function refusedWith(res: Response, code: keyof typeof STATUS, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, STATUS[code], code]);
  expect(res.body.data).toBeUndefined();
  return res.body.error.details;
}

export interface Item {
  readonly kind: string;
  readonly id: string;
}
export const itemsOf = (kind: string, ...ids: string[]): Item[] => ids.map((id) => ({ kind, id }));
/** For comparing lists whose order no row is about. */
export const sorted = (items: readonly Item[]): string[] => items.map((i) => `${i.kind}:${i.id}`).sort();

/** The job, its requests and its items as Operational holds them: `still` compares only the Review Centre's rows. */
export async function jobState(h: Harness, jobId: string): Promise<unknown> {
  const rows = async (table: string) =>
    (await h.ownerQuery<{ row: string }>(`SELECT row_to_json(t)::text AS row FROM operational.${table} t WHERE job_id = $1 ORDER BY 1`, [jobId])).rows.map((r) => r.row);
  const out: Record<string, string[]> = {};
  for (const table of ['jobs', 'rate_requests', 'cancellation_requests', 'job_milestones', 'job_deliverables', 'shifts']) out[table] = await rows(table);
  return out;
}

/** Nothing is written: no review row, audit entry or event, and nothing of the job's. */
export async function untouched(h: Harness, w: World, jobId: string, work: () => Promise<unknown>): Promise<void> {
  const before = await jobState(h, jobId);
  await still(h, w.s.companyId, work);
  expect(await jobState(h, jobId)).toEqual(before);
}

export const statusOf = async (h: Harness, jobId: string): Promise<string> =>
  (await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status;

export const jobAudit = async (h: Harness, jobId: string, type: string) =>
  (await h.ownerQuery<{ actor_id: string; new_value: any }>(
    'SELECT actor_id, new_value FROM audit.audit_entries WHERE job_id = $1 AND entry_type = $2 ORDER BY 1', [jobId, type],
  )).rows;

export const closedEvents = async (h: Harness, jobId: string): Promise<number> =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE job_id = $1 AND event_type = 'JobClosed'`, [jobId])).rows[0]!.n;

const waiting = async (h: Harness) =>
  (await h.ownerQuery<{ pid: number; blockers: number[] }>(
    "SELECT pid, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
  )).rows;

/**
 * The job row is held; `first` is sent and seen to wait, then `second`, which waits behind `first`; then the row is let go.
 * So both are under way, and `first` has the job first.
 */
export async function behindTheJob(h: Harness, jobId: string, first: () => Test, second: () => Test): Promise<[Response, Response]> {
  const held = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE', [jobId]);
  try {
    const one = start(first());
    await waitForLockWaiters(h, 1);
    const [before] = await waiting(h);
    const two = start(second());
    await waitForLockWaiters(h, 2);
    const later = (await waiting(h)).find((row) => row.pid !== before!.pid);
    expect(later?.blockers).toContain(before!.pid);
    await held.commit();
    return await Promise.all([one, two]);
  } finally {
    await held.release();
  }
}

export const randomItems = (n: number): Item[] => Array.from({ length: n }, () => ({ kind: 'issue', id: randomUUID() }));

