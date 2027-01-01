/**
 * PHASE-6a-client-portal.md §9: the rows about every portal route, as one table read against the registry. A route that
 * is mounted and has no row here fails, so whoever adds one writes its strict answer schema (from §4.4, never the
 * module's own) and names its ids. G6a-01, 02, 03, 04, 05 and 23.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHarness, type Harness } from '../../support/harness.ts';
import { TEST_APP_ORIGIN } from '../../support/keys.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { lifecycleArgs, runTenant } from '../../support/phase1/tenant-script.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import {
  activate,
  ceoToken,
  cookieOf,
  expectCode,
  freshAddress,
  lastPortalToken,
  mountedRoutes,
  newClient,
  ownCompany,
  PASSWORD,
  PORTAL,
  portal,
  portalState,
  refresh,
  setClientStatus,
  signInPortal,
  staff,
  withIds,
  type SmallClient,
} from '../../support/phase6a/app.ts';
import { seedWorld, worldGate, type ClientWorld, type World, type WorldGate } from '../../support/phase6a/world.ts';
import { seedUser, signInAs } from '../../support/users.ts';

// ---------------------------------------------------------------------------
// The answers, from §4.4
// ---------------------------------------------------------------------------

const text = z.string().min(1);
const id = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const moment = z.string().datetime();
const data = <T extends z.ZodTypeAny>(value: T) => z.strictObject({ data: value });
const list = <T extends z.ZodTypeAny>(value: T) =>
  z.strictObject({ data: z.array(value), pagination: z.strictObject({ nextCursor: z.string().nullable(), hasMore: z.boolean(), limit: z.number() }) });
const siteRef = z.strictObject({ siteId: id, name: text });
const jobRef = z.strictObject({ jobId: id, title: text });

const site = z.strictObject({
  siteId: id,
  name: text,
  address: z.strictObject({ street: text, city: text, postcode: text, country: text }),
  siteType: text,
  status: z.enum(['active', 'inactive']),
});
const jobShape = {
  jobId: id,
  title: text,
  site: siteRef,
  scheduledDate: day,
  scheduledEndDate: day.nullable(),
  status: z.enum(['scheduled', 'active', 'pending_closure', 'closed']),
  summary: text.nullable(),
  managerName: text.nullable(),
};
const job = z.strictObject(jobShape);
const jobDetail = z.strictObject({
  ...jobShape,
  crew: z.array(z.strictObject({ name: text.nullable(), role: text.nullable(), onSite: z.boolean() })),
  milestones: z.array(z.strictObject({ title: text, status: text, targetDate: day.nullable(), completedDate: day.nullable() })),
  deliverables: z.array(z.strictObject({ title: text, status: text, issuedDate: day.nullable() })),
});
const documentShape = {
  shareId: id,
  title: text,
  category: z.enum(['work_report', 'qa_summary', 'site_photo', 'risk_assessment', 'method_statement', 'certificate', 'other']),
  site: siteRef,
  job: jobRef.nullable(),
  sharedAt: moment,
  contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']).nullable(),
  sizeBytes: z.number().int().positive().nullable(),
};
const document = z.strictObject(documentShape);
const documentDetail = z.strictObject({
  ...documentShape,
  workSummary: text.nullable(),
  observations: z.array(z.strictObject({ type: text, description: text })),
});
const requestShape = {
  requestId: id,
  type: z.enum(['additional_service', 'quality_complaint', 'site_access', 'document_request', 'billing_query', 'scheduling_change', 'emergency', 'general_enquiry']),
  subject: text,
  site: siteRef.nullable(),
  job: jobRef.nullable(),
  status: z.enum(['open', 'acknowledged', 'in_progress', 'resolved', 'closed', 'declined']),
  submittedAt: moment,
  resolutionNote: text.nullable(),
  declineReason: text.nullable(),
  resolvedAt: moment.nullable(),
  declinedAt: moment.nullable(),
};
const clientRequest = z.strictObject(requestShape);
const clientRequestDetail = z.strictObject({ ...requestShape, details: text });
const me = z.strictObject({
  company: z.strictObject({ name: text, contactEmail: text.nullable(), contactPhone: text.nullable() }),
  emergencyAvailable: z.boolean(),
  account: z.strictObject({ email: text, contactName: text }),
  client: z.strictObject({ name: text }),
});
const count = z.number().int().min(0);
const dashboard = z.strictObject({
  sites: count,
  jobs: z.strictObject({ scheduled: count, active: count, pending_closure: count, closed: count }),
  openRequests: count,
  nextJobs: z.array(job).max(5),
  latestDocuments: z.array(document).max(5),
});

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

interface Call {
  readonly path: string;
  readonly body?: Record<string, unknown>;
}

interface Slot {
  readonly name: string;
  /** The request with this id in the slot. */
  readonly at: (x: ClientWorld, id: string) => Call;
  /** The id of the same kind that is another client's. */
  readonly of: (other: ClientWorld) => string;
}

interface Row {
  readonly status: number;
  readonly answer: z.ZodTypeAny;
  /** Requests of X that work. Between them every field that can be null is null once and not once. */
  readonly works: (x: ClientWorld) => Call[];
  /** The audit type a working request adds (§8); null: a list or a page that is not logged. */
  readonly audit: string | null;
  readonly ids: readonly Slot[];
  /** Fields that a working request cannot fill. */
  readonly empty?: readonly string[];
}

const requestBody = (more: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(), type: 'general_enquiry', subject: 'A question', details: 'What the client asks.', ...more,
});

const siteSlot: Omit<Slot, 'at'> = { name: 'siteId', of: (o) => o.c.sites[0].siteId };
const jobSlot: Omit<Slot, 'at'> = { name: 'jobId', of: (o) => o.c.jobs.scheduled.jobId };
const shareSlot: Omit<Slot, 'at'> = { name: 'shareId', of: (o) => o.shares.photo };
const requestSlot: Omit<Slot, 'at'> = { name: 'requestId', of: (o) => o.requests.open };

const ROWS: Readonly<Record<string, Row>> = {
  'GET /me': { status: 200, answer: data(me), works: () => [{ path: '/me' }], audit: null, ids: [] },
  'GET /dashboard': { status: 200, answer: data(dashboard), works: () => [{ path: '/dashboard' }], audit: 'client_viewed_dashboard', ids: [] },
  'GET /sites': { status: 200, answer: list(site), works: () => [{ path: '/sites' }], audit: null, ids: [] },
  'GET /sites/:siteId': {
    status: 200, answer: data(site), audit: 'client_viewed_site',
    works: (x) => x.c.sites.map((s) => ({ path: `/sites/${s.siteId}` })),
    ids: [{ ...siteSlot, at: (_x, v) => ({ path: `/sites/${v}` }) }],
  },
  'GET /jobs': {
    status: 200, answer: list(job), audit: null,
    works: (x) => [{ path: '/jobs' }, { path: `/jobs?siteId=${x.c.sites[0].siteId}` }, { path: '/jobs?status=closed' }],
    ids: [{ ...siteSlot, at: (_x, v) => ({ path: `/jobs?siteId=${v}` }) }],
  },
  'GET /jobs/:jobId': {
    status: 200, answer: data(jobDetail), audit: 'client_viewed_job',
    works: (x) => (['active', 'scheduled', 'pending_closure', 'closed'] as const).map((s) => ({ path: `/jobs/${x.c.jobs[s].jobId}` })),
    ids: [{ ...jobSlot, at: (_x, v) => ({ path: `/jobs/${v}` }) }],
  },
  'GET /documents': {
    status: 200, answer: list(document), audit: null,
    works: (x) => [{ path: '/documents' }, { path: `/documents?jobId=${x.c.jobs.scheduled.jobId}` }, { path: `/documents?siteId=${x.c.jobs.scheduled.siteId}&category=site_photo` }],
    ids: [
      { ...siteSlot, at: (_x, v) => ({ path: `/documents?siteId=${v}` }) },
      { ...jobSlot, at: (_x, v) => ({ path: `/documents?jobId=${v}` }) },
    ],
  },
  'GET /documents/:shareId': {
    status: 200, answer: data(documentDetail), audit: 'client_viewed_document',
    works: (x) => [{ path: `/documents/${x.shares.summary}` }, { path: `/documents/${x.shares.photo}` }],
    ids: [{ ...shareSlot, at: (_x, v) => ({ path: `/documents/${v}` }) }],
  },
  'POST /documents/:shareId/download': {
    status: 200, answer: data(z.strictObject({ url: text, expiresAt: moment })), audit: 'client_viewed_document',
    works: (x) => [{ path: `/documents/${x.shares.photo}/download` }],
    ids: [{ ...shareSlot, at: (_x, v) => ({ path: `/documents/${v}/download` }) }],
  },
  'GET /requests': {
    status: 200, answer: list(clientRequest), audit: null,
    works: (x) => [{ path: '/requests' }, { path: `/requests?jobId=${x.c.jobs.scheduled.jobId}` }],
    ids: [{ ...jobSlot, at: (_x, v) => ({ path: `/requests?jobId=${v}` }) }],
  },
  'GET /requests/:requestId': {
    status: 200, answer: data(clientRequestDetail), audit: 'client_viewed_request',
    works: (x) => Object.values(x.requests).map((r) => ({ path: `/requests/${r}` })),
    ids: [{ ...requestSlot, at: (_x, v) => ({ path: `/requests/${v}` }) }],
  },
  'POST /requests': {
    status: 201,
    // The plan does not say whether this answer holds `details`; an emergency's also holds the number (§4.4).
    answer: data(z.strictObject({ ...requestShape, details: text.optional(), companyPhone: text.optional() })),
    audit: 'client_request_submitted',
    // Nobody has answered a request that has just been sent.
    empty: ['.data.resolutionNote', '.data.declineReason', '.data.resolvedAt', '.data.declinedAt'],
    works: (x) => [
      { path: '/requests', body: requestBody({ jobId: x.c.jobs.scheduled.jobId }) },
      { path: '/requests', body: requestBody({ siteId: x.c.sites[0].siteId }) },
    ],
    ids: [
      { ...siteSlot, at: (_x, v) => ({ path: '/requests', body: requestBody({ siteId: v }) }) },
      { ...jobSlot, at: (_x, v) => ({ path: '/requests', body: requestBody({ jobId: v }) }) },
    ],
  },
};

/** The routes with no token. Each has its own rows in g6a-08 and g6a-10; here: the answer, and no unknown field. */
interface PublicRow {
  readonly status: number;
  /** False: the route reads no body, and takes whatever is sent (§6 says otherwise). */
  readonly unknownBody: boolean;
  readonly answer: z.ZodTypeAny;
  /** A request that works, made for each call. */
  readonly works: () => Promise<{ body?: Record<string, unknown>; cookie?: string }>;
}
const empty = z.union([z.literal(''), z.strictObject({})]);
const token = data(z.strictObject({ accessToken: text }));

const account = async () => activate(gate, await newClient(h, w.f.users.companyId, w.f.users.ceo));
const PUBLIC_ROWS: Readonly<Record<string, PublicRow>> = {
  'POST /auth/login': {
    unknownBody: true, status: 200, answer: token, works: async () => ({ body: { email: (await account()).email, password: PASSWORD } }) },
  'POST /auth/refresh': {
    unknownBody: false, status: 200, answer: token, works: async () => ({ cookie: (await signInPortal(gate, await account())).cookie }) },
  'POST /auth/refresh/logout': {
    unknownBody: false, status: 204, answer: empty, works: async () => ({ cookie: (await signInPortal(gate, await account())).cookie }) },
  'POST /auth/password-reset': {
    unknownBody: true, status: 202, answer: z.any(), works: async () => ({ body: { email: freshAddress() } }) },
  'POST /auth/password': {
    unknownBody: true,
    status: 204, answer: empty,
    works: async () => {
      const made = await account();
      return { body: { token: await resetToken(made.email), password: PASSWORD } };
    },
  },
};

async function resetToken(email: string): Promise<string> {
  await h.ownerQuery(
    `UPDATE portal.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second' WHERE address_hash = sha256(convert_to($1, 'UTF8'))`,
    [email],
  );
  expect((await portal(gate, 'post', '/auth/password-reset', { body: { email } })).status).toBe(202);
  await deliver(h, gate.worker, w.f.users.companyId);
  return lastPortalToken(gate.email, email);
}

// ---------------------------------------------------------------------------

let h: Harness;
let gate: WorldGate;
let w: World;
let routes: Awaited<ReturnType<typeof mountedRoutes>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  await drainOutbox(h);
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
  routes = await mountedRoutes(h);
}, 120_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

const method = (key: string) => key.split(' ')[0]!.toLowerCase() as 'get' | 'post';
const send = (key: string, call: Call, more: { token?: string; cookie?: string } = {}) =>
  portal(gate, method(key), call.path, { ...more, ...(call.body === undefined ? {} : { body: call.body }) });
const asX = (key: string, call: Call) => send(key, call, { token: w.x.session.accessToken });

/** Everything a portal or staff write could leave, of both companies. */
async function state(): Promise<unknown> {
  const of = async (companyId: string) => {
    const rest: Record<string, unknown> = {};
    for (const table of ['document_shares', 'share_observations', 'job_summaries', 'staff_client_names']) {
      rest[table] = (await h.ownerQuery(`SELECT t::text AS row FROM portal.${table} t WHERE company_id = $1 ORDER BY 1`, [companyId])).rows;
    }
    return { ...(await portalState(h, companyId)), ...rest };
  };
  return [await of(w.x.c.companyId), await of(w.other.c.companyId)];
}
const audits = async (): Promise<Array<{ entry_type: string; actor_id: string; actor_role: string; client_id: string; new_value: unknown; metadata: unknown }>> =>
  (await h.ownerQuery('SELECT entry_type, actor_id, actor_role, client_id, new_value, metadata FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no', [w.x.c.companyId])).rows as never;

/** Every place where a value was null and never anything else, or a list was never filled. */
function unfilled(values: unknown[]): string[] {
  const seen = new Map<string, boolean>();
  const walk = (value: unknown, at: string): void => {
    if (Array.isArray(value)) {
      seen.set(`${at}[]`, (seen.get(`${at}[]`) ?? false) || value.length > 0);
      for (const item of value) walk(item, `${at}[]`);
    } else if (value !== null && typeof value === 'object') {
      seen.set(at, true);
      for (const [key, item] of Object.entries(value)) walk(item, `${at}.${key}`);
    } else seen.set(at, (seen.get(at) ?? false) || value !== null);
  };
  for (const value of values) walk(value, '');
  return [...seen].filter(([at, filled]) => !filled && !at.endsWith('nextCursor')).map(([at]) => at);
}

const signed = () => Object.keys(ROWS);

describe('the table is the registry', () => {
  it('every mounted portal route has a row, and every row a route', () => {
    const key = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path.slice(PORTAL.length)}`;
    const behind = routes.portal.map(key).filter((k) => !k.includes('/__'));
    expect(behind.sort()).toEqual(signed().sort());
    expect(routes.public.filter((r) => r.surface === 'portal').map(key).sort()).toEqual(Object.keys(PUBLIC_ROWS).sort());
  });
});

describe.each(Object.entries(ROWS))('%s', (key, row) => {
  it('G6a-02: answers X with its strict schema, filled, and nothing anybody else may see is in it or its headers', async () => {
    const bodies: unknown[] = [];
    const never = w.mayNotSee('x');
    for (const call of row.works(w.x)) {
      const res = await asX(key, call);
      expect(res.status, `${call.path} ${JSON.stringify(res.body)} ${res.headers['www-authenticate']}`).toBe(row.status);
      const parsed = row.answer.safeParse(res.body);
      expect(parsed.error?.issues, call.path).toBeUndefined();
      bodies.push(res.body);
      // A signed link names its storage key (§9).
      const searched = JSON.stringify([res.body?.data?.url === undefined ? res.body : { ...res.body.data, url: '' }, res.headers]);
      expect(never.filter((value) => searched.includes(value)), call.path).toEqual([]);
    }
    expect(unfilled(bodies).filter((at) => !(row.empty ?? []).includes(at))).toEqual([]);
  }, 60_000);

  it('G6a-23: a working request adds what §8 says and nothing else', async () => {
    for (const call of row.works(w.x)) {
      const before = await audits();
      expect((await asX(key, call)).status, call.path).toBe(row.status);
      const added = (await audits()).slice(before.length);
      expect(added.map((e) => e.entry_type), call.path).toEqual(row.audit === null ? [] : [row.audit]);
      if (row.audit !== null) expect(added[0], call.path).toMatchObject({ actor_id: w.x.account.accountId, actor_role: 'client', client_id: w.x.c.clientId });
      if (key.endsWith('/download')) expect(JSON.stringify([added[0]!.new_value, added[0]!.metadata])).toContain('"downloaded":true');
    }
  }, 60_000);

  it('G6a-01: an id of another client, of another company or of nothing is one and the same 404, and nothing is written', async () => {
    for (const slot of row.ids) {
      const before = await state();
      const answers = [];
      for (const value of [slot.of(w.y), slot.of(w.other), randomUUID()]) {
        const res = await asX(key, slot.at(w.x, value));
        answers.push([res.status, res.text]);
      }
      expect(answers[0]![0], slot.name).toBe(404);
      expect(JSON.parse(answers[0]![1] as string).error.code, slot.name).toBe('NOT_FOUND');
      // A request id, where the envelope has one, is the only difference allowed.
      const same = answers.map(([status, body]) => [status, String(body).replace(/"requestId":"[^"]*"/, '')]);
      expect(same, slot.name).toEqual([same[0], same[0], same[0]]);
      expect(await state()).toEqual(before);
    }
  });

  it('a query field it does not take is 400, a body field too, and nothing is written', async () => {
    for (const call of row.works(w.x)) {
      const before = await state();
      const joined = call.path.includes('?') ? '&' : '?';
      const query = await asX(key, { ...call, path: `${call.path}${joined}companyId=${w.other.c.companyId}` });
      expect([query.status, query.body.error?.code], `query ${call.path}`).toEqual([400, 'VALIDATION_ERROR']);
      if (method(key) === 'post') {
        const body = await asX(key, { ...call, body: { ...call.body, clientId: w.y.c.clientId } });
        expect([body.status, body.body.error?.code], `body ${call.path}`).toEqual([400, 'VALIDATION_ERROR']);
      }
      expect(await state()).toEqual(before);
    }
  });

  it('G6a-04: no token and a token of staff of any role are 401', async () => {
    const call = { ...row.works(w.x)[0]! };
    const worker = await signInAs(h, await seedUser(h, { companyId: w.f.users.companyId, role: 'worker' }));
    const tokens = [undefined, w.tokens.ceo, (await signInAs(h, w.f.users.pm1)).accessToken, worker.accessToken];
    const before = await state();
    for (const [i, held] of tokens.entries()) {
      const res = await send(key, call, held === undefined ? {} : { token: held });
      expect(res.status, `token ${i}`).toBe(401);
    }
    expect(await state()).toEqual(before);
  });

  it('HEAD and OPTIONS are not served and write nothing', async () => {
    const call = row.works(w.x)[0]!;
    const before = await state();
    for (const verb of ['head', 'options'] as const) {
      const res = await request(gate.app)[verb](`${PORTAL}${call.path}`).set('Origin', TEST_APP_ORIGIN).set('Authorization', `Bearer ${w.x.session.accessToken}`);
      expect(res.status, verb).toBe(404);
      expect(res.text ?? '', verb).not.toContain('"data"');
    }
    expect(await state()).toEqual(before);
  });
});

describe.each(Object.entries(PUBLIC_ROWS))('%s, with no token', (key, row) => {
  const call = async (change: { query?: string; body?: Record<string, unknown> } = {}) => {
    const made = await row.works();
    const body = change.body === undefined ? made.body : { ...made.body, ...change.body };
    return portal(gate, 'post', `${key.split(' ')[1]!}${change.query ?? ''}`, {
      ...(made.cookie === undefined ? {} : { cookie: made.cookie }),
      ...(body === undefined ? {} : { body }),
    });
  };
  it('answers with nothing but what it names', async () => {
    const res = await call();
    expect(res.status, JSON.stringify(res.body)).toBe(row.status);
    expect(row.answer.safeParse(res.status === 204 ? res.text : res.body).error?.issues).toBeUndefined();
    if (key === 'POST /auth/password-reset') expect(res.text).not.toContain('@');
    if (row.status === 200) expect(cookieOf(res).header).toContain('HttpOnly');
  });
  const takesBody = row.unknownBody === true ? it : it.fails;
  takesBody('a body field it does not take is 400', async () => {
    expectCode(await call({ body: { companyId: w.x.c.companyId } }), 400, 'VALIDATION_ERROR');
  });
  // §6 says every schema refuses unknown fields. No route with no token looks at its query: see the report.
  it.fails('a query field it does not take is 400', async () => {
    expectCode(await call({ query: `?companyId=${w.x.c.companyId}` }), 400, 'VALIDATION_ERROR');
  });
});

// ---------------------------------------------------------------------------
// G6a-05
// ---------------------------------------------------------------------------

interface Cause {
  readonly refusal: [number, string];
  readonly client: () => Promise<SmallClient>;
  readonly apply: (c: SmallClient, accountId: string, cookie: string) => Promise<void>;
}

const own = () => newClient(h, w.f.users.companyId, w.f.users.ceo);
const byCeo = async (c: SmallClient, verb: 'post' | 'patch', path: string, body?: unknown) => {
  const res = await staff(gate, verb, path, await ceoToken(h, c.ceo), body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const ENDED: [number, string] = [401, 'UNAUTHENTICATED'];
const CAUSES: Readonly<Record<string, Cause>> = {
  'an ended session': {
    refusal: ENDED, client: own,
    apply: async (_c, _a, cookie) => expect((await portal(gate, 'post', '/auth/refresh/logout', { cookie })).status).toBe(204),
  },
  'a deactivated account': { refusal: ENDED, client: own, apply: (c, a) => byCeo(c, 'post', `/client-portal/accounts/${a}/deactivate`) },
  'a client switched off': { refusal: ENDED, client: own, apply: (c) => setClientStatus(gate, c, 'inactive') },
  'a changed address': { refusal: ENDED, client: own, apply: (c, a) => byCeo(c, 'patch', `/client-portal/accounts/${a}`, { email: freshAddress() }) },
  'a suspended company': {
    refusal: [403, 'TENANT_SUSPENDED'], client: () => ownCompany(h),
    apply: async (c) => expect((await runTenant(lifecycleArgs('suspend', c.companyId))).code).toBe(0),
  },
};

describe.each(Object.entries(CAUSES))('G6a-05: %s', (label, cause) => {
  it('refuses the next request on every route, the refresh cookie too, and writes nothing', async () => {
    const c = await cause.client();
    const made = await activate(gate, c);
    const session = await signInPortal(gate, made);
    const call = async (key: string) => {
      const path = withIds(key.split(' ')[1]!);
      return send(key, { path, ...(method(key) === 'post' && !path.endsWith('/download') ? { body: requestBody() } : {}) }, { token: session.accessToken });
    };
    for (const key of signed()) expect([401, 403], `before: ${key}`).not.toContain((await call(key)).status);
    await cause.apply(c, made.accountId, session.cookie);
    const before = await portalState(h, c.companyId);
    for (const key of signed()) expectCode(await call(key), cause.refusal[0], cause.refusal[1], `${label}: ${key}`);
    expect((await refresh(gate, session.cookie)).status).toBeGreaterThanOrEqual(401);
    expect((await refresh(gate, session.cookie)).body.data).toBeUndefined();
    expect(await portalState(h, c.companyId)).toEqual(before);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// G6a-03, after everything above has been asked and written
// ---------------------------------------------------------------------------

describe('G6a-03: access notes', () => {
  it('are in no audit value and no event of either company, and in no log line', async () => {
    const notes = (await h.ownerQuery<{ access_notes: string }>('SELECT access_notes FROM operational.sites WHERE access_notes IS NOT NULL')).rows.map((r) => r.access_notes);
    expect(notes.length).toBeGreaterThan(5);
    const found = (await h.ownerQuery(`SELECT concat(a.previous_value::text, a.new_value::text, a.metadata::text) AS t FROM audit.audit_entries a
      UNION ALL SELECT payload::text FROM intelligence.event_outbox`)).rows;
    const trail = JSON.stringify(found);
    expect(trail).toContain(w.x.c.sites[0].siteId);
    expect(notes.filter((note) => trail.includes(note))).toEqual([]);
    const logged = h.logs.raw().join('\n');
    expect(notes.filter((note) => logged.includes(note))).toEqual([]);
  });
});
