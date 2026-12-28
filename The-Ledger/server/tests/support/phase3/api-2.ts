/**
 * The routes of part 3.2 as the gate calls them, with the fakes and the test-owned module of 9.1 ("Seams"). Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.2, 4.9, 4.13, 6.1 to 6.4, 9.1. Part 3.1's table (api.ts) is left as it
 * is: its gate runs before these routes exist.
 *
 * Read from the specification and not named by it: `createOperationalModule` takes each port as the object that
 * implements it, and `index.ts` exports the closure port's token as `jobClosurePort` (as Identity exports
 * `archivedWorkPort`).
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, expect } from 'vitest';
import {
  userAuthorityPort, type ModuleDeps, type ModuleRegistration, type PortToken, type UnitOfWork,
} from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../harness.ts';
import type { Gate } from '../phase2/http.ts';
import { seedUser, type SeededUser } from '../users.ts';
import { call, once, operationalGate, REFUSALS, tokenOf, VIEW_KEYS, world, type Method, type Role, type World } from './api.ts';
import {
  loadOperational, seedSite, seedWorkerProfile, seedWorkerRate, MARKERS, type OperationalAppOptions, type OperationalFactoryOptions,
} from './part-1.ts';
import {
  day, moveJob, seedAssignment, seedCancellationRequest, seedJob, seedRateRequest, type JobStatus, type JobValues,
} from './part-2.ts';

// ---------------------------------------------------------------------------
// The Review Centre's side of the two ports, faked
// ---------------------------------------------------------------------------

export interface Loss {
  readonly submissionId: string;
  readonly type: 'timesheet' | 'report' | 'expense';
}
export interface Pending {
  readonly timesheet: number;
  readonly report: number;
  readonly expense: number;
}

export const NOTHING_PENDING: Pending = { timesheet: 0, report: 0, expense: 0 };
export const loss = (type: Loss['type'] = 'timesheet'): Loss => ({ submissionId: randomUUID(), type });

export interface Reviewer {
  readonly port: {
    countForJob(uow: UnitOfWork, jobId: string): Promise<Pending>;
    lossesForJob(uow: UnitOfWork, jobId: string): Promise<Loss[]>;
    unacknowledgedSeriousIssues(uow: UnitOfWork, jobId: string): Promise<string[]>;
  };
  /** Read when asked, never cached. */
  readonly pending: Map<string, Pending>;
  readonly losses: Map<string, Loss[]>;
  readonly issues: Map<string, string[]>;
  readonly asked: Array<{ method: 'countForJob' | 'lossesForJob' | 'unacknowledgedSeriousIssues'; jobId: string }>;
  /** Runs before an answer is read: a latch test holds the unit here. */
  before: ((jobId: string) => Promise<void>) | undefined;
}

export function fakeReviewer(): Reviewer {
  const reviewer: Reviewer = {
    pending: new Map(),
    losses: new Map(),
    issues: new Map(),
    asked: [],
    before: undefined,
    port: {
      async countForJob(_uow, jobId) {
        reviewer.asked.push({ method: 'countForJob', jobId });
        await reviewer.before?.(jobId);
        return reviewer.pending.get(jobId) ?? NOTHING_PENDING;
      },
      async lossesForJob(_uow, jobId) {
        reviewer.asked.push({ method: 'lossesForJob', jobId });
        await reviewer.before?.(jobId);
        return reviewer.losses.get(jobId) ?? [];
      },
      async unacknowledgedSeriousIssues(_uow, jobId) {
        reviewer.asked.push({ method: 'unacknowledgedSeriousIssues', jobId });
        await reviewer.before?.(jobId);
        return reviewer.issues.get(jobId) ?? [];
      },
    },
  };
  return reviewer;
}

// ---------------------------------------------------------------------------
// The test-owned module: requires the closure port, and runs units for public functions
// ---------------------------------------------------------------------------

/** D-39 (4.9). `kind` is a plain string here: the list of kinds is the module's (`UNFINISHED_KINDS`). */
export interface UnfinishedItem {
  readonly kind: string;
  readonly id: string;
}

export interface ClosurePort {
  lockForClosure(uow: UnitOfWork, jobId: string): Promise<Record<string, unknown>>;
  unfinishedForJob(uow: UnitOfWork, jobId: string): Promise<readonly UnfinishedItem[]>;
  close(uow: UnitOfWork, jobId: string, notes: string | null, acknowledged: readonly UnfinishedItem[]): Promise<unknown>;
  recordBlocked(uow: UnitOfWork, jobId: string, pendingCounts: Pending): Promise<unknown>;
}

export interface Closer {
  readonly module: ModuleRegistration;
  /** Filled when the app is built. */
  deps: ModuleDeps | undefined;
  port: ClosurePort | undefined;
  /** Set to have the module's subscriber of `GateReviewAsked` call the port; what it threw. */
  asked: { jobId: string | undefined; caught: unknown };
  /** A unit of this module for a system actor (9.1): for port refusals and public functions. */
  system<T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T>;
  /** What `POST /__close` passes to `close` for a job, in process (a long list is not a request body). */
  readonly acknowledged: Map<string, readonly UnfinishedItem[]>;
  /** What the port last threw inside a route of this module. */
  refusal: unknown;
  /** A latch test holds the route's unit after `lockForClosure`, and after the port's write, before its commit. */
  pause: ((at: 'locked' | 'closed') => Promise<void>) | undefined;
}

export const GATE_AUDIT = 'gate_review_ran';
export const GATE_EVENT = 'GateReviewAsked';

/**
 * `POST /api/v1/__close/:jobId` (`{ notes?, acknowledged?, blocked?, without? }`): one unit of the signed-in user that
 * confirms them as Phase 4 must, locks, and closes or records the block. `without: 'lock'` leaves `lockForClosure` out.
 * `GET /api/v1/__close/:jobId` answers `unfinishedForJob` after the lock, or without it (`?without=lock`).
 */
export async function closer(): Promise<Closer> {
  const index = await loadOperational();
  const token = (index as unknown as { jobClosurePort?: PortToken<ClosurePort> }).jobClosurePort;
  if (token === undefined) throw new Error('gate: the operational index exports no jobClosurePort');
  const made: Closer = {
    deps: undefined,
    port: undefined,
    pause: undefined,
    acknowledged: new Map(),
    refusal: undefined,
    asked: { jobId: undefined, caught: undefined },
    system: (companyId, work) => made.deps!.runInTransaction(createSystemContext(companyId, 'script'), work),
    module: {
      name: 'gate_review',
      requiresPorts: [token, userAuthorityPort],
      auditEntryTypes: [{ type: GATE_AUDIT, jobRequired: false }],
      producesEvents: [{ type: GATE_EVENT, jobRequired: false }],
      // Built by the worker only.
      subscribers: (deps) => {
        const port = deps.ports.get(token);
        return [{
          name: 'gate_review.on_asked',
          eventTypes: [GATE_EVENT],
          tenantStatusPolicy: 'any' as const,
          async handle(_event: unknown, uow: UnitOfWork): Promise<void> {
            try {
              await port.close(uow, made.asked.jobId!, null, []);
            } catch (error) {
              made.asked.caught = error;
            }
          },
        }];
      },
      apiRouters: {
        '/__close': (deps) => {
          made.deps = deps;
          const port = (made.port = deps.ports.get(token));
          const authority = deps.ports.get(userAuthorityPort);
          const router = Router();
          router.get('/:jobId', async (req, res) => {
            const jobId = req.params.jobId!;
            const data = await deps.runInTransaction(deps.contextOf(req), async (uow) => {
              await authority.lockAndConfirm(uow, ['ceo', 'pm']);
              if (req.query.without !== 'lock') await port.lockForClosure(uow, jobId);
              return port.unfinishedForJob(uow, jobId);
            });
            res.json({ data });
          });
          router.post('/:jobId', async (req, res) => {
            const jobId = req.params.jobId!;
            const body = (req.body ?? {}) as { notes?: string; acknowledged?: UnfinishedItem[]; blocked?: Pending; without?: 'lock' };
            const data = await deps.runInTransaction(deps.contextOf(req), async (uow) => {
              await authority.lockAndConfirm(uow, ['ceo', 'pm']);
              const job = body.without === 'lock' ? undefined : await port.lockForClosure(uow, jobId);
              if (job !== undefined) await made.pause?.('locked');
              if (body.blocked) await port.recordBlocked(uow, jobId, body.blocked);
              else {
                const items = made.acknowledged.get(jobId) ?? body.acknowledged ?? [];
                await port.close(uow, jobId, body.notes ?? null, items).catch((error: unknown) => {
                  made.refusal = error;
                  throw error;
                });
              }
              await made.pause?.('closed');
              return job ?? null;
            });
            res.json({ data });
          });
          return router;
        },
      },
    },
  };
  return made;
}

// ---------------------------------------------------------------------------
// The app of part 3.2
// ---------------------------------------------------------------------------

export interface Gate32 extends Gate {
  readonly reviewer: Reviewer;
}

/** The real modules and the fake reviewer. `identity.archivedWork` is required when the module provides it (part-1.ts). */
export async function gate32(
  h: Harness,
  options: Omit<OperationalAppOptions, 'operational'> & { operational?: OperationalFactoryOptions } = {},
): Promise<Gate32> {
  const reviewer = fakeReviewer();
  const gate = await operationalGate(h, {
    ...options,
    operational: { pendingSubmissions: reviewer.port, ...options.operational },
  });
  return Object.assign(gate, { reviewer });
}

// ---------------------------------------------------------------------------
// The world: a job in each state
// ---------------------------------------------------------------------------

export interface World32 extends World {
  /** PM1's jobs on PM1's site, each with worker1 assigned. `closed` and `cancelled` keep the assignment too. */
  readonly jobs: Readonly<Record<JobStatus, string>>;
  readonly assignments: Readonly<Record<JobStatus, string>>;
  /** PM1's draft job with nobody on it. */
  readonly emptyJobId: string;
  /** PM1's second active job, with no request about it: a PM may only ask to cancel it. */
  readonly spareActiveId: string;
  /** A site of PM1's with no job. */
  readonly emptySiteId: string;
  /** Pending, asked by PM1: a normal rate for worker1 on the draft job; to cancel the active job. */
  readonly rateRequestId: string;
  readonly cancellationRequestId: string;
}

const STATUSES: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed', 'cancelled'];

export type NewJob = Partial<JobValues> & { readonly workers?: readonly string[] };

/** A job of the seeded site, PM1's unless said, with these workers assigned. */
export async function job(h: Harness, w: World, values: NewJob = {}): Promise<{ jobId: string; assignments: string[] }> {
  const { workers = [], ...rest } = values;
  const status = rest.status ?? 'draft';
  // Assignments are made while the job is a draft: a finished job takes none.
  const jobId = await seedJob(h, w.companyId, {
    siteId: w.siteId, clientId: w.clientId, createdBy: w.ceo.userId, assignedPmId: w.pm1.userId, ...rest, status: 'draft',
  });
  const assignments: string[] = [];
  for (const workerId of workers) assignments.push(await seedAssignment(h, w.companyId, jobId, workerId, w.ceo.userId));
  if (status !== 'draft') await advance(h, w, jobId, status, rest.cancelledFrom);
  return { jobId, assignments };
}

/** Moves a seeded draft to `status` through the allowed changes. */
export async function advance(h: Harness, w: World, jobId: string, status: JobStatus, cancelledFrom: 'draft' | 'scheduled' | 'active' = 'draft'): Promise<void> {
  const path: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed'];
  const upTo = status === 'cancelled' ? cancelledFrom : status;
  for (const next of path.slice(1, path.indexOf(upTo) + 1)) await moveJob(h, w.companyId, jobId, next, w.ceo.userId);
  if (status === 'cancelled') await moveJob(h, w.companyId, jobId, 'cancelled', w.ceo.userId);
}

/** Another worker of the company with a profile and a base rate, so that they may be assigned. */
export async function addWorker(h: Harness, w: World, rate: string = MARKERS.secondRate): Promise<SeededUser> {
  const user = await seedUser(h, { companyId: w.companyId, role: 'worker' });
  await seedWorkerProfile(h, w.companyId, user.userId, w.ceo.userId);
  await seedWorkerRate(h, w.companyId, user.userId, w.ceo.userId, { rate });
  return user;
}

export async function addUser(h: Harness, gate: Gate, companyId: string, role: 'ceo' | 'pm'): Promise<{ user: SeededUser; token: string }> {
  const user = await seedUser(h, { companyId, role });
  return { user, token: await tokenOf(gate, user) };
}

/** `world` of part 3.1, with worker2 assignable and a job in every state. */
export async function world32(h: Harness, gate: Gate): Promise<World32> {
  const w = await world(h, gate);
  await seedWorkerProfile(h, w.companyId, w.worker2.userId, w.ceo.userId);
  await seedWorkerRate(h, w.companyId, w.worker2.userId, w.ceo.userId, { rate: MARKERS.secondRate });
  const jobs = {} as Record<JobStatus, string>;
  const assignments = {} as Record<JobStatus, string>;
  for (const status of STATUSES) {
    const made = await job(h, w, { status, workers: [w.worker1.userId], title: `MARKER-JOB-${status}` });
    jobs[status] = made.jobId;
    assignments[status] = made.assignments[0]!;
  }
  const emptyJobId = (await job(h, w)).jobId;
  const spareActiveId = (await job(h, w, { status: 'active', workers: [w.worker1.userId] })).jobId;
  const emptySiteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
  const rateRequestId = await seedRateRequest(h, w.companyId, { jobId: jobs.draft, workerId: w.worker1.userId, requestedBy: w.pm1.userId });
  const cancellationRequestId = await seedCancellationRequest(h, w.companyId, { jobId: jobs.active, requestedBy: w.pm1.userId });
  return { ...w, jobs, assignments, emptyJobId, spareActiveId, emptySiteId, rateRequestId, cancellationRequestId };
}

// ---------------------------------------------------------------------------
// Answers and refusals
// ---------------------------------------------------------------------------

export const REFUSALS_32 = {
  ...REFUSALS,
  INVALID_TRANSITION: 422,
  JOB_NOT_OPEN: 422,
  NOT_ASSIGNED: 422,
  SITE_NOT_ACTIVE: 422,
  SITE_HAS_OPEN_JOBS: 422,
  PENDING_SUBMISSIONS: 422,
  ISSUE_UNACKNOWLEDGED: 422,
  REASON_REQUIRED: 422,
  NO_ASSIGNED_WORKER: 422,
  LAST_WORKER: 422,
  REQUEST_NOT_NEEDED: 422,
  SCHEDULING_CONFLICT: 409,
  UNRESOLVED_LOSSES: 409,
  REQUEST_PENDING: 409,
  REQUEST_NOT_PENDING: 409,
  REQUEST_BLOCKED: 409,
  RATE_CHANGED: 409,
  REQUEST_LIMIT: 429,
} as const;

/** The keys of `details` where 6.4 gives a refusal any; every other refusal carries none. */
const DETAILS: Partial<Record<keyof typeof REFUSALS_32, string>> = {
  SCHEDULING_CONFLICT: 'clashes',
  UNRESOLVED_LOSSES: 'losses',
  ISSUE_UNACKNOWLEDGED: 'issueIds',
  REQUEST_BLOCKED: 'blocker',
  REQUEST_LIMIT: 'retryAfterSeconds',
};

/** Exact status, code and keys of `details`, in the platform's envelope, with no data. Returns `details`. */
export function refused(res: Response, code: keyof typeof REFUSALS_32, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, REFUSALS_32[code], code]);
  expect(res.body.data).toBeUndefined();
  // A 400 names its fields, which each row asserts where it matters.
  if (code !== 'VALIDATION_ERROR') {
    const key = DETAILS[code];
    expect([label, code, Object.keys(res.body.error.details ?? {})]).toEqual([label, code, key === undefined ? [] : [key]]);
  }
  return res.body.error.details;
}

/** The data of an answer with this status. */
export function data(res: Response, status = 200, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, status, undefined]);
  return res.body.data;
}

const words = (list: string): string[] => list.split(' ');

export const VIEWS_32 = {
  job: words(
    'jobId title description status scheduledDate scheduledEndDate clientId clientName siteId siteName siteAddress assignedPm completedAt closedAt closedBy closureNotes cancelledAt cancellationReason createdAt updatedAt',
  ),
  scheduleEntry: words('jobId title status scheduledDate scheduledEndDate overdue siteId siteName siteAddress assignedPm crew conflicts'),
  clash: words('workerId jobId title siteName scheduledDate scheduledEndDate assignedPm'),
  assignmentForCeo: words('assignmentId jobId worker assignedAt removedAt itemsUntil overrideRate rateCurrency'),
  assignmentForPm: words('assignmentId jobId worker assignedAt removedAt itemsUntil'),
  rateRequest: words('requestId kind jobId jobTitle worker amount currency note requestedBy requestedAt status blocker decidedBy decidedAt decisionNote'),
  cancellationRequest: words('requestId jobId jobTitle reason requestedBy requestedAt status blocker decidedBy decidedAt decisionNote'),
  workerJob: words('jobId title status scheduledDate scheduledEndDate overdue siteAddress accessNotes siteContacts'),
  siteContact: words('kind name role phone email'),
  personRef: [...VIEW_KEYS.personRef],
} as const;

export function keys(value: unknown, view: keyof typeof VIEWS_32, more: readonly string[] = []): void {
  expect([view, Object.keys(value as object).sort()]).toEqual([view, [...VIEWS_32[view], ...more].sort()]);
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

export const newJob = (w: World, more: Record<string, unknown> = {}) => ({
  jobId: randomUUID(), siteId: w.siteId, clientId: w.clientId, title: 'Gate New Job', assignedPmId: w.pm1.userId, scheduledDate: day(700), ...more,
});
export const newRateRequest = (w: World32, more: Record<string, unknown> = {}) => ({
  requestId: randomUUID(), kind: 'special', jobId: w.jobs.scheduled, workerId: w.worker1.userId, amount: '4471.53', ...more,
});
export const newCancellation = (jobId: string, more: Record<string, unknown> = {}) => ({ requestId: randomUUID(), jobId, reason: 'Gate reason', ...more });

export interface Call32 {
  readonly method: Method;
  readonly path: string;
  readonly body?: unknown;
}
export const send32 = (gate: Gate, c: Call32, token: string | undefined): Test => call(gate, c.method, c.path, token, c.body);

// ---------------------------------------------------------------------------
// The route table (6.1, 6.2: what part 3.2 adds)
// ---------------------------------------------------------------------------

export interface Route32 {
  readonly path: string;
  readonly method: Method;
  readonly roles: readonly Role[];
  /** A call of this world that succeeds and, for a write, changes something. */
  readonly on: (w: World32) => Call32;
  readonly ok: number;
}

const management: readonly Role[] = ['ceo', 'pm'];
const ceoOnly: readonly Role[] = ['ceo'];
const pmOnly: readonly Role[] = ['pm'];

const route = (
  method: Method, path: string, roles: readonly Role[], at: (w: World32) => string, body?: (w: World32) => unknown, ok = 200,
): Route32 => ({ method, path, roles, ok, on: (w) => ({ method, path: at(w), ...(body ? { body: body(w) } : {}) }) });

export const ROUTES_32: readonly Route32[] = [
  route('get', '/jobs', management, () => '/jobs'),
  route('get', '/jobs/:jobId', management, (w) => `/jobs/${w.jobs.draft}`),
  route('post', '/jobs', management, () => '/jobs', (w) => newJob(w), 201),
  route('patch', '/jobs/:jobId', management, (w) => `/jobs/${w.jobs.draft}`, () => ({ title: 'Gate Renamed Job' })),
  route('post', '/jobs/:jobId/dates', management, (w) => `/jobs/${w.jobs.draft}/dates`, () => ({ scheduledDate: day(900), scheduledEndDate: null })),
  route('post', '/jobs/:jobId/schedule', management, (w) => `/jobs/${w.jobs.draft}/schedule`),
  route('post', '/jobs/:jobId/pending-closure', management, (w) => `/jobs/${w.jobs.active}/pending-closure`),
  route('post', '/jobs/:jobId/reopen', management, (w) => `/jobs/${w.jobs.pending_closure}/reopen`, () => ({})),
  route('post', '/jobs/:jobId/cancel', management, (w) => `/jobs/${w.jobs.scheduled}/cancel`, () => ({})),
  route('post', '/jobs/:jobId/pm', ceoOnly, (w) => `/jobs/${w.jobs.draft}/pm`, (w) => ({ assignedPmId: w.pm2.userId })),
  route('get', '/jobs/:jobId/assignments', management, (w) => `/jobs/${w.jobs.draft}/assignments`),
  route('post', '/jobs/:jobId/assignments', management, (w) => `/jobs/${w.emptyJobId}/assignments`, (w) => ({ workerId: w.worker2.userId }), 201),
  route('post', '/jobs/:jobId/assignments/:assignmentId/remove', management, (w) => `/jobs/${w.jobs.draft}/assignments/${w.assignments.draft}/remove`),
  route('post', '/jobs/:jobId/assignments/:assignmentId/rate', ceoOnly, (w) => `/jobs/${w.jobs.draft}/assignments/${w.assignments.draft}/rate`, () => ({ rate: '5529.07' })),
  route('get', '/schedule', management, () => `/schedule?from=${day(0)}&to=${day(30)}`),
  route('post', '/sites/:siteId/archive', ceoOnly, (w) => `/sites/${w.emptySiteId}/archive`),
  route('get', '/rate-requests', management, () => '/rate-requests'),
  route('get', '/rate-requests/:requestId', management, (w) => `/rate-requests/${w.rateRequestId}`),
  route('post', '/rate-requests', pmOnly, () => '/rate-requests', (w) => newRateRequest(w), 201),
  route('post', '/rate-requests/:requestId/approve', ceoOnly, (w) => `/rate-requests/${w.rateRequestId}/approve`, (w) => ({ normalRateId: w.rateId })),
  route('post', '/rate-requests/:requestId/decline', ceoOnly, (w) => `/rate-requests/${w.rateRequestId}/decline`, () => ({})),
  route('post', '/rate-requests/:requestId/withdraw', pmOnly, (w) => `/rate-requests/${w.rateRequestId}/withdraw`),
  route('get', '/cancellation-requests', management, () => '/cancellation-requests'),
  route('get', '/cancellation-requests/:requestId', management, (w) => `/cancellation-requests/${w.cancellationRequestId}`),
  route('post', '/cancellation-requests', pmOnly, () => '/cancellation-requests', (w) => newCancellation(w.spareActiveId), 201),
  route('post', '/cancellation-requests/:requestId/approve', ceoOnly, (w) => `/cancellation-requests/${w.cancellationRequestId}/approve`, () => ({})),
  route('post', '/cancellation-requests/:requestId/decline', ceoOnly, (w) => `/cancellation-requests/${w.cancellationRequestId}/decline`, () => ({})),
  route('post', '/cancellation-requests/:requestId/withdraw', pmOnly, (w) => `/cancellation-requests/${w.cancellationRequestId}/withdraw`),
  route('get', '/workers/me/jobs', ['worker'], () => `/workers/me/jobs?from=${day(0)}&to=${day(30)}`),
  route('get', '/workers/me/jobs/:jobId', ['worker'], (w) => `/workers/me/jobs/${w.jobs.scheduled}`),
  route('get', '/workers/me/grace-jobs', ['worker'], () => '/workers/me/grace-jobs'),
];

export const nameOf32 = (r: Route32): string => `${r.method.toUpperCase()} ${r.path}`;
// ---------------------------------------------------------------------------
// One harness, app and world for a test file
// ---------------------------------------------------------------------------

/**
 * Registers the harness for the file and builds the app and the world on first use: while something is missing each row
 * fails with its name, and none is skipped, as a throwing `beforeAll` would have it.
 */
export function bench(make: (h: Harness) => Promise<Gate32> = (h) => gate32(h)) {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
  });
  afterAll(async () => {
    await h?.close();
  });
  const gate = once(() => make(h));
  const made = once(async () => world32(h, await gate()));
  return {
    harness: () => h,
    gate,
    world: made,
    /** The same app and a company of its own, for a row that changes what `open` shares. */
    async fresh(): Promise<{ h: Harness; g: Gate32; w: World32 }> {
      const g = await gate();
      return { h, g, w: await world32(h, g) };
    },
    /** All three, for a row. */
    async open(): Promise<{ h: Harness; g: Gate32; w: World32 }> {
      return { h, g: await gate(), w: await made() };
    },
  };
}
