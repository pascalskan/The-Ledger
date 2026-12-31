/**
 * PHASE-6a-client-portal.md §9: G6a-19, G6a-20, G6a-22, G6a-26 and G6a-30 as far as the staff routes go (§5.3, §6.2),
 * with G6a-23 for the request commands. Requests are written by `seedRequest`; what a client sends is in `g6a-21`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/ids.ts';
import { pollUntil } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  ceoToken,
  expectCode,
  freshAddress,
  newClient,
  portalAccounts,
  portalGate,
  portalState,
  provision,
  staff,
  type Account,
  type PortalGate,
  type SmallClient,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { REQUEST_TYPES, requestRow, seedRequest, type SeedRequest } from '../../support/phase6a/requests.ts';
import { seedAssignment } from '../../support/phase3/part-2.ts';
import { start } from '../../support/phase2/http.ts';
import { seedUser, signInAs, type SeededUser } from '../../support/users.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;
let accounts: Record<'x' | 'y' | 'other', Account>;
let ceo: string;
let pm1: string;
let pm2: string;
/** A project manager who manages no site and no job, in any test. */
let nobody: string;
let worker: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
  accounts = await portalAccounts(gate, f);
  ceo = await ceoToken(h, f.users.ceo);
  pm1 = (await signInAs(h, f.users.pm1)).accessToken;
  pm2 = (await signInAs(h, f.users.pm2)).accessToken;
  worker = (await signInAs(h, f.users.worker1)).accessToken;
  nobody = (await signInAs(h, await seedUser(h, { companyId: f.users.companyId, role: 'pm' }))).accessToken;
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const company = () => f.users.companyId;
const state = () => portalState(h, company());
const HOUR = 3600;
const DAY = 24 * HOUR;

/** A request of X's, at X's first site, which pm1 manages. */
const made = (more: Partial<SeedRequest> = {}) =>
  seedRequest(h, { companyId: company(), clientId: f.x.clientId, accountId: accounts.x.accountId, by: f.users.ceo.userId, siteId: f.x.sites[0].siteId, ...more });

const url = (requestId: string, tail = '') => `/client-requests/${requestId}${tail}`;
const read = (requestId: string, token: string) => staff(gate, 'get', url(requestId), token);

const STEPS = ['acknowledge', 'start', 'resolve', 'decline', 'close'] as const;
type Step = (typeof STEPS)[number];
const bodyOf = (step: Step): object | undefined => (step === 'resolve' ? { note: 'Done as asked.' } : step === 'decline' ? { reason: 'Not something we do.' } : undefined);
/** `null`: no body. */
const take = (step: Step, requestId: string, token: string, body: object | null | undefined = bodyOf(step)) => staff(gate, 'post', url(requestId, `/${step}`), token, body ?? undefined);

interface Entry {
  entry_type: string;
  actor_id: string;
  actor_role: string;
  client_id: string;
  site_id: string | null;
  job_id: string | null;
  previous_value: unknown;
  new_value: unknown;
  metadata: unknown;
}
const entries = async (requestId: string): Promise<Entry[]> =>
  (await h.ownerQuery<Entry>(
    `SELECT entry_type, actor_id, actor_role, client_id, site_id, job_id, previous_value, new_value, metadata FROM audit.audit_entries
      WHERE source_object_type = 'ClientRequest' AND source_object_id = $1 ORDER BY sequence_no`,
    [requestId],
  )).rows;
const events = async (requestId: string) =>
  (await h.ownerQuery<{ event_type: string; payload: Record<string, unknown> }>(
    'SELECT event_type, payload FROM intelligence.event_outbox WHERE source_object_id = $1 ORDER BY created_at, event_type',
    [requestId],
  )).rows;

describe('G6a-19: the steps of a request', () => {
  // [seeded as, the status it reads as]; `old` was resolved eight days ago and reads as closed.
  const FROM: Array<[string, Partial<SeedRequest>]> = [
    ['open', {}],
    ['acknowledged', { status: 'acknowledged' }],
    ['in_progress', { status: 'in_progress' }],
    ['resolved', { status: 'resolved' }],
    ['closed', { status: 'closed' }],
    ['declined', { status: 'declined' }],
    ['old', { status: 'resolved', resolvedSecondsAgo: 8 * DAY }],
  ];
  const ALLOWED: Record<Step, string[]> = {
    acknowledge: ['open'],
    start: ['acknowledged'],
    resolve: ['acknowledged', 'in_progress'],
    decline: ['open', 'acknowledged', 'in_progress'],
    close: ['resolved'],
  };
  /** Already where the step leads: a repeat, or for `resolve` and `decline` another text, tested apart. */
  const THERE: Record<Step, string[]> = { acknowledge: ['acknowledged'], start: ['in_progress'], resolve: ['resolved'], decline: ['declined'], close: ['closed', 'old'] };

  it('every step from every status: taken where §5.3 has it, otherwise 409 with nothing written', async () => {
    const wrong: string[] = [];
    for (const [from, seed] of FROM) {
      for (const step of STEPS) {
        if (THERE[step].includes(from)) continue;
        const request = await made(seed);
        const before = await state();
        const res = await take(step, request.requestId, ceo);
        if (ALLOWED[step].includes(from)) {
          if (res.status !== 200) wrong.push(`${step} from ${from}: ${res.status}`);
        } else if (res.status !== 409 || res.body.error.code !== 'STEP_NOT_ALLOWED' || JSON.stringify(await state()) !== JSON.stringify(before)) {
          wrong.push(`${step} from ${from}: ${res.status} ${res.body.error?.code ?? ''}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('closing what already reads as closed after seven days answers 200 and writes nothing', async () => {
    const request = await made({ status: 'resolved', resolvedSecondsAgo: 8 * DAY });
    const before = await state();
    expect((await take('close', request.requestId, ceo)).status).toBe(200);
    expect(await state()).toEqual(before);
  });

  it('a step already taken answers 200 and writes nothing; another note or reason is refused', async () => {
    for (const step of STEPS) {
      const request = await made();
      if (step === 'start' || step === 'resolve') expect((await take('acknowledge', request.requestId, ceo)).status).toBe(200);
      if (step === 'close') {
        await take('acknowledge', request.requestId, ceo);
        await take('resolve', request.requestId, ceo);
      }
      expect((await take(step, request.requestId, ceo)).status, step).toBe(200);
      const before = await state();
      const again = await take(step, request.requestId, ceo);
      expect(again.status, step).toBe(200);
      expect(await state(), step).toEqual(before);
      if (step === 'resolve' || step === 'decline') {
        const other = step === 'resolve' ? { note: 'Another note.' } : { reason: 'Another reason.' };
        expectCode(await take(step, request.requestId, ceo, other), 409, 'STEP_NOT_ALLOWED');
        expect(await state(), step).toEqual(before);
      }
    }
  });

  it('no note, no reason, an empty or too long one or another field: 400 and nothing written', async () => {
    const request = await made({ status: 'acknowledged' });
    const before = await state();
    const tries: Array<[Step, object | undefined]> = [
      ['resolve', undefined], ['resolve', {}], ['resolve', { note: '   ' }], ['resolve', { note: 'x'.repeat(2001) }], ['resolve', { note: 'ok', status: 'closed' }], ['resolve', { reason: 'ok' }],
      ['decline', undefined], ['decline', {}], ['decline', { reason: '' }], ['decline', { reason: 'x'.repeat(2001) }], ['decline', { note: 'ok' }],
      ['acknowledge', { at: '2020-01-01' }], ['start', { by: f.users.pm1.userId }], ['close', { note: 'x' }],
    ];
    const answers = [];
    for (const [step, body] of tries) answers.push([step, JSON.stringify(body)?.slice(0, 30), (await take(step, request.requestId, ceo, body ?? null)).status]);
    expect(answers.filter(([, , status]) => status !== 400)).toEqual([]);
    expect(await state()).toEqual(before);
  });

  it('a worker is 403; a project manager it is not routed to is told it is not there; nothing written', async () => {
    const request = await made();
    const none = await made({ siteId: null });
    const before = await state();
    for (const step of STEPS) {
      expectCode(await take(step, request.requestId, worker), 403, 'FORBIDDEN');
      expectCode(await take(step, request.requestId, nobody), 404, 'NOT_FOUND');
      expectCode(await take(step, none.requestId, pm1), 404, 'NOT_FOUND');
    }
    expectCode(await read(request.requestId, nobody), 404, 'NOT_FOUND');
    expectCode(await read(none.requestId, pm1), 404, 'NOT_FOUND');
    expect(await state()).toEqual(before);
  });

  it('is routed to the job\'s manager, with no job to the site\'s, and to the CEO when that person cannot answer', async () => {
    const pm = await seedUser(h, { companyId: company(), role: 'pm' });
    const site = await seedUser(h, { companyId: company(), role: 'pm' });
    const c = await newClient(h, company(), f.users.ceo, site.userId);
    const account = (await provision(gate, ceo, c, freshAddress())).body.data.accountId as string;
    const jobId = randomUUID();
    await h.ownerQuery(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, current_date + 5, $7)`,
      [company(), jobId, c.clientId, c.siteId, marker('job'), pm.userId, f.users.ceo.userId],
    );
    const of = (more: Partial<SeedRequest>) => made({ clientId: c.clientId, accountId: account, siteId: c.siteId, ...more });
    const byJob = await of({ jobId });
    const bySite = await of({});
    const byNone = await of({ siteId: null });
    const routed = async (requestId: string) => (await read(requestId, ceo)).body.data.routedTo?.userId ?? null;
    expect([await routed(byJob.requestId), await routed(bySite.requestId), await routed(byNone.requestId)]).toEqual([pm.userId, site.userId, null]);
    const t = (await signInAs(h, pm)).accessToken;
    const s = (await signInAs(h, site)).accessToken;
    expect([(await read(byJob.requestId, t)).status, (await read(bySite.requestId, t)).status, (await read(byJob.requestId, s)).status, (await read(bySite.requestId, s)).status]).toEqual([200, 404, 404, 200]);
    const listed = async (token: string) => ((await staff(gate, 'get', '/client-requests?limit=200', token)).body.data as Array<{ requestId: string }>).map((r) => r.requestId).sort();
    expect(await listed(t)).toEqual([byJob.requestId]);
    expect(await listed(s)).toEqual([bySite.requestId]);
    // The job's manager is deactivated, the site's is made a worker.
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = clock_timestamp() WHERE user_id = $1`, [pm.userId]);
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1`, [site.userId]);
    expect([await routed(byJob.requestId), await routed(bySite.requestId)]).toEqual([null, null]);
  });
});

describe('§6.2: what staff are told of a request', () => {
  it('the list has no details; the detail has them; neither names the account', async () => {
    const request = await made({ status: 'resolved' });
    const detail = (await read(request.requestId, ceo)).body.data;
    expect(Object.keys(detail).sort()).toEqual(
      ['acknowledged', 'client', 'closed', 'declined', 'details', 'escalated', 'job', 'linked', 'requestId', 'resolved', 'routedTo', 'site', 'started', 'status', 'subject', 'submittedAt', 'type'].sort(),
    );
    expect(detail).toMatchObject({ details: request.details, client: { clientId: f.x.clientId, name: f.x.name }, resolved: { note: request.note, by: { userId: f.users.ceo.userId } } });
    const list = (await staff(gate, 'get', '/client-requests?limit=200', ceo)).body.data as Array<Record<string, unknown>>;
    const row = list.find((r) => r.requestId === request.requestId)!;
    expect(Object.keys(row).sort()).toEqual(['client', 'escalated', 'job', 'requestId', 'routedTo', 'site', 'status', 'subject', 'submittedAt', 'type'].sort());
    expect(JSON.stringify([detail, list])).not.toContain(accounts.x.accountId);
    expect(JSON.stringify([detail, list])).not.toContain(accounts.x.email);
  });

  it('another company\'s request answers as one that does not exist, on every route', async () => {
    const theirs = await seedRequest(h, { companyId: f.other.companyId, clientId: f.other.clientId, accountId: accounts.other.accountId, by: f.otherUsers.ceo.userId, siteId: f.other.sites[0].siteId });
    const before = await requestRow(h, theirs.requestId);
    for (const token of [ceo, pm1]) {
      for (const id of [theirs.requestId, randomUUID()]) {
        expectCode(await read(id, token), 404, 'NOT_FOUND');
        for (const step of STEPS) expectCode(await take(step, id, token), 404, 'NOT_FOUND');
      }
    }
    expect(await requestRow(h, theirs.requestId)).toBe(before);
  });
});

describe('G6a-20: escalation and the seven days, worked out on each read with no row changed', () => {
  const AFTER: Record<(typeof REQUEST_TYPES)[number], number> = {
    emergency: 0,
    scheduling_change: 4 * HOUR,
    additional_service: 24 * HOUR,
    quality_complaint: 48 * HOUR,
    site_access: 48 * HOUR,
    document_request: 48 * HOUR,
    billing_query: 48 * HOUR,
    general_enquiry: 48 * HOUR,
  };

  it('each type escalates at its own hour, only while open, and the filter agrees with the rows', async () => {
    const expected = new Map<string, boolean>();
    for (const type of REQUEST_TYPES) {
      const threshold = AFTER[type];
      if (threshold > 0) expected.set((await made({ type, submittedSecondsAgo: threshold - 120 })).requestId, false);
      expected.set((await made({ type, submittedSecondsAgo: threshold + 120 })).requestId, true);
      expected.set((await made({ type, status: 'acknowledged', submittedSecondsAgo: 100 * DAY })).requestId, false);
    }
    const rows = await Promise.all([...expected.keys()].map((id) => requestRow(h, id)));
    const seen = new Map<string, boolean>();
    for (const id of expected.keys()) seen.set(id, (await read(id, ceo)).body.data.escalated as boolean);
    expect([...seen]).toEqual([...expected]);
    for (const wanted of [true, false]) {
      const res = await staff(gate, 'get', `/client-requests?escalated=${wanted}&limit=200`, ceo);
      const ids = new Set((res.body.data as Array<{ requestId: string; escalated: boolean }>).map((r) => r.requestId));
      expect((res.body.data as Array<{ escalated: boolean }>).filter((r) => r.escalated !== wanted)).toEqual([]);
      expect([...expected].filter(([id, v]) => ids.has(id) !== (v === wanted))).toEqual([]);
    }
    expect(await Promise.all([...expected.keys()].map((id) => requestRow(h, id)))).toEqual(rows);
  }, 60_000);

  it('a request reads as closed seven days after it was resolved, in the detail and by the status filter', async () => {
    const before_ = await made({ status: 'resolved', resolvedSecondsAgo: 7 * DAY - 120 });
    const after = await made({ status: 'resolved', resolvedSecondsAgo: 7 * DAY + 120 });
    const rows = [await requestRow(h, before_.requestId), await requestRow(h, after.requestId)];
    expect([(await read(before_.requestId, ceo)).body.data.status, (await read(after.requestId, ceo)).body.data.status]).toEqual(['resolved', 'closed']);
    const ids = async (status: string) => ((await staff(gate, 'get', `/client-requests?status=${status}&limit=200`, ceo)).body.data as Array<{ requestId: string }>).map((r) => r.requestId);
    expect([(await ids('resolved')).includes(before_.requestId), (await ids('resolved')).includes(after.requestId)]).toEqual([true, false]);
    expect([(await ids('closed')).includes(before_.requestId), (await ids('closed')).includes(after.requestId)]).toEqual([false, true]);
    expect([await requestRow(h, before_.requestId), await requestRow(h, after.requestId)]).toEqual(rows);
  });
});

describe('G6a-23: each step leaves its entry and its event, with statuses and no text', () => {
  it('acknowledge, start, resolve, close, and decline', async () => {
    const request = await made({ type: 'site_access' });
    const note = marker('typed-note');
    const reason = marker('typed-reason');
    await take('acknowledge', request.requestId, pm1);
    await take('start', request.requestId, pm1);
    expect((await take('resolve', request.requestId, pm1, { note })).status).toBe(200);
    expect((await take('close', request.requestId, ceo)).status).toBe(200);
    const trail = await entries(request.requestId);
    const by = (actor: SeededUser, previous: string, next: string) => ({
      actor_id: actor.userId,
      actor_role: actor.role,
      client_id: f.x.clientId,
      site_id: f.x.sites[0].siteId,
      previous_value: { status: previous },
      new_value: { status: next },
    });
    expect(trail.map((e) => e.entry_type)).toEqual(['client_request_acknowledged', 'client_request_in_progress', 'client_request_resolved', 'client_request_closed']);
    expect(trail[0]).toMatchObject(by(f.users.pm1, 'open', 'acknowledged'));
    expect(trail[1]).toMatchObject(by(f.users.pm1, 'acknowledged', 'in_progress'));
    expect(trail[2]).toMatchObject(by(f.users.pm1, 'in_progress', 'resolved'));
    expect(trail[3]).toMatchObject(by(f.users.ceo, 'resolved', 'closed'));
    const payload = { requestId: request.requestId, clientId: f.x.clientId, type: 'site_access', siteId: f.x.sites[0].siteId };
    expect((await events(request.requestId)).map((e) => [e.event_type, e.payload])).toEqual([
      ['ClientRequestAcknowledged', payload],
      ['ClientRequestInProgress', payload],
      ['ClientRequestResolved', payload],
    ]);

    const other = await made();
    expect((await take('decline', other.requestId, ceo, { reason })).status).toBe(200);
    expect((await entries(other.requestId)).map((e) => e.entry_type)).toEqual(['client_request_declined']);
    expect((await events(other.requestId)).map((e) => e.event_type)).toEqual(['ClientRequestDeclined']);
    const all = JSON.stringify([trail, await entries(other.requestId), await events(request.requestId), await events(other.requestId)]);
    for (const text of [note, reason, request.subject, request.details, other.subject]) expect(all).not.toContain(text);
  });
});

describe('G6a-22: two at once, one wins', () => {
  /** Holds what `lock` locks, starts the requests, waits for `n` backends stopped by a lock, runs `change` and commits. */
  async function across<T>(lock: string, id: string, n: number, requests: () => Array<PromiseLike<T>>, change?: string, values: unknown[] = []): Promise<T[]> {
    return h.pools.owner.withClient(async (holder) => {
      await holder.query('BEGIN');
      try {
        await holder.query(lock, id === '' ? [] : [id]);
        const sent = requests();
        await pollUntil(
          async () => (await h.ownerQuery(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount! >= n,
          { label: 'the requests waiting' },
        );
        if (change !== undefined) await holder.query(change, values);
        await holder.query('COMMIT');
        return await Promise.all(sent);
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
      }
    });
  }

  it('two different answers to one request: one 200, one 409, one entry', async () => {
    const request = await made({ status: 'acknowledged' });
    const [a, b] = await across(
      'SELECT 1 FROM portal.client_requests WHERE request_id = $1 FOR UPDATE',
      request.requestId,
      2,
      () => [start(take('resolve', request.requestId, ceo)), start(take('decline', request.requestId, pm1))],
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    expect(await entries(request.requestId)).toHaveLength(1);
  });

  it('two provisions of one client, by two CEOs, held together at the insert: one account', async () => {
    const c = await newClient(h, company(), f.users.ceo);
    const other = await ceoToken(h, await seedUser(h, { companyId: company(), role: 'ceo' }));
    // Reads go by the lock and inserts wait for it, so both have checked before either writes.
    const [a, b] = await across('LOCK TABLE portal.accounts IN EXCLUSIVE MODE', '', 2, () => [
      start(provision(gate, ceo, c, freshAddress())),
      start(provision(gate, other, c, freshAddress())),
    ]);
    expect([a!.status, b!.status].sort()).toEqual([201, 409]);
    expect((a!.status === 409 ? a! : b!).body.error.code).toBe('CLIENT_HAS_ACCOUNT');
    expect((await h.ownerQuery('SELECT 1 FROM portal.accounts WHERE client_id = $1', [c.clientId])).rowCount).toBe(1);
  });

  it('a manager removed from the site while their answer waits: the answer is refused', async () => {
    const pm = await seedUser(h, { companyId: company(), role: 'pm' });
    const c = await newClient(h, company(), f.users.ceo, pm.userId);
    const account = (await provision(gate, ceo, c, freshAddress())).body.data.accountId as string;
    const request = await made({ clientId: c.clientId, accountId: account, siteId: c.siteId });
    const token = (await signInAs(h, pm)).accessToken;
    expect((await read(request.requestId, token)).status).toBe(200);
    const [res] = await across(
      'SELECT 1 FROM operational.sites WHERE site_id = $1 FOR UPDATE',
      c.siteId,
      1,
      () => [start(take('acknowledge', request.requestId, token))],
      'UPDATE operational.sites SET assigned_pm_id = $1 WHERE site_id = $2',
      [f.users.pm2.userId, c.siteId],
    );
    expectCode(res!, 404, 'NOT_FOUND');
    expect(await entries(request.requestId)).toEqual([]);
  });

  it.todo('a correction against a share (the share routes are M4a\'s)');
});

describe('G6a-26: linking a job', () => {
  let c: SmallClient;
  let account: string;
  let second: string;
  const jobAt = async (siteId: string, clientId: string, pmId: string, status: 'draft' | 'cancelled' = 'draft'): Promise<string> => {
    const jobId = randomUUID();
    await h.ownerQuery(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, current_date + 5, $7)`,
      [company(), jobId, clientId, siteId, marker('job'), pmId, f.users.ceo.userId],
    );
    if (status === 'cancelled') {
      await h.ownerQuery(
        `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x', updated_at = now() WHERE job_id = $1`,
        [jobId, f.users.ceo.userId],
      );
    }
    return jobId;
  };
  beforeAll(async () => {
    c = await newClient(h, company(), f.users.ceo, f.users.pm1.userId);
    account = (await provision(gate, ceo, c, freshAddress())).body.data.accountId as string;
    second = randomUUID();
    await h.ownerQuery(
      `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, created_by)
       VALUES ($1, $2, $3, 'Second', 'Gate Street 2', 'Gateford', 'GA1 1TE', 'GB', 'office', $4, $5)`,
      [company(), second, c.clientId, f.users.pm1.userId, f.users.ceo.userId],
    );
  });
  const ask = (more: Partial<SeedRequest> = {}) => made({ clientId: c.clientId, accountId: account, siteId: c.siteId, type: 'additional_service', ...more });
  const link = (requestId: string, jobId: string, token: string) => staff(gate, 'post', url(requestId, '/job'), token, { jobId });
  const good = () => jobAt(c.siteId, c.clientId, f.users.pm1.userId);

  it('the CEO, or the routed manager of the job, links it: the entry, the event and the answer name it', async () => {
    for (const [type, token] of [['additional_service', ceo], ['emergency', pm1]] as const) {
      const request = await ask({ type });
      const jobId = await good();
      const res = await link(request.requestId, jobId, token);
      expect([res.status, res.body.data?.linked?.job?.jobId]).toEqual([200, jobId]);
      expect((await entries(request.requestId)).map((e) => e.entry_type)).toEqual(['job_created_from_client_request']);
      expect((await events(request.requestId)).map((e) => [e.event_type, e.payload])).toEqual([
        ['ClientRequestJobCreated', { requestId: request.requestId, clientId: c.clientId, jobId }],
      ]);
      const before = await state();
      expect((await link(request.requestId, jobId, token)).status).toBe(200);
      expect(await state()).toEqual(before);
    }
  });

  it('another client\'s, company\'s or site\'s job, a taken one, a wrong type and the wrong manager are refused, with nothing written', async () => {
    const request = await ask();
    const linked = await ask();
    const taken = await good();
    expect((await link(linked.requestId, taken, ceo)).status).toBe(200);
    const elsewhere = await jobAt(second, c.clientId, f.users.pm1.userId);
    const othersManager = await jobAt(c.siteId, c.clientId, f.users.pm2.userId);
    const mine = await good();
    const wrongType = await ask({ type: 'billing_query' });
    const before = await state();
    expectCode(await link(request.requestId, f.y.jobs.scheduled.jobId, ceo), 404, 'NOT_FOUND');
    expectCode(await link(request.requestId, f.other.jobs.scheduled.jobId, ceo), 404, 'NOT_FOUND');
    expectCode(await link(request.requestId, randomUUID(), ceo), 404, 'NOT_FOUND');
    expectCode(await link(request.requestId, elsewhere, ceo), 404, 'NOT_FOUND');
    expectCode(await link(linked.requestId, mine, ceo), 409, 'ALREADY_LINKED');
    expectCode(await link(request.requestId, taken, ceo), 409, 'ALREADY_LINKED');
    expectCode(await link(wrongType.requestId, mine, ceo), 409, 'STEP_NOT_ALLOWED');
    // Routed to pm1 by the site, but the job is pm2's.
    expect([403, 404]).toContain((await link(request.requestId, othersManager, pm1)).status);
    // Manages the job, but the request is not routed to them.
    expectCode(await link(request.requestId, othersManager, pm2), 404, 'NOT_FOUND');
    expectCode(await link(request.requestId, mine, worker), 403, 'FORBIDDEN');
    expect(await state()).toEqual(before);
  });

  it('a cancelled job is not linked', async () => {
    const request = await ask();
    const jobId = await jobAt(c.siteId, c.clientId, f.users.pm1.userId, 'cancelled');
    const before = await state();
    expectCode(await link(request.requestId, jobId, ceo), 409, 'STEP_NOT_ALLOWED');
    expect(await state()).toEqual(before);
  });

  it('the job the request itself names is not linked', async () => {
    const jobId = await good();
    const request = await ask({ jobId });
    const before = await state();
    expectCode(await link(request.requestId, jobId, ceo), 409, 'STEP_NOT_ALLOWED');
    expect(await state()).toEqual(before);
  });
});

describe('G6a-30: the request routes as a worker and as a manager of nothing here', () => {
  it('a worker is 403 and the other manager sees nothing, on every route', async () => {
    const request = await made();
    const jobId = f.x.jobs.scheduled.jobId;
    const before = await state();
    expectCode(await staff(gate, 'get', '/client-requests', worker), 403, 'FORBIDDEN');
    expectCode(await read(request.requestId, worker), 403, 'FORBIDDEN');
    expectCode(await staff(gate, 'post', url(request.requestId, '/job'), worker, { jobId }), 403, 'FORBIDDEN');
    expect((await staff(gate, 'get', '/client-requests', nobody)).body.data).toEqual([]);
    expectCode(await read(request.requestId, nobody), 404, 'NOT_FOUND');
    expectCode(await staff(gate, 'post', url(request.requestId, '/job'), nobody, { jobId }), 404, 'NOT_FOUND');
    for (const step of STEPS) {
      expectCode(await take(step, request.requestId, worker), 403, 'FORBIDDEN');
      expectCode(await take(step, request.requestId, nobody), 404, 'NOT_FOUND');
    }
    expect(await state()).toEqual(before);
  });
});

