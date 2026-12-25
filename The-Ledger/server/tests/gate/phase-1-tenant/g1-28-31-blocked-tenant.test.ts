/** G1-28 … G1-31: an inactive tenant cannot be used (spec 9.7; INV-7, PA-02). Fresh companies, never A. */
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { LONG_ROUTE_SEGMENT } from '../../support/probe-modules.ts';
import { companyTokens, ensureGatePlans, type CompanyTokens } from '../../support/companies.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { CONFIGURATION, CONTEXT_PROBE, expectClosed, get, PORTAL_PROBE, tenantApp } from '../../support/phase1/tenant-app.ts';
import { companyState, written } from '../../support/phase1/tenant-db.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  app = await tenantApp(h, 0);
});

afterAll(async () => {
  await h?.close();
});

type Method = 'get' | 'post' | 'patch';
/** Every probe route behind the token, and the two configuration routes. The public login route is not gated (5.6). */
const ROUTES: ReadonlyArray<readonly [Method, string, object?]> = [
  ['get', CONTEXT_PROBE],
  ['post', '/api/v1/__probe/validate', { kind: 'alpha' }],
  ['post', '/api/v1/__probe/bad-query', { value: 'x' }],
  ['post', '/api/v1/__probe/bad-insert', { value: 'x' }],
  ['post', '/api/v1/__probe/throws', {}],
  ['post', '/api/v1/__probe/log-23505', { value: 'x' }],
  ['get', '/api/v1/__probe/items/00000000-0000-4000-8000-000000000000'],
  ['get', '/api/v1/__probe/logs'],
  ['get', `/api/v1/__probe${LONG_ROUTE_SEGMENT}`],
  ['get', '/api/v1/__probe/deferred-context'],
  ['get', '/api/v1/__probe/db'],
  ['get', '/api/v1/__probe/capture'],
  ['post', '/api/v1/__probe/echo', {}],
  ['get', '/api/v1/__alpha/ping'],
  ['post', '/api/v1/__alpha/port', { id: '00000000-0000-4000-8000-000000000001', jobId: '00000000-0000-4000-8000-000000000002' }],
  ['post', '/api/v1/__alpha/commit', { id: '00000000-0000-4000-8000-000000000003' }],
  ['get', '/api/v1/__beta/x'],
  ['get', CONFIGURATION],
  ['patch', CONFIGURATION, { legalName: 'Blocked Ltd' }],
];

const state = async () => ({
  ...(await written(h)),
  probe: (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM gate_test.probe_state')).rows[0]!.n,
});
const tokensOf = (t: CompanyTokens) => [t.ceo(), t.pm(), t.worker()];

describe.each([
  ['G1-28', 'suspend', 'TENANT_SUSPENDED'],
  ['G1-29', 'terminate', 'TENANT_TERMINATED'],
] as const)('%s an inactive tenant cannot be used', (id, command, code) => {
  it(`${id}: tokens minted before and after are refused on every route, and nothing runs or is written`, async () => {
    const companyId = await freshCompany(h);
    const otherId = await freshCompany(h);
    const other = companyTokens(otherId);
    const tokens = companyTokens(companyId);
    const before = tokensOf(tokens);
    expect((await get(app, CONTEXT_PROBE, before[0]!)).status).toBe(200); // the token is good while active
    await lifecycle(command, companyId);
    h.kit.reset();
    const counts = await state();
    const rows = [await companyState(h, companyId), await companyState(h, otherId)]; // an UPDATE leaves counts alone
    for (const token of [...before, ...tokensOf(tokens)]) {
      for (const [method, path, body] of ROUTES) {
        const res = await request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
        expect([method, path, res.status, res.body?.error?.code]).toEqual([method, path, 403, code]);
        expectClosed(res, code);
      }
    }
    expect([...h.kit.handlerRuns.entries()]).toEqual([]);
    expect(await state()).toEqual(counts);
    expect([await companyState(h, companyId), await companyState(h, otherId)]).toEqual(rows);
    for (const token of tokensOf(other)) expect((await get(app, CONTEXT_PROBE, token)).status).toBe(200);
    expect((await get(app, CONFIGURATION, other.ceo())).status).toBe(200);
  });
});

describe('G1-30 reactivation restores service', () => {
  it('G1-30: the same old token works again, and no other tenant was affected', async () => {
    const companyId = await freshCompany(h);
    const token = companyTokens(companyId).ceo();
    const other = companyTokens(await freshCompany(h)).ceo();
    await lifecycle('suspend', companyId);
    expectClosed(await get(app, CONFIGURATION, token), 'TENANT_SUSPENDED');
    expect((await get(app, CONFIGURATION, other)).status).toBe(200);
    await lifecycle('reactivate', companyId);
    expect((await get(app, CONFIGURATION, token)).status).toBe(200);
    expect((await get(app, CONTEXT_PROBE, token)).status).toBe(200);
    expect((await get(app, CONFIGURATION, other)).status).toBe(200);
  });
});

describe('G1-31 the same rule on /portal/v1', () => {
  it.each([
    ['suspend', 'TENANT_SUSPENDED'],
    ['terminate', 'TENANT_TERMINATED'],
  ] as const)('G1-31: after %s', async (command, code) => {
    const companyId = await freshCompany(h);
    const tokens = companyTokens(companyId);
    expect((await get(app, PORTAL_PROBE, tokens.portal())).status).toBe(200); // control
    await lifecycle(command, companyId);
    h.kit.reset();
    expectClosed(await get(app, PORTAL_PROBE, tokens.portal()), code);
    for (const res of [await get(app, PORTAL_PROBE, tokens.ceo()), await get(app, CONTEXT_PROBE, tokens.portal())]) {
      expect([res.status, res.body.error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    }
    expect([...h.kit.handlerRuns.entries()]).toEqual([]);
  });
});
