/** G1-18: there is no HTTP surface for the lifecycle (spec 9.5; D-15). */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { Express } from 'express';
import type { ModuleDeps } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { seededUserId, syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { companyState, written } from '../../support/phase1/tenant-db.ts';
import { tenantBuilt } from '../../support/phase1/tenant-app.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  ({ app } = await tenantBuilt(h));
});

afterAll(async () => {
  await h?.close();
});

describe('G1-18 there is no HTTP surface for the lifecycle', () => {
  const PATHS = ['', '/', '/provision', '/suspend', '/reactivate', '/terminate', '/plan', '/companies', '/configuration/status'].map((p) => `/api/v1/tenant${p}`)
    .concat('/api/v1/tenants', '/api/v1/admin/tenants');
  const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

  it.each(['ceo', 'pm', 'worker'] as const)('G1-18: %s gets 404 NOT_FOUND everywhere, and nothing changes', async (role) => {
    const companyId = await freshCompany(h);
    const auth = `Bearer ${platformToken({ userId: seededUserId(companyId, role), companyId, role, email: syntheticEmail(`g1-18-${role}`) })}`;
    const before = await written(h);
    const state = await companyState(h, companyId);
    const calls = PATHS.flatMap((path) => METHODS.map((method) => [method, path] as const)).concat(
      (['post', 'put', 'delete'] as const).map((method) => [method, '/api/v1/tenant/configuration'] as const),
    );
    for (const [method, path] of calls) {
      const res = await request(app)[method](path).set('Authorization', auth).send({ status: 'suspended' });
      expect([method, path, res.status, res.body?.error?.code]).toEqual([method, path, 404, 'NOT_FOUND']);
      expect(res.body).toEqual({ error: expect.objectContaining({ code: 'NOT_FOUND', message: expect.any(String) }) });
    }
    expect(await written(h)).toEqual(before);
    expect(await companyState(h, companyId)).toEqual(state);
  });

  it('G1-18: the registration is one router at /tenant with GET and PATCH /configuration, and nothing else', () => {
    expect(Object.keys(tenantModule.apiRouters ?? {})).toEqual(['/tenant']);
    expect(tenantModule.publicRoutes ?? []).toEqual([]);
    expect(tenantModule.portalRouters ?? {}).toEqual({});
    expect(tenantModule.subscribers).toBeUndefined();
    // The factory fetches the authority port; no route is called here.
    const router = tenantModule.apiRouters!['/tenant']!({ ports: { get: () => ({}) } } as unknown as ModuleDeps) as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
    const routes = router.stack.flatMap((layer) => (layer.route ? Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${layer.route!.path}`) : []));
    expect(routes.sort()).toEqual(['GET /configuration', 'PATCH /configuration']);
    // A mounted sub-router would hide routes from the list above.
    expect(router.stack.filter((layer) => !layer.route && (layer as { name?: string }).name === 'router')).toEqual([]);
  });

  it('G1-18 (control): the two routes exist for a CEO', async () => {
    const companyId = await freshCompany(h);
    const auth = `Bearer ${platformToken({ userId: seededUserId(companyId, 'ceo'), companyId, role: 'ceo', email: syntheticEmail('g1-18-control') })}`;
    expect((await request(app).get('/api/v1/tenant/configuration').set('Authorization', auth)).status).toBe(200);
  });
});
