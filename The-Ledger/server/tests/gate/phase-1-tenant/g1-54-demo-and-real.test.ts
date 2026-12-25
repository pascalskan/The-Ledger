/** G1-54, and the HTTP case of G1-52 (spec 9.8; invariant 24). */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTenantConfiguration, getTenantContext } from '../../../modules/tenant/index.ts';
import { tenantWhere } from '../../../platform/index.ts';
import type { UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { probeState } from '../../support/gate-tables.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { CONFIGURATION, distinctCompany, expectedData, expectValidation, get, patchBody, snapshot, tenantBuilt, type Distinct } from '../../support/phase1/tenant-app.ts';
import { companyState } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let app: Express;
let runner: UnitOfWorkRunner;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  ({ app, runner } = await tenantBuilt(h));
});

afterAll(async () => {
  await h?.close();
});

describe('G1-52 over HTTP', () => {
  // The CEO's direct use-case call is G1-23 ("a CEO calling change-plan").
  it('G1-52: the CEO cannot change the plan by PATCH', async () => {
    const id = await freshCompany(h);
    const before = await snapshot(h, id);
    expectValidation(await patchBody(app, companyTokens(id).ceo(), { planCode: 'gate_plan_alt' }), 'gate_plan_alt');
    expect(await snapshot(h, id)).toEqual(before);
  });
});

describe('G1-54 a demo company and a real one', () => {
  it('G1-54: each CEO, context, audit entry and event sees and names only its own', async () => {
    const real = await distinctCompany(h, 'real');
    const demo = await distinctCompany(h, 'demo', { isDemo: true, currency: 'EUR', plan: 'gate_plan_alt' });
    const probes = new Map([real, demo].map((c) => [c.id, randomUUID()]));
    for (const c of [real, demo]) await h.ownerQuery('INSERT INTO gate_test.probe_state (id, company_id, value) VALUES ($1, $2, $3)', [probes.get(c.id), c.id, c.values.legalName]);
    const both: Array<[Distinct, Distinct]> = [[real, demo], [demo, real]];
    for (const [own, other] of both) {
      const token = companyTokens(own.id).ceo();
      const read = await get(app, CONFIGURATION, token);
      expect(read.body).toEqual({ data: expectedData(own) });
      const changed = await patchBody(app, token, { address: marker('moved') });
      expect(changed.status).toBe(200);
      expect(changed.body.data.isDemo).toBe(own.isDemo);

      // The repository read cannot be imported (rule 2): UC-07 and getTenantContext in this company's unit stand for it.
      const loose = [getTenantContext, getTenantConfiguration] as unknown as Array<(...args: unknown[]) => Promise<unknown>>;
      const seen = await runner.run('tenant', h.userContext({ companyId: own.id, role: 'ceo' }), async (uow) => [await loose[0]!(uow, other.id), await loose[1]!(uow, other.id)]);
      expect(seen[0]).toMatchObject({ companyId: own.id, isDemo: own.isDemo });
      // a repository read in this unit: its own probe row, and not the other's even when asked for by id
      const found = await runner.run('tenant', h.userContext({ companyId: own.id, role: 'ceo' }), async (uow) =>
        Promise.all(
          [own, other].map((c) => uow.tx.select().from(probeState).where(tenantWhere(probeState, uow.context, eq(probeState.id, probes.get(c.id)!)))),
        ),
      );
      expect(found.map((rows) => rows.map((row) => row.value))).toEqual([[own.values.legalName], []]);
      const text = JSON.stringify([read.body, changed.body, seen]);
      expect(text).toContain(own.values.legalName);
      expect([other.id, ...Object.values(other.values)].filter((v) => text.includes(v))).toEqual([]);
    }
    for (const [own, other] of both) {
      const state = await companyState(h, own.id);
      expect([state.audit.length, state.outbox.length]).toEqual([1, 1]);
      const text = JSON.stringify([state.audit, state.outbox]);
      expect([other.id, ...Object.values(other.values)].filter((v) => text.includes(v))).toEqual([]);
    }
  });
});
