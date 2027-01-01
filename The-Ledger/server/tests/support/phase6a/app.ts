/**
 * The app and worker of the client portal's gate: the real identity, tenant, operational and portal modules, one
 * recording e-mail transport for both, the gate's password engine. Portal accounts are made as the product makes them:
 * a CEO's route, the worker's link, the set-password route and the sign-in route. No account row is written here.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import request, { type Response, type Test } from 'supertest';
import { expect } from 'vitest';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { createPortalModule } from '../../../modules/portal/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleDeps } from '../../../platform/index.ts';
import type { ModuleRegistration, OutgoingEmail } from '../../../platform/testing/index.ts';
import type { Harness, TestWorker } from '../harness.ts';
import { marker } from '../ids.ts';
import { TEST_APP_ORIGIN } from '../keys.ts';
import { forbidInLogs } from '../log-capture.ts';
import { pollUntil } from '../latch.ts';
import { freshCompany } from '../phase1/companies.ts';
import { start } from '../phase2/http.ts';
import type { IdentityApp, IdentityAppOptions } from '../phase2/identity-app.ts';
import type { RecordingEmail } from '../phase2/email.ts';
import { deliver } from '../phase2/users-api.ts';
import { loadOperational, operationalApp, providesArchivedWork, requiresCeoReentry } from '../phase3/part-1.ts';
import { portFakes } from '../phase3/ports.ts';
import { appModules } from '../phase5/app.ts';
import { seedUser, signInAs, type SeededUser } from '../users.ts';
import type { Fixture, FixtureClient } from './fixture.ts';

export const PORTAL = '/portal/v1';
export const STAFF = '/api/v1';
export const ACCOUNTS = `${STAFF}/client-portal/accounts`;
export const COOKIE = 'ledger_portal_refresh';
export const PASSWORD = 'gate portal pass phrase one';
export const NEW_PASSWORD = 'gate portal pass phrase two';
forbidInLogs(PASSWORD, NEW_PASSWORD);

/** A portal route behind the platform's whole check, until the portal module mounts its own (M2). */
export const portalProbe: ModuleRegistration = Object.freeze({
  name: 'gate_portal_probe',
  portalRouters: {
    '/__who': (deps: ModuleDeps) => {
      const router = Router();
      router.get('/who', (req, res) => {
        res.json({ data: deps.contextOf(req).actor });
      });
      return router;
    },
  },
});

export interface PortalGate extends IdentityApp {
  readonly h: Harness;
  readonly worker: TestWorker;
}

/** The modules of the gate's app, for a second app or a worker of its own. */
export async function portalModules(now: () => Date): Promise<ModuleRegistration[]> {
  const index = await loadOperational();
  const operational = index.createOperationalModule(portFakes());
  return [
    createIdentityModule({ clock: now, requireArchivedWork: providesArchivedWork(operational), provideCeoReentry: requiresCeoReentry(operational) }),
    tenantModule,
    index.createOperationalModule(portFakes()),
    createPortalModule(),
  ];
}

export async function portalGate(h: Harness, options: Omit<IdentityAppOptions, 'modules'> = {}): Promise<PortalGate> {
  const built = await operationalApp(h, { ...options, extraModules: [createPortalModule(), portalProbe] });
  const worker = await h.createTestWorker({ modules: await portalModules(built.clock.now), emailTransport: built.email.transport });
  return { ...built, h, worker };
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

export interface PortalSent {
  readonly token?: string;
  readonly cookie?: string;
  /** `null`: no header. Default: the configured origin. */
  readonly origin?: string | null;
  readonly body?: unknown;
}

export function portal(gate: PortalGate, method: 'get' | 'post' | 'put' | 'patch', path: string, sent: PortalSent = {}): Test {
  const test = request(gate.app)[method](`${PORTAL}${path}`);
  if (sent.origin !== null) test.set('Origin', sent.origin ?? TEST_APP_ORIGIN);
  if (sent.token !== undefined) test.set('Authorization', `Bearer ${sent.token}`);
  if (sent.cookie !== undefined) test.set('Cookie', `${COOKIE}=${sent.cookie}`);
  return sent.body === undefined ? test : test.send(sent.body as object);
}

/** The cheapest authenticated portal request: what the platform says of the token. */
export const who = (gate: PortalGate, token?: string): Test => portal(gate, 'get', '/__who/who', { ...(token === undefined ? {} : { token }) });

export function staff(gate: PortalGate, method: 'get' | 'post' | 'put' | 'patch', path: string, token?: string, body?: unknown): Test {
  const test = request(gate.app)[method](`${STAFF}${path}`).set('Origin', TEST_APP_ORIGIN);
  if (token !== undefined) test.set('Authorization', `Bearer ${token}`);
  return body === undefined ? test : test.send(body as object);
}

/** `Set-Cookie`'s value of the portal refresh cookie, and the whole header. */
export function cookieOf(res: Response): { value: string; header: string } {
  const all = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const header = all.find((c) => c.startsWith(`${COOKIE}=`));
  if (header === undefined) throw new Error('gate: the answer sets no portal refresh cookie');
  const value = header.slice(COOKIE.length + 1).split(';')[0]!;
  if (value !== '') forbidInLogs(value.split('.').pop()!);
  return { value, header };
}

export function expectCode(res: Response, status: number, code: string, label = ''): void {
  expect([res.status, res.body?.error?.code], label).toEqual([status, code]);
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

type LinkMessage = Extract<OutgoingEmail, { link: string }>;

/** The portal's own messages to an address: a staff address may be shared, and staff links go there too. */
export const portalMails = (email: RecordingEmail, to: string): LinkMessage[] =>
  email.sent.filter((m): m is LinkMessage => m.to === to && (m.kind === 'portal_invitation' || m.kind === 'portal_reset'));

export function tokenIn(message: LinkMessage): string {
  const token = message.link.split('#token=')[1];
  if (token === undefined) throw new Error('gate: the link holds no token');
  return decodeURIComponent(token);
}

export function lastPortalToken(email: RecordingEmail, to: string): string {
  const found = portalMails(email, to).at(-1);
  if (found === undefined) throw new Error('gate: no portal link was sent to that address');
  return tokenIn(found);
}

/** The one link per 5 minutes of an address, passed: the counter's clock is moved, not reset. */
export async function ageLinks(h: Harness, address: string): Promise<void> {
  await h.ownerQuery(
    `UPDATE portal.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second'
      WHERE address_hash = sha256(convert_to($1, 'UTF8')) AND purpose IN ('reset', 'invitation')`,
    [address],
  );
}

// ---------------------------------------------------------------------------
// Clients and accounts
// ---------------------------------------------------------------------------

export function freshAddress(label = 'acct'): string {
  const value = `${marker(label).toLowerCase()}@gate.example.invalid`;
  forbidInLogs(value);
  return value;
}

export interface SmallClient {
  readonly companyId: string;
  readonly clientId: string;
  readonly siteId: string;
  readonly ceo: SeededUser;
}

/** A client of its own with one site, so that a test may switch it off without touching another test's. */
export async function newClient(h: Harness, companyId: string, ceo: SeededUser, pmId: string | null = null): Promise<SmallClient> {
  const clientId = randomUUID();
  const siteId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.clients (company_id, client_id, name, billing_address, payment_terms_days, created_by) VALUES ($1, $2, $3, 'x', 30, $4)`,
    [companyId, clientId, marker('cl'), ceo.userId],
  );
  await h.ownerQuery(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, created_by)
     VALUES ($1, $2, $3, $4, 'Gate Street 1', 'Gateford', 'GA1 1TE', 'GB', 'office', $5, $6)`,
    [companyId, siteId, clientId, marker('site'), pmId, ceo.userId],
  );
  return { companyId, clientId, siteId, ceo };
}

export const ceoToken = async (h: Harness, ceo: SeededUser): Promise<string> => (await signInAs(h, ceo)).accessToken;

export interface Account extends SmallClient {
  readonly accountId: string;
  readonly email: string;
  readonly contactName: string;
}

export function provision(gate: PortalGate, token: string | undefined, client: { clientId: string }, email: string, more: Record<string, unknown> = {}): Test {
  return staff(gate, 'post', '/client-portal/accounts', token, { clientId: client.clientId, email, contactName: 'Gate Contact', allSites: true, ...more });
}

/** Provisioned through the CEO's route and left `invited`, with the invitation sent. */
export async function invite(gate: PortalGate, client: SmallClient, options: { email?: string; contactName?: string } = {}): Promise<Account> {
  const email = options.email ?? freshAddress();
  const contactName = options.contactName ?? marker('contact');
  forbidInLogs(contactName);
  const res = await provision(gate, await ceoToken(gate.h, client.ceo), client, email, { contactName });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await deliver(gate.h, gate.worker, client.companyId);
  return { ...client, accountId: res.body.data.accountId as string, email, contactName };
}

export async function setPassword(gate: PortalGate, token: string, password: string = PASSWORD): Promise<Response> {
  return portal(gate, 'post', '/auth/password', { body: { token, password } });
}

/** `invite`, then the link used: the account is `active` with `PASSWORD`. */
export async function activate(gate: PortalGate, client: SmallClient, options: { email?: string; contactName?: string } = {}): Promise<Account> {
  const account = await invite(gate, client, options);
  const res = await setPassword(gate, lastPortalToken(gate.email, account.email));
  expect(res.status, JSON.stringify(res.body)).toBe(204);
  return account;
}

export const login = (gate: PortalGate, email: string, password: string = PASSWORD): Test =>
  portal(gate, 'post', '/auth/login', { body: { email, password } });

export interface PortalSession {
  readonly accessToken: string;
  readonly cookie: string;
}

export async function signInPortal(gate: PortalGate, account: { email: string }, password: string = PASSWORD): Promise<PortalSession> {
  const res = await login(gate, account.email, password);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const accessToken = res.body.data.accessToken as string;
  forbidInLogs(accessToken);
  return { accessToken, cookie: cookieOf(res).value };
}

export const refresh = (gate: PortalGate, cookie: string): Test => portal(gate, 'post', '/auth/refresh', { cookie });

/** The accounts of the whole fixture: X's address is also a member of staff's. */
export async function portalAccounts(gate: PortalGate, f: Fixture): Promise<Record<'x' | 'y' | 'other', Account>> {
  const of = (c: FixtureClient, ceo: SeededUser): SmallClient => ({ companyId: c.companyId, clientId: c.clientId, siteId: c.sites[0].siteId, ceo });
  return {
    x: await activate(gate, of(f.x, f.users.ceo), { email: f.sharedAddress }),
    y: await activate(gate, of(f.y, f.users.ceo)),
    other: await activate(gate, of(f.other, f.otherUsers.ceo)),
  };
}

export const setClientStatus = async (gate: PortalGate, client: SmallClient, status: 'active' | 'inactive'): Promise<void> => {
  const res = await staff(gate, 'post', `/clients/${client.clientId}/status`, await ceoToken(gate.h, client.ceo), { status });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};

/** Audit entries and events of a company about one source, or all, as text to search. */
export async function trail(h: Harness, companyId: string): Promise<{ audit: Array<Record<string, unknown>>; events: Array<Record<string, unknown>> }> {
  const audit = (await h.ownerQuery(`SELECT entry_type, actor_id, actor_role, source_object_type, source_object_id, client_id, job_id, site_id, previous_value, new_value, metadata FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no`, [companyId])).rows;
  const events = (await h.ownerQuery(`SELECT event_type, actor_id, source_object_type, source_object_id, payload, status FROM intelligence.event_outbox WHERE company_id = $1 ORDER BY created_at, event_type`, [companyId])).rows;
  return { audit, events };
}

/** Everything a refused command or a repeat could write, of one company. */
export async function portalState(h: Harness, companyId: string): Promise<Record<string, unknown[]>> {
  const rows = async (sql: string): Promise<unknown[]> => (await h.ownerQuery<{ row: string }>(sql, [companyId])).rows.map((r) => r.row);
  const table = (name: string) => rows(`SELECT t::text AS row FROM ${name} t WHERE company_id = $1 ORDER BY 1`);
  return {
    accounts: await table('portal.accounts'),
    sites: await table('portal.account_sites'),
    credentials: await table('portal.credentials'),
    tokens: await table('portal.password_tokens'),
    sessions: await table('portal.sessions'),
    refreshTokens: await table('portal.refresh_tokens'),
    requests: await table('portal.client_requests'),
    audit: await table('audit.audit_entries'),
    events: await rows(`SELECT event_id::text AS row FROM intelligence.event_outbox WHERE company_id = $1 ORDER BY 1`),
  };
}

/** A company of its own with a CEO and one client, for the rows that change a company. */
export async function ownCompany(h: Harness): Promise<SmallClient> {
  const companyId = await freshCompany(h, { users: false });
  return newClient(h, companyId, await seedUser(h, { companyId, role: 'ceo' }));
}

export async function setCompanyStatus(h: Harness, companyId: string, status: 'active' | 'suspended' | 'terminated'): Promise<void> {
  await h.ownerQuery(
    `UPDATE tenant.companies SET status = $2, lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp(),
            terminated_at = CASE WHEN $2 = 'terminated' THEN clock_timestamp() END
      WHERE company_id = $1`,
    [companyId, status],
  );
}

/**
 * Holds the account's row, starts `request`, waits until a backend is stopped by the lock, runs `change` in the holding
 * transaction and commits: the request must see the change after it gets the lock.
 */
export async function acrossAccountLock(h: Harness, accountId: string, request: () => Test, change: string): Promise<Response> {
  return h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    let held = true;
    try {
      await client.query('SELECT 1 FROM portal.accounts WHERE account_id = $1 FOR UPDATE', [accountId]);
      const answer = start(request());
      await pollUntil(
        async () =>
          (await h.ownerQuery(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount !== 0,
        { label: 'a request waiting for the account' },
      );
      await client.query(change, [accountId]);
      await client.query('COMMIT');
      held = false;
      return await answer;
    } finally {
      if (held) await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

export interface MountedRoute {
  readonly method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** The full path, parameters as written. */
  readonly path: string;
}

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };

function routesOf(stack: Layer[], out: Array<{ method: string; path: string }> = []) {
  for (const layer of stack) {
    if (layer.route) for (const method of Object.keys(layer.route.methods)) out.push({ method, path: layer.route.path });
    else if (layer.handle?.stack) routesOf(layer.handle.stack, out);
  }
  return out;
}

/** Every route the gate app's registry holds: those behind a token by surface, and the public ones. */
export async function mountedRoutes(h: Harness): Promise<{ api: MountedRoute[]; portal: MountedRoute[]; public: Array<MountedRoute & { surface: string }> }> {
  // Every module of the product, so that a row about every route means every route.
  const { registries } = await h.buildApp({ modules: [...(await appModules()), createPortalModule(), portalProbe] });
  const found = registries as unknown as {
    apiRouters: Array<{ namespace: string; router: { stack: Layer[] } }>;
    portalRouters: Array<{ namespace: string; router: { stack: Layer[] } }>;
    publicRoutes: Array<{ surface: 'api' | 'portal'; method: string; path: string }>;
  };
  const mounted = (root: string, list: Array<{ namespace: string; router: { stack: Layer[] } }>): MountedRoute[] =>
    list.flatMap((m) =>
      routesOf(m.router.stack).map((r) => ({ method: r.method as MountedRoute['method'], path: `${root}${m.namespace}${r.path === '/' ? '' : r.path}` })),
    );
  return {
    api: mounted(STAFF, found.apiRouters),
    portal: mounted(PORTAL, found.portalRouters),
    public: found.publicRoutes.map((r) => ({ surface: r.surface, method: r.method.toLowerCase() as MountedRoute['method'], path: `${r.surface === 'api' ? STAFF : PORTAL}${r.path}` })),
  };
}

/** A route's path with an id that names nothing in place of each parameter. */
export const withIds = (path: string): string => path.replace(/:[A-Za-z]+/g, () => randomUUID());
