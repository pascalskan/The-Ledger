/**
 * PHASE-6a-client-portal.md §9, G6a-30: every staff route of the portal, as one table read against the registry, as a
 * worker, as a project manager who manages nothing and with a portal token. With G6a-23 for summaries and crew names,
 * and G6a-03 for the staff answers.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { expectCode, mountedRoutes, portalState, staff, STAFF } from '../../support/phase6a/app.ts';
import { seedWorld, text, worldGate, type World, type WorldGate } from '../../support/phase6a/world.ts';
import { seedUser, signInAs } from '../../support/users.ts';

type Verb = 'get' | 'post' | 'put' | 'patch';
interface Row {
  /** A request the CEO could make about X's things. */
  readonly call: () => { path: string; body?: unknown };
  /** What a manager of nothing gets: a refusal, or a list with nothing in it. */
  readonly other: 'refused' | 'empty';
}

let h: Harness;
let gate: WorldGate;
let w: World;
let nobody: string;
let worker: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
  const companyId = w.f.users.companyId;
  nobody = (await signInAs(h, await seedUser(h, { companyId, role: 'pm' }))).accessToken;
  worker = (await signInAs(h, await seedUser(h, { companyId, role: 'worker' }))).accessToken;
}, 120_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

const account = (tail = '', body?: unknown) => () => ({ path: `/client-portal/accounts/${w.x.account.accountId}${tail}`, body });
const request = (status: keyof World['x']['requests'], tail = '', body?: unknown) => () => ({ path: `/client-requests/${w.x.requests[status]}${tail}`, body });

const ROWS: Readonly<Record<string, Row>> = {
  'GET /client-portal/accounts': { call: () => ({ path: '/client-portal/accounts' }), other: 'refused' },
  'POST /client-portal/accounts': { call: () => ({ path: '/client-portal/accounts', body: { clientId: w.x.c.clientId, email: 'a@gate.example.invalid', contactName: 'A', allSites: true } }), other: 'refused' },
  'GET /client-portal/accounts/:accountId': { call: account(), other: 'refused' },
  'PATCH /client-portal/accounts/:accountId': { call: account('', { contactName: 'Another' }), other: 'refused' },
  'PUT /client-portal/accounts/:accountId/sites': { call: account('/sites', { allSites: true, siteIds: [] }), other: 'refused' },
  'POST /client-portal/accounts/:accountId/deactivate': { call: account('/deactivate'), other: 'refused' },
  'POST /client-portal/accounts/:accountId/reactivate': { call: account('/reactivate', { email: 'b@gate.example.invalid' }), other: 'refused' },
  'POST /client-portal/accounts/:accountId/send-link': { call: account('/send-link'), other: 'refused' },
  'POST /client-portal/accounts/:accountId/reset-password': { call: account('/reset-password'), other: 'refused' },
  'POST /client-portal/accounts/:accountId/end-sessions': { call: account('/end-sessions'), other: 'refused' },
  'GET /client-portal/job-summaries/:jobId': { call: () => ({ path: `/client-portal/job-summaries/${w.x.c.jobs.active.jobId}` }), other: 'refused' },
  'PUT /client-portal/job-summaries/:jobId': { call: () => ({ path: `/client-portal/job-summaries/${w.x.c.jobs.active.jobId}`, body: { summary: 'Another' } }), other: 'refused' },
  'GET /client-portal/crew-names': { call: () => ({ path: '/client-portal/crew-names' }), other: 'empty' },
  'PUT /client-portal/crew-names/:userId': { call: () => ({ path: `/client-portal/crew-names/${w.x.workers[0]!.userId}`, body: { firstName: 'Other', roleLabel: 'Other' } }), other: 'refused' },
  'GET /client-portal/shareable': { call: () => ({ path: `/client-portal/shareable?jobId=${w.x.c.jobs.scheduled.jobId}` }), other: 'refused' },
  'POST /client-portal/uploads': { call: () => ({ path: '/client-portal/uploads', body: { siteId: w.x.c.sites[0].siteId, contentType: 'application/pdf', sizeBytes: 10 } }), other: 'refused' },
  'POST /client-portal/uploads/:uploadId/complete': { call: () => ({ path: `/client-portal/uploads/${randomUUID()}/complete` }), other: 'refused' },
  'GET /client-portal/shares': { call: () => ({ path: '/client-portal/shares' }), other: 'empty' },
  'POST /client-portal/shares': { call: () => ({ path: '/client-portal/shares', body: { kind: 'report_summary', submissionId: w.x.report.submissionId, correctionNo: 0, observationLines: [], title: 'T', category: 'work_report' } }), other: 'refused' },
  'POST /client-portal/shares/:shareId/revoke': { call: () => ({ path: `/client-portal/shares/${w.x.shares.summary}/revoke` }), other: 'refused' },
  'GET /client-requests': { call: () => ({ path: '/client-requests' }), other: 'empty' },
  'GET /client-requests/:requestId': { call: request('open'), other: 'refused' },
  'POST /client-requests/:requestId/acknowledge': { call: request('open', '/acknowledge'), other: 'refused' },
  'POST /client-requests/:requestId/start': { call: request('acknowledged', '/start'), other: 'refused' },
  'POST /client-requests/:requestId/resolve': { call: request('acknowledged', '/resolve', { note: 'Done' }), other: 'refused' },
  'POST /client-requests/:requestId/decline': { call: request('open', '/decline', { reason: 'No' }), other: 'refused' },
  'POST /client-requests/:requestId/close': { call: request('resolved', '/close'), other: 'refused' },
  'POST /client-requests/:requestId/job': { call: request('open', '/job', { jobId: randomUUID() }), other: 'refused' },
};

const call = (key: string, token: string | undefined) => {
  const { path, body } = ROWS[key]!.call();
  return staff(gate, key.split(' ')[0]!.toLowerCase() as Verb, path, token, body);
};

/** Every portal row, its stored files and the audit and events of the company. */
async function state(): Promise<unknown> {
  const extra: Record<string, unknown> = {};
  for (const table of ['document_shares', 'share_observations', 'job_summaries', 'staff_client_names', 'uploads']) {
    extra[table] = (await h.ownerQuery(`SELECT t::text FROM portal.${table} t WHERE company_id = $1 ORDER BY 1`, [w.f.users.companyId])).rows;
  }
  return { ...(await portalState(h, w.f.users.companyId)), ...extra };
}

describe('the table is the registry', () => {
  it('every staff route of the portal module has a row, and every row a route', async () => {
    const found = (await mountedRoutes(h)).api
      .map((r) => `${r.method.toUpperCase()} ${r.path.slice(STAFF.length)}`)
      .filter((key) => /^[A-Z]+ \/client-(portal|requests)/.test(key));
    expect(found.sort()).toEqual(Object.keys(ROWS).sort());
  });
});

describe.each(Object.entries(ROWS))('G6a-30: %s', (key, row) => {
  it('a worker is 403, no token and a portal token are 401, and nothing is written', async () => {
    const before = await state();
    expectCode(await call(key, worker), 403, 'FORBIDDEN');
    expect((await call(key, undefined)).status).toBe(401);
    expect((await call(key, w.x.session.accessToken)).status).toBe(401);
    expect(await state()).toEqual(before);
  });

  it(`a manager of nothing gets ${row.other === 'empty' ? 'an empty list or a refusal' : 'a refusal'}, and nothing is written`, async () => {
    const before = await state();
    const res = await call(key, nobody);
    if (row.other === 'empty' && res.status === 200) expect(res.body.data).toEqual([]);
    else expect([403, 404], JSON.stringify(res.body)).toContain(res.status);
    expect(await state()).toEqual(before);
  });
});

describe('G6a-23 and §6.2: what staff write for clients', () => {
  const audits = async (id: string) =>
    (await h.ownerQuery('SELECT entry_type, actor_id, client_id, job_id, previous_value, new_value, metadata FROM audit.audit_entries WHERE source_object_id = $1 ORDER BY sequence_no', [id])).rows;

  it('a job summary and a crew name are recorded with the field names and without the words; a repeat writes nothing', async () => {
    const job = w.x.c.jobs.closed;
    const worker2 = w.x.workers[1]!.userId;
    const summary = text('written');
    const name = { firstName: text('first'), roleLabel: text('label') };
    const writeSummary = () => staff(gate, 'put', `/client-portal/job-summaries/${job.jobId}`, w.tokens.ceo, { summary });
    const writeName = () => staff(gate, 'put', `/client-portal/crew-names/${worker2}`, w.tokens.ceo, name);
    for (const [write, id, type] of [[writeSummary, job.jobId, 'client_job_summary_changed'], [writeName, worker2, 'client_crew_name_changed']] as const) {
      const before = (await audits(id)).length;
      expect((await write()).status).toBe(200);
      const added = (await audits(id)).slice(before);
      expect(added.map((e) => e.entry_type)).toEqual([type]);
      expect(added[0]!.actor_id).toBe(w.f.users.ceo.userId);
      expect(JSON.stringify(added)).toContain(type === 'client_job_summary_changed' ? 'summary' : 'firstName');
      for (const words of [summary, name.firstName, name.roleLabel]) expect(JSON.stringify(added)).not.toContain(words);
      expect((await write()).status).toBe(200);
      expect((await audits(id)).length).toBe(before + 1);
    }
  });

  it('no staff answer of the portal holds a hash, a token or access notes', async () => {
    const notes = (await h.ownerQuery<{ access_notes: string }>('SELECT access_notes FROM operational.sites WHERE access_notes IS NOT NULL')).rows.map((r) => r.access_notes);
    const hashes = (await h.ownerQuery<{ password_hash: string }>('SELECT password_hash FROM portal.credentials WHERE password_hash IS NOT NULL')).rows.map((r) => r.password_hash);
    expect(notes.length).toBeGreaterThan(5);
    for (const [key, row] of Object.entries(ROWS)) {
      if (!key.startsWith('GET ')) continue;
      const res = await staff(gate, 'get', row.call().path, w.tokens.ceo);
      expect(res.status, key).toBe(200);
      const body = JSON.stringify(res.body);
      expect([...notes, ...hashes].filter((s) => body.includes(s)), key).toEqual([]);
    }
  });
});
