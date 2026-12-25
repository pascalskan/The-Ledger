/** G1-25: the CEO cannot change lifecycle, plan or demo flag over HTTP (spec 9.6). */
import request from 'supertest';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { apiEnv } from '../../support/test-env.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { forbiddenBodies } from '../../support/phase1/forbidden-bodies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { companyState, written } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  app = (await h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules: [...h.kit.modules, tenantModule] })).app;
});

afterAll(async () => {
  await h?.close();
});

const bearer = (companyId: string): string =>
  `Bearer ${platformToken({ userId: h.ids.userU1, companyId, role: 'ceo', email: syntheticEmail('g1-lifecycle') })}`;

describe('G1-25 the CEO cannot change lifecycle, plan or demo flag over HTTP', () => {
  it('G1-25: FB-1 … FB-9 are 400, name only allowlisted paths, and change nothing', async () => {
    const a = await freshCompany(h);
    const b = await freshCompany(h);
    const text = marker('patch');
    const bodies = forbiddenBodies({ companyB: b, marker: text }).filter((fb) => /^FB-[1-9]$/.test(fb.id));
    expect(bodies.map((fb) => fb.id)).toEqual(['FB-1', 'FB-2', 'FB-3', 'FB-4', 'FB-5', 'FB-6', 'FB-7', 'FB-8', 'FB-9']);
    const before = [await companyState(h, a), await companyState(h, b), await written(h)];
    const allowed = ['legalName', 'address', 'contactEmail', 'contactPhone', 'website', 'body'];
    for (const fb of bodies) {
      const res = await request(app)
        .patch('/api/v1/tenant/configuration')
        .set({ Authorization: bearer(a), 'X-Company-Id': b, 'Idempotency-Key': 'gate-g1-25', 'Content-Type': 'application/json' })
        .send(fb.body);
      expect([fb.id, res.status, res.body?.error?.code]).toEqual([fb.id, 400, 'VALIDATION_ERROR']);
      const details = (res.body.error.details ?? {}) as Record<string, string[]>;
      const messages = Object.values(details).flat();
      // each is an unknown key, so only `body` is named (spec 6.3), with that message
      expect([fb.id, details]).toEqual([fb.id, { body: ['The request contains a field that is not allowed.'] }]);
      expect(Object.keys(details).every((k) => allowed.includes(k))).toBe(true);
      expect(messages.length).toBeLessThanOrEqual(10);
      expect(Object.keys(details).length).toBeLessThanOrEqual(10);
      expect(messages.every((m) => typeof m === 'string' && m.length <= 120)).toBe(true);
      // Zod's own wording.
      expect(messages.filter((m) => /unrecognized|expected .* received|invalid (input|type|key)|^required$/i.test(m))).toEqual([]);
      const body = JSON.stringify(res.body);
      expect([text, b, 'gate_plan_alt', 'suspended', 'terminated'].filter((v) => body.includes(v))).toEqual([]);
    }
    expect([await companyState(h, a), await companyState(h, b), await written(h)]).toEqual(before);

    // and the headers have no effect on a request that does succeed: both apply to A, though the key is repeated
    const theirs = await companyState(h, b);
    for (const address of ['Gate first address', 'Gate second address']) {
      const res = await request(app)
        .patch('/api/v1/tenant/configuration')
        .set({ Authorization: bearer(a), 'X-Company-Id': b, 'Idempotency-Key': 'gate-g1-25' })
        .send({ address });
      expect([res.status, res.body.data?.companyId, res.body.data?.address]).toEqual([200, a, address]);
    }
    expect((await companyState(h, a)).audit.length).toBe(2);
    expect(await companyState(h, b)).toEqual(theirs);
  });
});
