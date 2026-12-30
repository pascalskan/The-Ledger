/**
 * What the rows of part 4.2 share (spec docs/backend/phases/PHASE-4-review-centre.md 4.5, 4.13, 4.15, 6): the real four
 * modules with a file store of the test's own, people with tokens, request bodies, and rows seeded in bulk by the owner.
 *
 * Names the specification leaves open, assumed here: the factory option `usageCatalogue`; its `resolveStock` and
 * `resolveAssets` answer arrays. No row passes a limits option: the defaults of 4.15 are reached by seeding.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { gateClock } from '../phase2/clock.ts';
import { client as identityClient, type Gate } from '../phase2/http.ts';
import { identityApp } from '../phase2/identity-app.ts';
import { call } from '../phase3/api.ts';
import { loadOperational, seedWorkerProfile, seedWorkerRate } from '../phase3/part-1.ts';
import { seedAssignment, seedJob, type JobStatus, walkJob } from '../phase3/part-2.ts';
import { seedShift, shifted, msIso } from '../phase3/shifts.ts';
import { seedUser, signInAs, type SeededUser } from '../users.ts';
import { at, type Scene } from './app.ts';
import { noCatalogue } from './catalogue.ts';
import { loadReview, testFileStorage, type FileStorage } from './seams.ts';
import { committed, reviewState } from './seeds.ts';

export interface IntakeOptions {
  readonly usageCatalogue?: unknown;
  readonly env?: Record<string, string | undefined>;
  /** More options of the Review Centre's factory, and test-owned modules beside the four (part 4.3). */
  readonly review?: Record<string, unknown>;
  readonly extraModules?: readonly ModuleRegistration[];
  /** The production flag of Phase 4a part 4a.2: Identity then refuses to start without an equipment provider. */
  readonly requireArchivedEquipment?: boolean;
  /** Another app of the same file: the same folder and store. */
  readonly store?: { root: string; storage: FileStorage };
}

export interface IntakeGate {
  readonly gate: Gate;
  readonly root: string;
  readonly storage: FileStorage;
  close(): void;
}

/** The real four modules, as the app and a worker of these rows hold them. */
export async function realModules(
  review: Record<string, unknown> = {}, clock: () => Date = () => new Date(), requireArchivedEquipment = false,
): Promise<ModuleRegistration[]> {
  const operational = await loadOperational();
  // From job A6 Operational requires the port, and Identity refuses to bind it unrequired.
  const provideCeoReentry = (operational.operationalModule.requiresPorts ?? []).some((token) => token.name === 'identity.ceoReentry');
  return [
    createIdentityModule({ requireArchivedWork: true, requireArchivedEquipment, provideCeoReentry, clock }),
    tenantModule,
    operational.operationalModule,
    (await loadReview()).createReviewCentreModule({ usageCatalogue: noCatalogue, requireApprovalEffects: false, ...review }),
  ];
}

export async function intakeGate(h: Harness, options: IntakeOptions = {}): Promise<IntakeGate> {
  const review = { ...options.review, ...(options.usageCatalogue === undefined ? {} : { usageCatalogue: options.usageCatalogue }) };
  const root = options.store?.root ?? mkdtempSync(join(tmpdir(), 'ledger-gate-intake-'));
  const storage = options.store?.storage ?? testFileStorage(root);
  const clock = gateClock();
  const modules = await realModules(review, clock.now, options.requireArchivedEquipment === true);
  const app = await identityApp(h, {
    clock,
    fileStorage: storage,
    ...(options.env === undefined ? {} : { env: options.env }),
    modules: () => [...modules, ...(options.extraModules ?? [])],
  });
  return { gate: identityClient(app), root, storage, close: () => rmSync(root, { recursive: true, force: true }) };
}

/** Every stored object under the folder, as `<company>/<place>/<name>`. */
export const storedObjects = (root: string): string[] =>
  (readdirSync(root, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/'))
    .sort();

export const tokenFor = async (h: Harness, user: SeededUser): Promise<string> => (await signInAs(h, user)).accessToken;

export interface Hand {
  readonly user: SeededUser;
  readonly token: string;
  readonly onJ1: string;
  readonly onJ2: string;
}

/** A worker of the scene's company, assigned to both jobs long ago: an account with nothing counted yet. */
export async function newHand(h: Harness, s: Scene): Promise<Hand> {
  const user = await seedUser(h, { companyId: s.companyId, role: 'worker' });
  await seedWorkerProfile(h, s.companyId, user.userId, s.ceo.userId);
  // A profile never exists without its first rate (Phase 3 §3.5).
  await seedWorkerRate(h, s.companyId, user.userId, s.ceo.userId);
  const assignedAt = at(s, -30 * 86400);
  const onJ1 = await seedAssignment(h, s.companyId, s.j1, user.userId, s.ceo.userId, { assignedAt });
  const onJ2 = await seedAssignment(h, s.companyId, s.j2, user.userId, s.ceo.userId, { assignedAt });
  return { user, token: await tokenFor(h, user), onJ1, onJ2 };
}

/** A job of PM1 in this state, with these people assigned before it got there. */
export async function jobIn(
  h: Harness,
  s: Scene,
  status: JobStatus,
  userIds: readonly string[],
  /** Run while the job is `active`, before it goes further: where a shift of a finished job is made. */
  whileActive?: (made: { jobId: string; assignments: string[] }) => Promise<unknown>,
): Promise<{ jobId: string; assignments: string[] }> {
  const jobId = await seedJob(h, s.companyId, { clientId: s.clientId, siteId: s.siteId, createdBy: s.ceo.userId, assignedPmId: s.pm1.userId, status: 'draft' });
  const assignments: string[] = [];
  for (const userId of userIds) assignments.push(await seedAssignment(h, s.companyId, jobId, userId, s.ceo.userId, { assignedAt: at(s, -30 * 86400) }));
  if (whileActive !== undefined) {
    await walkJob(h, s.companyId, jobId, 'active', s.ceo.userId);
    await whileActive({ jobId, assignments });
  }
  await walkJob(h, s.companyId, jobId, status, s.ceo.userId);
  return { jobId, assignments };
}

/** An ended (or open) shift of one hour, yesterday, by this assignment. */
export async function shiftOn(h: Harness, s: Scene, jobId: string, workerId: string, assignmentId: string, more: { open?: true; by?: string; pmClosed?: string } = {}) {
  const startedAt = await msIso(h, -86400);
  return seedShift(h, {
    companyId: s.companyId, jobId, workerId, assignmentId, startedAt, endedAt: more.open ? null : shifted(startedAt, 3600),
    recordedBy: more.by, ...(more.pmClosed === undefined ? {} : { pmClosedBy: more.pmClosed, pmCloseReason: 'Gate close' }),
  });
}

/** Removed `daysAgo` days ago with a grace period of `grace` days (job A4's `items_until`). Answers `removed_at`. */
export async function removeWithGrace(h: Harness, s: Scene, assignmentId: string, daysAgo: number, grace: number): Promise<Date> {
  const found = await h.ownerQuery<{ removed_at: Date }>(
    `UPDATE operational.job_assignments SET removed_at = t.at, items_until = t.at + make_interval(hours => $4 * 24), removed_by = $3, updated_at = now()
       FROM (SELECT date_trunc('milliseconds', clock_timestamp()) - make_interval(hours => $5 * 24) AS at) AS t
      WHERE company_id = $1 AND assignment_id = $2 RETURNING removed_at`,
    [s.companyId, assignmentId, s.ceo.userId, grace, daysAgo],
  );
  return found.rows[0]!.removed_at;
}

// ---------------------------------------------------------------------------
// Requests (6.1)
// ---------------------------------------------------------------------------

export const post = (g: Gate, token: string, path: string, body?: unknown) => call(g, 'post', `/review-centre${path}`, token, body ?? {});
export const get = (g: Gate, token: string, path: string) => call(g, 'get', `/review-centre${path}`, token);

export type Body = Record<string, unknown>;
export const expense = (jobId: string, more: Body = {}): Body => ({
  submissionId: randomUUID(), jobId, amount: '12.50', category: 'travel', dateIncurred: '2026-01-05', description: 'Gate expense',
  billableToClient: false, offlineQueued: false, ...more,
});
export const issue = (jobId: string, more: Body = {}): Body => ({
  issueId: randomUUID(), jobId, issueType: 'access', severity: 'operational', title: 'Gate issue', description: 'Gate issue description',
  costRequest: false, photos: [], offlineQueued: false, ...more,
});
export const report = (shiftId: string, more: Body = {}): Body => ({
  submissionId: randomUUID(), shiftId, workSummary: 'Gate work summary', stockLines: [], equipmentLines: [], observations: [], photos: [],
  offlineQueued: false, ...more,
});
export const file = (byteSize = 1000, contentType = 'image/jpeg', fileId: string = randomUUID()) => ({ fileId, contentType, byteSize });

export const REFUSALS_4 = {
  VALIDATION_ERROR: 400, FORBIDDEN: 403, NOT_FOUND: 404, SHIFT_NOT_FOUND: 404, ISSUE_NOT_FOUND: 404, SUBMISSION_KEY_REUSED: 409, FILE_ID_IN_USE: 409,
  REPORT_EXISTS: 409, TIMESHEET_EXISTS: 409, JOB_NOT_OPEN: 422, JOB_NOT_ACTIVE: 422, SHIFT_NOT_ENDED: 422, USAGE_NOT_AVAILABLE: 422,
  GRACE_PERIOD_ENDED: 422, INVALID_TRANSITION: 422, REASON_REQUIRED: 422, ISSUE_UNACKNOWLEDGED: 422, UPLOAD_CLOSED: 422, UPLOAD_MISSING: 422,
  UPLOAD_MISMATCH: 422, SUBMISSION_LIMIT_REACHED: 429,
  // Part 4.3 (6.4).
  OWN_SUBMISSION: 403, CEO_REQUIRED: 403, ALREADY_DECIDED: 409, REVIEW_STARTED: 409, OPEN_REQUIRED: 409, CONTENT_CHANGED: 409,
  OVERLAP_NOT_CONFIRMED: 409, CORRECTION_EXISTS: 409, CORRECT_THE_RECORD: 409, CORRECTION_REQUIRED: 422, CORRECTION_NOT_ALLOWED: 422,
  HOURS_ABOVE_LIMIT: 422, RECEIPT_REASON_REQUIRED: 422, BILLABLE_OUT_OF_RANGE: 422, LOCATION_NOT_AVAILABLE: 422, APPROVAL_UNAVAILABLE: 503,
} as const;

/** The exact status and code, and no data. Answers `details`. */
export function refusal(res: Response, code: keyof typeof REFUSALS_4, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, REFUSALS_4[code], code]);
  expect(res.body.data).toBeUndefined();
  return res.body.error.details;
}
export function sent(res: Response, status = 201, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, status, undefined]);
  return res.body.data;
}

/** "S": no row of `review`, no audit entry and no event of the company is added or changed. */
export async function still(h: Harness, companyId: string, work: () => Promise<unknown>): Promise<void> {
  const read = async () => ({
    rows: await reviewState(h, companyId),
    counts: (
      await h.ownerQuery<Record<string, number>>(
        `SELECT (SELECT count(*) FROM audit.audit_entries WHERE company_id = $1)::int AS audit,
                (SELECT count(*) FROM intelligence.event_outbox WHERE company_id = $1)::int AS events`,
        [companyId],
      )
    ).rows[0],
  });
  const before = await read();
  await work();
  expect(await read()).toEqual(before);
}

// ---------------------------------------------------------------------------
// Rows in bulk, by the owner
// ---------------------------------------------------------------------------

export interface Bulk {
  readonly jobId: string;
  readonly by: string;
  readonly n: number;
  /** Seconds old. */
  readonly age?: number;
}
const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
const AGO = 'clock_timestamp() - make_interval(secs => $5)';

export async function bulkIssues(h: Harness, s: Scene, b: Bulk, more: { severity?: string } = {}): Promise<string[]> {
  const made = ids(b.n);
  await h.ownerQuery(
    `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description, created_at)
     SELECT $1, x, $3, $6, $4, 'access', $7, 'Gate issue', 'Gate issue description', ${AGO} FROM unnest($2::uuid[]) AS x`,
    [s.companyId, made, b.jobId, b.by, b.age ?? 60, s.siteId, more.severity ?? 'operational'],
  );
  return made;
}

/** Headers and their rows in one transaction, which 3.11b asks for at commit. */
export async function bulkExpenses(h: Harness, s: Scene, b: Bulk): Promise<string[]> {
  const made = ids(b.n);
  await committed(h, async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo, submitted_at)
       SELECT $1, x, 'expense', $3, $4, false, ${AGO} FROM unnest($2::uuid[]) AS x`,
      [s.companyId, made, b.jobId, b.by, b.age ?? 60],
    );
    await client.query(
      `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
       SELECT $1, x, 12.50, 'travel', '2026-01-05', 'Gate expense' FROM unnest($2::uuid[]) AS x`,
      [s.companyId, made],
    );
  });
  return made;
}

/** One issue of `by` on the job with `n` declared photos of `byteSize` each, and one more of `last` bytes if given. */
export async function bulkFiles(h: Harness, s: Scene, b: Bulk & { byteSize: number; last?: number }): Promise<void> {
  const issueId = randomUUID();
  const sizes = [...Array.from({ length: b.n }, () => b.byteSize), ...(b.last === undefined ? [] : [b.last])];
  if (sizes.length === 0) return;
  await committed(h, async (client) => {
    await client.query(
      `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description, created_at)
       VALUES ($1, $2, $3, $4, $5, 'access', 'operational', 'Gate issue', 'Gate issue description', clock_timestamp() - make_interval(secs => $6))`,
      [s.companyId, issueId, b.jobId, s.siteId, b.by, b.age ?? 60],
    );
    await client.query(
      `INSERT INTO review.files (company_id, file_id, issue_id, purpose, position, content_type, byte_size, uploaded_by, created_at)
       SELECT $1, gen_random_uuid(), $2, 'issue_photo', f.ord, 'image/jpeg', f.size, $3, ${'clock_timestamp() - make_interval(secs => $5)'}
         FROM unnest($4::int[]) WITH ORDINALITY AS f(size, ord)`,
      [s.companyId, issueId, b.by, sizes, b.age ?? 60],
    );
  });
}
