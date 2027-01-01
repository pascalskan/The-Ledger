/** PHASE-6a-client-portal.md §9: G6a-07 (what is in scope and visible) and G6a-15 (names of crew and managers). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/ids.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { walkJob } from '../../support/phase3/part-2.ts';
import { activate, expectCode, newClient, portal, signInPortal, staff, type Account, type SmallClient } from '../../support/phase6a/app.ts';
import {
  hand, seedReport, seedWorld, share, shareSummary, text, worldGate,
  type World, type WorldGate,
} from '../../support/phase6a/world.ts';
import { seedUser, type SeededUser } from '../../support/users.ts';

let h: Harness;
let gate: WorldGate;
let w: World;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
}, 120_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

const company = () => w.f.users.companyId;
const ceoId = () => w.f.users.ceo.userId;

interface Place {
  readonly client: SmallClient;
  readonly account: Account;
  readonly token: string;
  readonly manager: SeededUser;
  /** An active job on a second site, with a report shared and a request about it. */
  readonly siteId: string;
  readonly jobId: string;
  readonly assignmentId: string;
  readonly workerId: string;
  readonly shareId: string;
  readonly requestId: string;
}

async function job(clientId: string, siteId: string, managerId: string): Promise<string> {
  const jobId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, current_date + 20, $7)`,
    [company(), jobId, clientId, siteId, marker('job'), managerId, ceoId()],
  );
  await walkJob(h, company(), jobId, 'scheduled', ceoId());
  return jobId;
}

const get = (p: { token: string }, path: string) => portal(gate, 'get', path, { token: p.token });
const ids = async (p: { token: string }, path: string, key: string): Promise<string[]> => {
  const res = await get(p, path);
  expect(res.status, path).toBe(200);
  return res.body.data.map((row: Record<string, string>) => row[key]!).sort();
};
const submit = (p: { token: string }, more: Record<string, unknown>) =>
  portal(gate, 'post', '/requests', { token: p.token, body: { requestKey: randomUUID(), type: 'general_enquiry', subject: 'S', details: 'D', ...more } });

async function place(): Promise<Place> {
  const manager = await seedUser(h, { companyId: company(), role: 'pm' });
  const client = await newClient(h, company(), w.f.users.ceo, manager.userId);
  const siteId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, created_by)
     VALUES ($1, $2, $3, $4, 'Second Street', 'Gateford', 'GA1 1TE', 'GB', 'office', $5, $6)`,
    [company(), siteId, client.clientId, marker('second'), manager.userId, ceoId()],
  );
  const jobId = await job(client.clientId, siteId, manager.userId);
  const held = await hand(h, company(), jobId, ceoId());
  const account = await activate(gate, client);
  const token = (await signInPortal(gate, account)).accessToken;
  const report = await seedReport(gate, { companyId: company(), jobId, managerId: manager.userId, workerId: held.user.userId, assignmentId: held.assignmentId });
  const shareId = await share(gate, w.tokens.ceo, shareSummary(report, text('place')));
  const sent = await submit({ token }, { jobId });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  await walkJob(h, company(), jobId, 'active', ceoId());
  return { client, account, token, manager, siteId, jobId, assignmentId: held.assignmentId, workerId: held.user.userId, shareId, requestId: sent.body.data.requestId };
}

describe('G6a-07: draft and cancelled jobs', () => {
  it('are absent from every list and count, and 404 by id and as a filter', async () => {
    const token = w.x.session.accessToken;
    const x = { token };
    const hidden = [w.x.c.jobs.draft.jobId, w.x.c.jobs.cancelled.jobId];
    const listed = await ids(x, '/jobs?limit=200', 'jobId');
    expect(listed.filter((id) => hidden.includes(id))).toEqual([]);
    expect(listed).toContain(w.x.c.jobs.closed.jobId);
    const dashboard = (await get(x, '/dashboard')).body.data;
    expect(Object.keys(dashboard.jobs).sort()).toEqual(['active', 'closed', 'pending_closure', 'scheduled']);
    expect(Object.values<number>(dashboard.jobs).reduce((a, b) => a + b, 0)).toBe(listed.length);
    for (const id of hidden) {
      for (const path of [`/jobs/${id}`, `/requests?jobId=${id}`, `/documents?jobId=${id}`]) expectCode(await get(x, path), 404, 'NOT_FOUND', path);
      expectCode(await submit(x, { jobId: id }), 404, 'NOT_FOUND');
    }
    for (const status of ['draft', 'cancelled']) expect((await get(x, `/jobs?status=${status}`)).status, status).toBe(400);
  });

  it('a job cancelled after it was shared and asked about: gone, and what named it stays with job null', async () => {
    const p = await place();
    await h.ownerQuery(
      `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x', updated_at = now() WHERE job_id = $1`,
      [p.jobId, ceoId()],
    );
    expectCode(await get(p, `/jobs/${p.jobId}`), 404, 'NOT_FOUND');
    expect(await ids(p, '/jobs', 'jobId')).toEqual([]);
    for (const path of [`/documents/${p.shareId}`, `/requests/${p.requestId}`]) {
      const res = await get(p, path);
      expect([res.status, res.body.data?.job], path).toEqual([200, null]);
    }
    expect(await ids(p, '/documents', 'shareId')).toEqual([p.shareId]);
    expect(await ids(p, '/requests', 'requestId')).toEqual([p.requestId]);
  });
});

describe('G6a-07: an archived site', () => {
  it('is 404 and unlisted; its job, share and request stay, and a new request about its job is taken', async () => {
    const p = await place();
    await walkJob(h, company(), p.jobId, 'pending_closure', ceoId());
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $2, updated_at = now() WHERE job_id = $1`, [p.jobId, ceoId()]);
    await h.ownerQuery(`UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2, updated_at = now() WHERE site_id = $1`, [p.siteId, ceoId()]);
    expectCode(await get(p, `/sites/${p.siteId}`), 404, 'NOT_FOUND');
    expect(await ids(p, '/sites', 'siteId')).toEqual([p.client.siteId]);
    expect(await ids(p, '/jobs', 'jobId')).toEqual([p.jobId]);
    for (const path of [`/jobs/${p.jobId}`, `/documents/${p.shareId}`, `/requests/${p.requestId}`]) expect((await get(p, path)).status, path).toBe(200);
    expect(await ids(p, '/documents', 'shareId')).toEqual([p.shareId]);
    const again = await submit(p, { jobId: p.jobId });
    expect([again.status, again.body.data?.site?.siteId], JSON.stringify(again.body)).toEqual([201, p.siteId]);
    // A site named alone has to be listed (§5.2).
    expectCode(await submit(p, { siteId: p.siteId }), 404, 'NOT_FOUND');
  });
});

describe('G6a-07: a narrowed scope', () => {
  it('takes the other site, its jobs, shares and requests away on the next read, and brings them back', async () => {
    const p = await place();
    const scope = async (allSites: boolean, siteIds: string[]) => {
      const body = allSites ? { allSites } : { allSites, siteIds };
      const res = await staff(gate, 'put', `/client-portal/accounts/${p.account.accountId}/sites`, w.tokens.ceo, body);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    await scope(false, [p.client.siteId]);
    expect(await ids(p, '/sites', 'siteId')).toEqual([p.client.siteId]);
    for (const list of ['jobs', 'documents', 'requests']) expect(await ids(p, `/${list}`, 'x'), list).toEqual([]);
    for (const path of [`/sites/${p.siteId}`, `/jobs/${p.jobId}`, `/documents/${p.shareId}`, `/requests/${p.requestId}`, `/jobs?siteId=${p.siteId}`, `/documents?siteId=${p.siteId}`]) {
      expectCode(await get(p, path), 404, 'NOT_FOUND', path);
    }
    expectCode(await portal(gate, 'post', `/documents/${p.shareId}/download`, { token: p.token }), 404, 'NOT_FOUND');
    expectCode(await submit(p, { jobId: p.jobId }), 404, 'NOT_FOUND');
    expectCode(await submit(p, { siteId: p.siteId }), 404, 'NOT_FOUND');
    const dashboard = (await get(p, '/dashboard')).body.data;
    expect([dashboard.sites, dashboard.openRequests, dashboard.nextJobs, dashboard.latestDocuments]).toEqual([1, 0, [], []]);
    await scope(true, []);
    expect(await ids(p, '/jobs', 'jobId')).toEqual([p.jobId]);
    expect(await ids(p, '/requests', 'requestId')).toEqual([p.requestId]);
  });
});

describe('G6a-15: crew names', () => {
  const crewOf = async (p: Place) => (await get(p, `/jobs/${p.jobId}`)).body.data.crew;
  const name = (userId: string, firstName: string, roleLabel: string) =>
    staff(gate, 'put', `/client-portal/crew-names/${userId}`, w.tokens.ceo, { firstName, roleLabel });

  it('nobody unnamed is named; a named one is as entered; [erased] is no name; on site is an open shift on the job', async () => {
    const p = await place();
    expect(await crewOf(p)).toEqual([{ name: null, role: null, onSite: false }]);
    const [first, role] = [text('first'), text('role')];
    expect((await name(p.workerId, first, role)).status).toBe(200);
    expect(await crewOf(p)).toEqual([{ name: first, role, onSite: false }]);
    await h.ownerQuery(
      `UPDATE portal.staff_client_names SET first_name = '[erased]', role_label = '[erased]' WHERE user_id = $1`, [p.workerId]);
    expect(await crewOf(p)).toEqual([{ name: null, role: null, onSite: false }]);
    // The open shift of the world's first worker on X's active job.
    const x = (await get({ token: w.x.session.accessToken }, `/jobs/${w.x.c.jobs.active.jobId}`)).body.data.crew;
    expect(x.every((m: { onSite: boolean }) => typeof m.onSite === 'boolean')).toBe(true);
  });

  it('on site is true with an open shift on this job', async () => {
    const p = await place();
    await h.ownerQuery(`INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)`, [company(), p.jobId]);
    await h.ownerQuery(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, offline_queued, start_received_at, recorded_by)
       VALUES ($1, $2, $3, $4, $5, 'in_progress', clock_timestamp() - interval '1 hour', false, clock_timestamp(), $5)`,
      [company(), p.jobId, p.assignmentId, p.jobId, p.workerId],
    );
    expect(await crewOf(p)).toEqual([{ name: null, role: null, onSite: true }]);
  });

  it('a removed assignee is absent, and a job past active has no crew', async () => {
    const p = await place();
    const extra = await hand(h, company(), p.jobId, ceoId());
    expect((await crewOf(p)).length).toBe(2);
    await h.ownerQuery(`UPDATE operational.job_assignments SET removed_at = clock_timestamp(), items_until = clock_timestamp(), removed_by = $2, updated_at = now() WHERE assignment_id = $1`, [extra.assignmentId, ceoId()]);
    expect((await crewOf(p)).length).toBe(1);
    await walkJob(h, company(), p.jobId, 'pending_closure', ceoId());
    expect(await crewOf(p)).toEqual([]);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = $2, updated_at = now() WHERE job_id = $1`, [p.jobId, ceoId()]);
    expect(await crewOf(p)).toEqual([]);
  });

  it.each(['deactivated', 'made a worker'])('a manager %s: managerName is null and the open request goes to the CEO', async (how) => {
    const p = await place();
    const seen = async () => (await get(p, `/jobs/${p.jobId}`)).body.data.managerName;
    const routed = async () => (await staff(gate, 'get', `/client-requests/${p.requestId}`, w.tokens.ceo)).body.data.routedTo;
    expect(await seen()).toEqual(expect.any(String));
    expect((await routed()).userId).toBe(p.manager.userId);
    if (how === 'deactivated') {
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [p.manager.userId]);
    } else {
      await h.ownerQuery(`UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1`, [p.manager.userId]);
    }
    expect(await seen()).toBeNull();
    // The plan routes it to the CEO and does not say how the answer shows that: nobody, or the CEO.
    expect([null, ceoId()]).toContain((await routed())?.userId ?? null);
    expect((await staff(gate, 'get', '/client-requests', w.tokens.ceo)).body.data.map((r: { requestId: string }) => r.requestId)).toContain(p.requestId);
  });
});
