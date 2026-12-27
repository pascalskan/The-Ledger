/** G1-40, G1-41, G1-44 and G1-46: reading and changing one's own configuration (spec 9.8, 5.3, 6). */
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTenantConfiguration } from '../../../modules/tenant/index.ts';
import type { UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import { updateTenantConfiguration } from '../../../modules/tenant/index.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { seededUserId, syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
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

const ceo = (companyId: string, userId: string = seededUserId(companyId, 'ceo')) => platformToken({ userId, companyId, role: 'ceo', email: syntheticEmail('g1-config') });

/** Two companies that differ in every field. */
const pair = async (): Promise<[Distinct, Distinct]> => [
  await distinctCompany(h, 'alpha'),
  await distinctCompany(h, 'bravo', { isDemo: true, currency: 'EUR', plan: 'gate_plan_alt' }),
];

const valuesOf = (c: Distinct): string[] => [c.id, ...Object.values(c.values)];
const holds = (text: string, c: Distinct) => valuesOf(c).flatMap((v, i) => (text.includes(v) ? [i] : []));

describe('G1-40 UC-07', () => {
  it('G1-40: exactly the fields of 6.2, the caller company only, with the Phase 0 headers', async () => {
    const [a, b] = await pair();
    const res = await get(app, CONFIGURATION, companyTokens(a.id).ceo());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: expectedData(a) });
    const stored = (await companyState(h, a.id)).configuration!.updated_at;
    expect(Date.parse(res.body.data.updatedAt)).toBe(Math.floor(Date.parse(stored)));
    expect(holds(JSON.stringify(res.body), b)).toEqual([]);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('G1-41 UC-06, the happy path', () => {
  it('G1-41: two fields change; one audit entry holds them, one event names them', async () => {
    const a = await distinctCompany(h, 'alpha');
    const userId = seededUserId(a.id, 'ceo');
    const changes = { address: marker('new-address'), website: `https://example.invalid/${marker('new-web')}` };
    const before = await snapshot(h, a.id);
    const res = await patchBody(app, ceo(a.id, userId), changes);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: expectedData(a, changes) });
    const after = await companyState(h, a.id);
    expect(after.configuration).toMatchObject({ address: changes.address, website: changes.website, legal_name: a.values.legalName, updated_by: userId });
    expect(Date.parse(after.configuration!.updated_at)).toBeGreaterThan(Date.parse(before.companies[0]!.configuration!.updated_at));
    expect((await snapshot(h, a.id)).counts).toEqual({ ...before.counts, audit: before.counts.audit! + 1, outbox: before.counts.outbox! + 1 });

    expect(after.audit.length).toBe(1);
    const audit = after.audit[0]!;
    expect(audit).toMatchObject({
      entry_type: 'tenant_configuration_updated', source_object_type: 'TenantConfiguration', source_object_id: a.id, actor_id: userId, actor_role: 'ceo',
      destination_object_type: null, job_id: null, site_id: null, client_id: null, external_reference: null, causation_event_id: null,
    });
    expect(audit.previous_value).toEqual({ address: a.values.address, website: a.values.website });
    expect(audit.new_value).toEqual(changes);
    expect(Object.keys(audit.metadata).sort()).toEqual(['changedFields', 'requestId']);
    expect([...audit.metadata.changedFields].sort()).toEqual(['address', 'website']);

    expect(after.outbox.length).toBe(1);
    const event = after.outbox[0]!;
    expect(event).toMatchObject({ event_type: 'TenantConfigurationUpdated', source_module: 'tenant', source_object_type: 'TenantConfiguration', source_object_id: a.id, actor_id: userId, job_id: null });
    expect(Object.keys(event.payload).sort()).toEqual(['changedFields', 'companyId']);
    expect([event.payload.companyId, [...event.payload.changedFields].sort()]).toEqual([a.id, ['address', 'website']]);
    const eventText = JSON.stringify(event);
    expect([changes.address, changes.website, a.values.address, a.values.website].filter((v) => eventText.includes(v))).toEqual([]);
  });
});

describe('G1-44 the wrong tenant', () => {
  it('G1-44: a company id in the body, query, path or header has no effect; B stays as it was and never shows', async () => {
    const [a, b] = await pair();
    const token = companyTokens(a.id).ceo();
    const before = await snapshot(h, a.id, b.id);
    const seen: string[] = [];
    h.logs.clear();

    for (const body of [{ companyId: b.id }, { companyId: b.id, legalName: 'Taken Ltd' }, { company_id: b.id, address: 'x' }]) {
      const res = await patchBody(app, token, body);
      expectValidation(res, b.id);
      seen.push(JSON.stringify(res.body));
    }
    const read = await request(app).get(`${CONFIGURATION}?companyId=${b.id}`).set({ Authorization: `Bearer ${token}`, 'X-Company-Id': b.id });
    expect(read.body).toEqual({ data: expectedData(a) });
    seen.push(JSON.stringify(read.body));
    for (const method of ['get', 'patch'] as const) {
      const res = await request(app)[method](`${CONFIGURATION}/${b.id}`).set('Authorization', `Bearer ${token}`).send({ legalName: 'Taken Ltd' });
      expect([res.status, res.body.error?.code]).toEqual([404, 'NOT_FOUND']);
      seen.push(JSON.stringify(res.body));
    }
    expect(await snapshot(h, a.id, b.id)).toEqual(before);

    const changed = await request(app)
      .patch(`${CONFIGURATION}?companyId=${b.id}`)
      .set({ Authorization: `Bearer ${token}`, 'X-Company-Id': b.id })
      .send({ address: 'Only A moves' });
    expect(changed.body).toEqual({ data: expectedData(a, { address: 'Only A moves' }) });
    expect((await companyState(h, b.id))).toEqual(before.companies[1]);
    seen.push(JSON.stringify(changed.body));
    expect(seen.flatMap((text, i) => (holds(text, b).length > 0 ? [i] : []))).toEqual([]);
    expect(h.logs.everything().length).toBeGreaterThan(0);
    expect(h.logs.everything().flatMap((line, i) => (holds(line, b).length > 0 ? [i] : []))).toEqual([]);
  });

  it("G1-44: replaying B's PATCH body with A's token changes A only", async () => {
    const [a, b] = await pair();
    const body = { legalName: marker('replayed') };
    expect((await patchBody(app, companyTokens(b.id).ceo(), body)).status).toBe(200);
    const theirs = await companyState(h, b.id);
    const res = await patchBody(app, companyTokens(a.id).ceo(), body);
    expect(res.body).toEqual({ data: expectedData(a, body) });
    expect(await companyState(h, b.id)).toEqual(theirs);
  });

  // The repository itself cannot be imported by a gate test (rule 2), so the read is UC-07, run in A's unit.
  it("G1-44: the read with A's context returns A even when B has the same legal name and its id is passed in", async () => {
    const [a, b] = await pair();
    await h.ownerQuery('UPDATE tenant.configurations SET legal_name = $2, updated_at = clock_timestamp() WHERE company_id = $1', [b.id, a.values.legalName]);
    const loose = getTenantConfiguration as unknown as (...args: unknown[]) => Promise<unknown>;
    const read = await runner.run('tenant', h.userContext({ companyId: a.id, role: 'ceo' }), (uow) => loose(uow, b.id));
    const text = JSON.stringify(read);
    expect(read).toMatchObject({ companyId: a.id, address: a.values.address, defaultCurrency: a.currency, isDemo: a.isDemo });
    expect([b.id, b.values.address, b.values.contactEmail, b.values.contactPhone, b.values.website].filter((v) => text.includes(v))).toEqual([]);
  });
});

describe('G1-46 the text rule and the no-op', () => {
  async function company() {
    const a = await distinctCompany(h, 'noop');
    await h.ownerQuery(`UPDATE tenant.configurations SET legal_name = 'Acme', updated_at = clock_timestamp() WHERE company_id = $1`, [a.id]);
    return { a, token: companyTokens(a.id).ceo() };
  }

  it('G1-46(a): a padded but unchanged value writes nothing', async () => {
    const { a, token } = await company();
    const before = await snapshot(h, a.id);
    const res = await patchBody(app, token, { legalName: '  Acme ' });
    expect(res.body).toEqual({ data: expectedData(a, { legalName: 'Acme' }) });
    expect(res.status).toBe(200);
    expect(await snapshot(h, a.id)).toEqual(before);
  });

  it('G1-46(b): a padded changed value is stored trimmed', async () => {
    const { a, token } = await company();
    const res = await patchBody(app, token, { legalName: '  Acme Two\t' });
    expect(res.body).toEqual({ data: expectedData(a, { legalName: 'Acme Two' }) });
    const state = await companyState(h, a.id);
    expect(state.configuration!.legal_name).toBe('Acme Two');
    expect(state.audit[0]!.new_value).toEqual({ legalName: 'Acme Two' });
  });

  it('G1-46(c)(d): null on a NULL value writes nothing; null on a value clears and audits it', async () => {
    const { a, token } = await company();
    expect((await patchBody(app, token, { address: null })).status).toBe(200);
    const cleared = await companyState(h, a.id);
    expect(cleared.configuration!.address).toBeNull();
    expect(cleared.audit.map((e) => [e.previous_value, e.new_value])).toEqual([[{ address: a.values.address }, { address: null }]]);
    const before = await snapshot(h, a.id);
    const res = await patchBody(app, token, { address: null });
    expect(res.body).toEqual({ data: expectedData(a, { legalName: 'Acme', address: null }) });
    expect(await snapshot(h, a.id)).toEqual(before);
  });
});

// No §9 row: spec UC-06 (v0.7.3). Over HTTP the schema refuses first (G1-45), so the use case is called directly.
describe('UC-06 an input with no field to change', () => {
  it.each([['{}', {}], ['only undefined values', { legalName: undefined, address: undefined }]])(
    'UC-06: %s is InvalidValueError("configuration", "required") and writes nothing',
    async (_what, input) => {
      const id = await freshCompany(h);
      const before = await snapshot(h, id);
      const call = (change: object) => runner.run('tenant', h.userContext({ companyId: id, role: 'ceo', userId: seededUserId(id, 'ceo') }), (uow) => updateTenantConfiguration(uow, change));
      const error = await call(input).then(() => undefined, (e: unknown) => e);
      expect(error).toMatchObject({ name: 'InvalidValueError', field: 'configuration', rule: 'required' });
      expect(await snapshot(h, id)).toEqual(before);
      await expect(call({ address: '2 High Street' })).resolves.toBeDefined(); // control: the same call with a field
    },
  );
});
