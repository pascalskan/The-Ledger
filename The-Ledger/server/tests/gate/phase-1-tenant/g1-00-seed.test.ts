/** Smoke test for `seedCompany` and the company fixtures (job D1; not a spec row): they work, and they can fail. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPlatformToken, verifyPortalToken } from '../../../platform/testing/index.ts';
import { companyTokens, ensureGatePlans, seedCompany, seedSharedCompanies } from '../../support/companies.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { gateIds } from '../../support/ids.ts';

let h: Harness;
// A set of the file's own, as G0-20 to G0-26 takes one: the fixture step must seed it too.
const own = gateIds();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

afterAll(async () => {
  await h?.close();
});

const rows = async (id: string): Promise<unknown> =>
  (await h.ownerQuery(
    `SELECT c.status, c.is_demo, p.code, f.legal_name, f.default_currency,
            (SELECT count(*)::int FROM audit.audit_entries a WHERE a.company_id = c.company_id) AS audit,
            (SELECT count(*)::int FROM intelligence.event_outbox o WHERE o.company_id = c.company_id) AS outbox
       FROM tenant.companies c
       JOIN tenant.subscriptions s USING (company_id) JOIN tenant.plans p USING (plan_id)
       JOIN tenant.configurations f USING (company_id)
      WHERE c.company_id = $1`,
    [id],
  )).rows;

describe('D1 harness: seedCompany', () => {
  it('D1-HARNESS: the fixture step left A and B real and D a demo, with no audit entry or event, and runs again', async () => {
    await seedSharedCompanies(h);
    const expected = (demo: boolean, name: string) => [{ status: 'active', is_demo: demo, code: 'standard', legal_name: name, default_currency: 'GBP', audit: 0, outbox: 0 }];
    expect(await rows(h.ids.companyA)).toEqual(expected(false, 'Gate Company A'));
    expect(await rows(h.ids.companyB)).toEqual(expected(false, 'Gate Company B'));
    expect(await rows(h.ids.companyD)).toEqual(expected(true, 'Gate Demo Company D'));
    expect(await rows(own.companyA)).toEqual(expected(false, 'Gate Company A'));
  });

  it('D1-HARNESS: a company that is not active, or differs, fails loudly', async () => {
    await ensureGatePlans(h);
    await ensureGatePlans(h);
    const id = await seedCompany(h, { name: 'Gate Own Ltd', plan: 'gate_plan_alt' });
    await expect(seedCompany(h, { id, name: 'Gate Own Ltd', isDemo: true })).rejects.toThrow(/is_demo = false/);
    await expect(seedCompany(h, { id, name: 'Gate Own Ltd', plan: 'standard' })).rejects.toThrow(/on plan "gate_plan_alt"/);
    await h.ownerQuery(
      `UPDATE tenant.companies SET status = 'suspended', lifecycle_version = 2, status_changed_at = clock_timestamp() WHERE company_id = $1`,
      [id],
    );
    await expect(seedCompany(h, { id, name: 'Gate Own Ltd' })).rejects.toThrow(/suspended, not active/);
  });

  it('D1-HARNESS: an unknown plan fails and leaves no company behind', async () => {
    const id = randomUUID();
    await expect(seedCompany(h, { id, name: 'Gate Nowhere Ltd', plan: 'gate_plan_nowhere' })).rejects.toThrow(/no plan/);
    expect((await h.ownerQuery('SELECT 1 FROM tenant.companies WHERE company_id = $1', [id])).rowCount).toBe(0);
  });

  it('D1-HARNESS: the token factories sign tokens the platform accepts, for that company', async () => {
    const tokens = companyTokens(h.ids.companyD);
    for (const role of ['ceo', 'pm', 'worker'] as const) {
      const claims = await verifyPlatformToken(tokens[role](), h.auth.platform);
      expect([claims.company_id, claims.role]).toEqual([h.ids.companyD, role]);
    }
    expect((await verifyPortalToken(tokens.portal(), h.auth.portal)).company_id).toBe(h.ids.companyD);
  });
});
