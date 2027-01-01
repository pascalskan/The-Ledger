/**
 * The whole fixture of the client portal's gate, with what arrives through the product: portal accounts for X, Y and
 * the other company by routes and links, job summaries and crew names by the staff routes, shares of both kinds by the
 * staff route, requests in every status. Reports are written and decided by the owner, as the module's own tests do.
 * Every new id and text is added to what another client may not see.
 *
 * The app holds every module the portal reads from, a file store of its own with a clock that can be moved, and a
 * request limit that never fills (G6a-29 is its own file's).
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect } from 'vitest';
import { createPortalModule } from '../../../modules/portal/index.ts';
import { incomingFileKey, storedFileKey } from '../../../platform/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { marker } from '../ids.ts';
import { forbidInLogs } from '../log-capture.ts';
import { drainOutbox } from '../outbox-helpers.ts';
import { gateClock } from '../phase2/clock.ts';
import { recordingEmail } from '../phase2/email.ts';
import { passwordEngine } from '../phase2/password-engine.ts';
import { DELIVERABLES, MILESTONES, seedItem } from '../phase3/items.ts';
import { seedWorkerProfile, seedWorkerRate } from '../phase3/part-1.ts';
import { seedAssignment } from '../phase3/part-2.ts';
import { msIso, seedShift, shifted } from '../phase3/shifts.ts';
import { realModules } from '../phase4/intake.ts';
import { testFileStorage, type FileStorage } from '../phase4/seams.ts';
import { committed, insertRow } from '../phase4/seeds.ts';
import { apiEnv } from '../test-env.ts';
import { seedUser, type SeededUser } from '../users.ts';
import {
  activate,
  ceoToken,
  portalProbe,
  signInPortal,
  staff,
  type Account,
  type PortalGate,
  type PortalSession,
  type SmallClient,
} from './app.ts';
import { jpeg, PLANTED, png } from './pictures.ts';
import { seedPortalFixture, type Fixture, type FixtureClient } from './fixture.ts';
import { seedRequest, type StoredStatus } from './requests.ts';

export interface WorldGate extends PortalGate {
  readonly root: string;
  readonly storage: FileStorage;
  /** Moves the clock of the signed file links, in seconds. */
  passLinkTime(seconds: number): void;
  close(): void;
}

export const worldModules = async (now: () => Date): Promise<ModuleRegistration[]> => [
  ...(await realModules({}, now)),
  createPortalModule(),
];

export async function worldGate(h: Harness, options: { modules?: (m: ModuleRegistration[]) => ModuleRegistration[] } = {}): Promise<WorldGate> {
  const root = mkdtempSync(join(tmpdir(), 'ledger-gate-portal-'));
  let linkTime = 0;
  const storage = testFileStorage(root, () => Date.now() + linkTime);
  const clock = gateClock();
  const email = recordingEmail();
  const engine = passwordEngine();
  // A minute passes between one request and the next.
  let minute = Date.now();
  const built = await h.buildApp({
    env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }),
    modules: (options.modules ?? ((m) => m))([...(await worldModules(clock.now)), portalProbe]),
    emailTransport: email.transport,
    passwordEngine: engine,
    fileStorage: storage,
    portalRequestClock: () => (minute += 61_000),
  });
  const worker = await h.createTestWorker({ modules: await worldModules(clock.now), emailTransport: email.transport });
  return {
    app: built.app,
    email,
    engine,
    clock,
    h,
    worker,
    root,
    storage,
    passLinkTime: (seconds) => {
      linkTime += seconds * 1000;
    },
    close: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** A marked text that no other client may see and no log, audit value or event may hold. */
export function text(label: string): string {
  const value = marker(label);
  forbidInLogs(value);
  return value;
}

/** An object in the store, put there the way an upload is. */
export async function stored(gate: WorldGate, companyId: string, content: Buffer, type: 'image/jpeg' | 'image/png' | 'application/pdf'): Promise<string> {
  const storage = gate.storage as unknown as {
    signUpload(key: unknown, type: string, size: number): Promise<{ url: string }>;
    copy(from: unknown, to: unknown): Promise<boolean>;
  };
  const incoming = incomingFileKey(companyId, randomUUID());
  const signed = await storage.signUpload(incoming, type, content.length);
  expect((await request(gate.app).put(signed.url).set({ 'Content-Type': type }).send(content)).status).toBe(204);
  const key = storedFileKey(companyId, randomUUID());
  expect(await storage.copy(incoming, key)).toBe(true);
  return key;
}

export interface Photo {
  readonly fileId: string;
  readonly key: string;
  readonly bytes: Buffer;
}

export type ReportStatus = 'pending_review' | 'approved' | 'rejected' | 'withdrawn';

export interface ReportSeed {
  readonly companyId: string;
  readonly jobId: string;
  readonly managerId: string;
  /** A worker assigned to the job, and that assignment. */
  readonly workerId: string;
  readonly assignmentId: string;
  readonly status?: ReportStatus;
  readonly photos?: readonly Buffer[];
}

export interface Report {
  readonly submissionId: string;
  readonly summary: string;
  readonly observations: readonly [string, string];
  readonly photos: readonly Photo[];
}

let shiftsBack = 2;

/** A report of an hour's shift with two observations and its photos, decided by the owner as `status` says. */
export async function seedReport(gate: WorldGate, v: ReportSeed): Promise<Report> {
  const h = gate.h;
  const submissionId = randomUUID();
  const summary = text('summary');
  const observations = [text('obs1'), text('obs2')] as const;
  const startedAt = await msIso(h, -(shiftsBack += 2) * 3600);
  const shiftId = await seedShift(h, { companyId: v.companyId, jobId: v.jobId, workerId: v.workerId, assignmentId: v.assignmentId, startedAt, endedAt: shifted(startedAt, 3600) });
  const photos: Photo[] = [];
  for (const bytes of v.photos ?? []) {
    photos.push({ fileId: randomUUID(), bytes, key: await stored(gate, v.companyId, bytes, bytes[0] === 0x89 ? 'image/png' : 'image/jpeg') });
  }
  const status = v.status ?? 'approved';
  await committed(h, async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo)
       VALUES ($1, $2, 'report', $3, $4, $5, false)`,
      [v.companyId, submissionId, v.jobId, v.workerId, shiftId],
    );
    await insertRow(client, 'report_submissions', { company_id: v.companyId, submission_id: submissionId, work_summary: summary });
    for (const [i, description] of observations.entries()) {
      await insertRow(client, 'report_qa_observations', {
        company_id: v.companyId, submission_id: submissionId, observation_no: i + 1, observation_type: i === 0 ? 'defect' : 'safety', description,
      });
    }
    for (const [i, photo] of photos.entries()) {
      await client.query(
        `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'report_photo', $4, $5, $6, $7)`,
        [v.companyId, photo.fileId, submissionId, i + 1, photo.bytes[0] === 0x89 ? 'image/png' : 'image/jpeg', photo.bytes.length, v.workerId],
      );
      await client.query('UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1', [photo.fileId, photo.key]);
    }
    if (status === 'withdrawn') {
      await client.query(`UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1`, [submissionId]);
    } else if (status !== 'pending_review') {
      await client.query('UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1', [submissionId, v.managerId]);
      await client.query('UPDATE review.submissions SET status = $2, decided_at = now(), decided_by = $3 WHERE submission_id = $1', [submissionId, status, v.managerId]);
      if (status === 'rejected') await insertRow(client, 'rejections', { company_id: v.companyId, submission_id: submissionId, reason: text('rejection') });
    }
  });
  return { submissionId, summary, observations, photos };
}

/** A further worker, on a job. */
export async function hand(h: Harness, companyId: string, jobId: string, by: string, more: { displayName?: string } = {}): Promise<{ user: SeededUser; assignmentId: string }> {
  const user = await seedUser(h, { companyId, role: 'worker', ...more });
  // Only somebody with a worker profile, and so a rate, can be assigned.
  await seedWorkerProfile(h, companyId, user.userId, by);
  await seedWorkerRate(h, companyId, user.userId, by);
  return { user, assignmentId: await seedAssignment(h, companyId, jobId, user.userId, by) };
}

export const shareSummary = (report: Report, title: string, more: Record<string, unknown> = {}) => ({
  kind: 'report_summary', submissionId: report.submissionId, correctionNo: 0, observationLines: [1], title, category: 'work_report', ...more,
});
export const sharePhoto = (photo: { fileId: string }, title: string, more: Record<string, unknown> = {}) => ({
  kind: 'report_photo', fileId: photo.fileId, title, category: 'site_photo', ...more,
});

export async function share(gate: WorldGate, token: string, body: unknown): Promise<string> {
  const res = await staff(gate, 'post', '/client-portal/shares', token, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.shareId as string;
}

export interface ClientWorld {
  readonly key: 'x' | 'y' | 'other';
  readonly c: FixtureClient;
  readonly ceo: SeededUser;
  readonly pm: SeededUser;
  readonly account: Account;
  readonly session: PortalSession;
  /** The job's workers: the first has a client-facing name, the second has none. */
  readonly workers: ReadonlyArray<{ readonly userId: string; readonly assignmentId: string }>;
  readonly crewName: { readonly firstName: string; readonly roleLabel: string };
  /** By job id. */
  readonly summaries: Readonly<Record<string, string>>;
  readonly report: Report;
  readonly shares: { readonly summary: string; readonly photo: string; readonly revoked: string };
  readonly titles: { readonly summary: string; readonly photo: string; readonly revoked: string };
  readonly photoBytes: Buffer;
  /** Text shown to this client that the staff wrote for it. */
  readonly shown: string[];
  /** By status. */
  readonly requests: Readonly<Record<'open' | 'acknowledged' | 'resolved' | 'declined', string>>;
}

export interface World {
  readonly gate: WorldGate;
  readonly f: Fixture;
  readonly x: ClientWorld;
  readonly y: ClientWorld;
  readonly other: ClientWorld;
  readonly tokens: { readonly ceo: string };
  /** Every string no answer to this client's portal user may hold. */
  mayNotSee(key: 'x' | 'y' | 'other'): string[];
}

async function clientWorld(gate: WorldGate, f: Fixture, key: 'x' | 'y' | 'other'): Promise<ClientWorld & { readonly hidden: string[] }> {
  const h = gate.h;
  const c: FixtureClient = f[key];
  const users = key === 'other' ? f.otherUsers : f.users;
  const small: SmallClient = { companyId: c.companyId, clientId: c.clientId, siteId: c.sites[0].siteId, ceo: users.ceo };
  const account = await activate(gate, small, key === 'x' ? { email: f.sharedAddress } : {});
  const ceo = await ceoToken(h, users.ceo);
  const active = c.jobs.active;

  // The crew of the active job: the fixture's worker (X and Y) or one of this company's, and one with no name.
  const found = await h.ownerQuery<{ assignment_id: string; worker_id: string }>(
    'SELECT assignment_id, worker_id FROM operational.job_assignments WHERE job_id = $1 AND removed_at IS NULL', [active.jobId]);
  const first = { userId: found.rows[0]!.worker_id, assignmentId: found.rows[0]!.assignment_id };
  const second = await hand(h, c.companyId, active.jobId, users.ceo.userId, { displayName: text(`${key}-second`) });
  const workers = [first, { userId: second.user.userId, assignmentId: second.assignmentId }];
  const crewName = { firstName: text(`${key}-first`), roleLabel: text(`${key}-role`) };
  if (key !== 'y') {
    // X and Y share a company and the fixture's worker: the name is written once, for both.
    const res = await staff(gate, 'put', `/client-portal/crew-names/${first.userId}`, ceo, crewName);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }

  const summaries: Record<string, string> = {};
  for (const job of [active, c.jobs.scheduled]) {
    summaries[job.jobId] = text(`${key}-jobsummary`);
    const res = await staff(gate, 'put', `/client-portal/job-summaries/${job.jobId}`, ceo, { summary: summaries[job.jobId] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  // What makes the dated fields of a job and its items not null.
  await h.ownerQuery('UPDATE operational.jobs SET scheduled_end_date = scheduled_date + 1, updated_at = now() WHERE job_id = $1', [active.jobId]);

  // A finished milestone and an issued deliverable, so that their dates are filled.
  const done: string[] = [];
  for (const [list, status, dates] of [
    [MILESTONES, 'completed', 'target_date = current_date - 3, completed_date = current_date - 2'],
    [DELIVERABLES, 'approved', 'issued_date = current_date - 2'],
  ] as const) {
    const title = text(`${key}-done`);
    const itemId = await seedItem(h, list, c.companyId, active.jobId, users.ceo.userId, { title });
    await h.ownerQuery(`UPDATE operational.${list.table} SET status = '${status}', ${dates}, updated_at = now() WHERE ${list.column} = $1`, [itemId]);
    done.push(title);
  }

  const scheduled = c.jobs.scheduled;
  const one = await hand(h, c.companyId, scheduled.jobId, users.ceo.userId);
  const photoBytes = jpeg();
  const reportSeed = { companyId: c.companyId, jobId: scheduled.jobId, managerId: users.pm1.userId, workerId: one.user.userId, assignmentId: one.assignmentId };
  const report = await seedReport(gate, { ...reportSeed, photos: [photoBytes, png()] });
  const titles = { summary: text(`${key}-share-s`), photo: text(`${key}-share-p`), revoked: text(`${key}-share-r`) };
  const shares = {
    summary: await share(gate, ceo, shareSummary(report, titles.summary)),
    photo: await share(gate, ceo, sharePhoto(report.photos[0]!, titles.photo)),
    revoked: await share(gate, ceo, shareSummary(report, titles.revoked, { observationLines: [] })),
  };
  expect((await staff(gate, 'post', `/client-portal/shares/${shares.revoked}/revoke`, ceo)).status).toBe(200);
  const pending = await seedReport(gate, { ...reportSeed, status: 'pending_review' });
  const rejected = await seedReport(gate, { ...reportSeed, status: 'rejected' });

  const request = { companyId: c.companyId, clientId: c.clientId, accountId: account.accountId, by: users.ceo.userId };
  const made = {} as Record<'open' | 'acknowledged' | 'resolved' | 'declined', Awaited<ReturnType<typeof seedRequest>>>;
  const where: Record<string, { siteId: string | null; jobId: string | null }> = {
    open: { siteId: scheduled.siteId, jobId: scheduled.jobId },
    acknowledged: { siteId: c.sites[0].siteId, jobId: null },
    resolved: { siteId: null, jobId: null },
    declined: { siteId: null, jobId: null },
  };
  for (const status of ['declined', 'resolved', 'acknowledged', 'open'] as const) {
    made[status] = await seedRequest(h, { ...request, status: status as StoredStatus, ...where[status]! });
  }

  const session = await signInPortal(gate, account);
  const keys = (await h.ownerQuery<{ storage_key: string }>('SELECT storage_key FROM portal.document_shares WHERE client_id = $1 AND storage_key IS NOT NULL', [c.clientId])).rows.map((r) => r.storage_key);
  return {
    key, c, ceo: users.ceo, pm: users.pm1, account, session, workers, crewName, summaries, report, shares, titles, photoBytes,
    requests: { open: made.open.requestId, acknowledged: made.acknowledged.requestId, resolved: made.resolved.requestId, declined: made.declined.requestId },
    shown: [
      ...Object.values(summaries), crewName.firstName, crewName.roleLabel, titles.summary, titles.photo, report.summary, report.observations[0],
      ...Object.values(made).flatMap((r) => [r.requestId, r.subject, r.details]), made.resolved.note, made.declined.reason,
      account.accountId, account.contactName, shares.summary, shares.photo, ...done,
    ],
    hidden: [
      // Never, to anybody's client.
      report.observations[1], report.submissionId, ...report.photos.flatMap((p) => [p.fileId, p.key]), shares.revoked, titles.revoked,
      pending.summary, pending.submissionId, ...pending.observations, rejected.summary, rejected.submissionId, ...rejected.observations,
      made.open.note, made.open.reason, ...keys, PLANTED, ...workers.map((w) => w.userId), users.ceo.userId, users.pm1.userId,
    ],
  };
}

export async function seedWorld(h: Harness, gate: WorldGate): Promise<World> {
  await drainOutbox(h);
  const f = await seedPortalFixture(h);
  const x = await clientWorld(gate, f, 'x');
  const y = await clientWorld(gate, f, 'y');
  const other = await clientWorld(gate, f, 'other');
  const all = { x, y, other };
  // Y's worker is X's: the name written for it is X's too.
  const sharedCrew = [x.crewName.firstName, x.crewName.roleLabel];
  return {
    gate,
    f,
    x,
    y: { ...y, crewName: x.crewName, shown: [...y.shown.filter((s) => s !== y.crewName.firstName && s !== y.crewName.roleLabel), ...sharedCrew] },
    other,
    tokens: { ceo: await ceoToken(h, f.users.ceo) },
    mayNotSee: (key) => {
      const own = new Set(key === 'y' ? [...all.y.shown, ...sharedCrew] : all[key].shown);
      const found = Object.entries(all).flatMap(([name, w]) => {
        if (name === key) return [...w.c.never, ...w.hidden];
        const company = w.c.companyId === all[key].c.companyId ? [] : [w.c.companyId, ...Object.values(w.c.company)];
        return [...w.c.never, ...w.hidden, ...w.c.shown, ...w.c.ids, ...w.shown, ...company];
      });
      // The fixture's address of X is a member of staff's too, and is X's own to see.
      return [...new Set(found)].filter((s) => !own.has(s));
    },
  };
}

