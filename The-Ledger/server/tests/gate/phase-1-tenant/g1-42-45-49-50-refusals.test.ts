/**
 * G1-42, G1-43, G1-45, G1-49, G1-50 and the HTTP halves of G1-51 and G1-53 (spec 9.8, 6.3). Every refusal asserts the
 * exact answer, and that the company's rows and the audit and outbox counts are what they were.
 *
 * UC-06 is not called directly here (Phase 1 §9.17). Its cases are in server/modules/tenant/configuration-use-case.db.test.ts:
 * PM, worker, portal user and system actor: "UC-06: only the CEO > refuses %s and writes nothing"; causation:
 * "UC-06: only the CEO > refuses a CEO context with causation before the unit is touched"; G1-50:
 * "UC-06: the status is checked by the use case > refuses a %s company and writes nothing". G1-50 also has its
 * UC-06 case over HTTP below.
 */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTenantConfiguration } from '../../../modules/tenant/index.ts';
import { createExecutionContext, createSystemContext, toCompanyId, type ExecutionContext, type UnitOfWork, type UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { forbiddenBodies } from '../../support/phase1/forbidden-bodies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { rollbackProblems, spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { CONFIGURATION, distinctCompany, CONTEXT_PROBE, EMPTY_CHANGE, expectClosed, expectDetails, expectValidation, get, UNKNOWN_KEY, FIELDS, patchBody, patchRaw, snapshot, tenantApp, tenantBuilt } from '../../support/phase1/tenant-app.ts';
import { errorName } from '../../support/phase1/tenant-db.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';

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

const attempt = { legalName: 'Refused Ltd' };
const useCases: Array<[string, (uow: UnitOfWork) => Promise<unknown>]> = [
  ['UC-07', (uow) => getTenantConfiguration(uow)],
];

describe('G1-42 only the CEO', () => {
  it.each(['pm', 'worker'] as const)('G1-42: a %s token is 403 FORBIDDEN on GET and PATCH', async (role) => {
    const a = await distinctCompany(h, 'roles');
    const before = await snapshot(h, a.id);
    const token = companyTokens(a.id)[role]();
    for (const res of [await request(app).get(CONFIGURATION).set('Authorization', `Bearer ${token}`), await patchBody(app, token, attempt)]) {
      expect([res.status, res.body.error?.code, res.body.error?.details ?? {}]).toEqual([403, 'FORBIDDEN', {}]);
      expect(JSON.stringify(res.body)).not.toContain(a.values.legalName);
    }
    expect(await snapshot(h, a.id)).toEqual(before);
  });

  it('G1-42: a portal token is 401', async () => {
    const a = await distinctCompany(h, 'portal');
    const before = await snapshot(h, a.id);
    const token = companyTokens(a.id).portal();
    for (const res of [await request(app).get(CONFIGURATION).set('Authorization', `Bearer ${token}`), await patchBody(app, token, attempt)]) {
      expect([res.status, res.body.error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    }
    expect(await snapshot(h, a.id)).toEqual(before);
  });

  const CONTEXTS: Array<[string, (id: string) => ExecutionContext]> = [
    ['a PM', (id) => h.userContext({ companyId: id, role: 'pm' })],
    ['a worker', (id) => h.userContext({ companyId: id, role: 'worker' })],
    ['a portal user', (id) => createExecutionContext({ companyId: toCompanyId(id), actor: { kind: 'portal_user', portalAccountId: randomUUID(), clientId: randomUUID(), role: 'client' } })],
    ['a system actor', (id) => createSystemContext(id, 'identity.createInitialCeo')],
  ];

  it.each(CONTEXTS)('G1-42: %s calling UC-07 directly is NotAuthorisedError', async (_who, context) => {
    const id = await freshCompany(h);
    const before = await snapshot(h, id);
    for (const [name, call] of useCases) {
      const outcome = await runner.run('tenant', context(id), call).then(() => 'accepted', errorName);
      expect([name, outcome]).toEqual([name, 'NotAuthorisedError']);
    }
    expect(await snapshot(h, id)).toEqual(before);
  });

  it('G1-42: a CEO context with causation is refused before the unit is touched', async () => {
    const touched = 'gate: the refused use case touched the unit';
    const untouchable = new Proxy({}, { get: () => { throw new Error(touched); } });
    const actor = { kind: 'user', userId: randomUUID(), role: 'ceo' };
    const fake = (causation: object | null) =>
      ({ context: { companyId: randomUUID(), actor, causation }, tx: untouchable, audit: untouchable, events: untouchable }) as unknown as UnitOfWork;
    for (const [name, call] of useCases) {
      const attempt = (uow: UnitOfWork) => Promise.resolve().then(() => call(uow)).then(() => 'accepted', (e: Error) => (e.message === touched ? touched : e.name));
      expect([name, await attempt(fake({ eventId: randomUUID(), actorId: null }))]).toEqual([name, 'NotAuthorisedError']);
      // control: without the causation the same fake is let through to the unit, so causation is what refused it
      expect([name, await attempt(fake(null))]).toEqual([name, touched]);
    }
  });
});

const bodiesNamed = (ids: string[]) => forbiddenBodies({ companyB: randomUUID(), marker: marker('forbidden') }).filter((fb) => ids.includes(fb.id));

describe('G1-43 the role is checked before the body', () => {
  it('G1-43: FB-3, FB-10, FB-14 and FB-15 are 403 for a PM and a worker, and 400 for the CEO', async () => {
    const id = await freshCompany(h);
    const tokens = companyTokens(id);
    const before = await snapshot(h, id);
    const bodies = bodiesNamed(['FB-3', 'FB-10', 'FB-14', 'FB-15']);
    expect([...new Set(bodies.map((fb) => fb.id))].sort()).toEqual(['FB-10', 'FB-14', 'FB-15', 'FB-3']);
    for (const fb of bodies) {
      for (const token of [tokens.pm(), tokens.worker()]) {
        const res = await patchRaw(app, token, fb.body);
        expect([fb.id, res.status, res.body.error?.code, res.body.error?.details ?? {}]).toEqual([fb.id, 403, 'FORBIDDEN', {}]);
      }
      expectValidation(await patchRaw(app, tokens.ceo(), fb.body));
    }
    expect(await snapshot(h, id)).toEqual(before);
  });
});

/** The hostile values of G1-45, each just under the 1 MB body cap. */
const HOSTILE: ReadonlyArray<readonly [string, string]> = [
  ['a million letters and an at sign', `${'a'.repeat(1e6)}@`],
  ['"@a." repeated', '@a.'.repeat(3e5)],
  ['a million spaces', ' '.repeat(1e6)],
  ['digits and plus signs', '1+'.repeat(5e5)],
  ['a very long URL', `http://${'a'.repeat(1e6)}`],
];

describe('G1-45 strict input, no echo, no blow-up', () => {
  it('G1-45: FB-10 to FB-21 are 400 with sanitised details and write nothing', async () => {
    const id = await freshCompany(h);
    const token = companyTokens(id).ceo();
    const before = await snapshot(h, id);
    const text = marker('strict');
    const bodies = forbiddenBodies({ companyB: randomUUID(), marker: text }).filter((fb) => Number(fb.id.slice(3)) >= 10);
    expect([...new Set(bodies.map((fb) => fb.id))].length).toBe(12);
    for (const fb of bodies) {
      const res = await patchRaw(app, token, fb.body);
      expectValidation(res, text);
      // FB-14 is one body per field and wrong type: the field is the body's own single key
      // FB-3 is an unknown key and FB-10 is empty: both are reported under `body`, each with its own message
      const bodyMessage = fb.id === 'FB-3' ? UNKNOWN_KEY : fb.id === 'FB-10' ? EMPTY_CHANGE : undefined;
      const path = bodyMessage === undefined ? Object.keys(JSON.parse(fb.body) as object)[0]! : 'body';
      expectDetails(res, fb.id, [path], bodyMessage);
    }
    expect(await snapshot(h, id)).toEqual(before);
  });

  it('G1-45: no body, an empty JSON body, a text body and an array are 400 on body with the empty-change message', async () => {
    const id = await freshCompany(h);
    const auth = { Authorization: `Bearer ${companyTokens(id).ceo()}` };
    const before = await snapshot(h, id);
    const secret = marker('text-plain');
    const cases: Array<[string, () => request.Test]> = [
      ['no body', () => request(app).patch(CONFIGURATION).set(auth)],
      ['an empty body sent as JSON', () => request(app).patch(CONFIGURATION).set(auth).set('Content-Type', 'application/json').send('')],
      ['a text/plain body', () => request(app).patch(CONFIGURATION).set(auth).set('Content-Type', 'text/plain').send(JSON.stringify({ legalName: secret }))],
      ['a JSON array', () => patchRaw(app, auth.Authorization.slice(7), JSON.stringify([{ legalName: secret }]))],
    ];
    for (const [what, send] of cases) {
      const res = await send();
      expect([what, res.status, res.body.error?.code]).toEqual([what, 400, 'VALIDATION_ERROR']);
      expectDetails(res, what, ['body'], EMPTY_CHANGE);
      expect(res.text.includes(secret)).toBe(false);
    }
    expect(await snapshot(h, id)).toEqual(before);
  });

  it('G1-45: a body holding only an unknown key gets the unknown-key message', async () => {
    const id = await freshCompany(h);
    const [fb] = bodiesNamed(['FB-1']);
    const res = await patchRaw(app, companyTokens(id).ceo(), fb!.body);
    expectValidation(res, 'terminated');
    expectDetails(res, 'FB-1', ['body'], UNKNOWN_KEY);
  });

  it.each(FIELDS)('G1-45: 1 MB hostile values for %s are each refused within 1 s', async (field) => {
    const id = await freshCompany(h);
    const token = companyTokens(id).ceo();
    const before = await snapshot(h, id);
    for (const [what, value] of HOSTILE) {
      const began = performance.now();
      const res = await patchBody(app, token, { [field]: value });
      const elapsed = performance.now() - began;
      expect([what, res.status]).toEqual([what, 400]);
      expectDetails(res, what, [field]); // the field's own check refused it
      expectValidation(res, value.slice(0, 40).trim() === '' ? 'a'.repeat(40) : value.slice(0, 40));
      expect(elapsed).toBeLessThan(1_000);
    }
    expect(await snapshot(h, id)).toEqual(before);
  }, 30_000);
});

describe('G1-49 the audit entry and the event are inseparable from the change', () => {
  it.each([
    ['audit', 'audit.audit_entries', /insert\s+into\s+"?audit"?\."?audit_entries/i],
    ['outbox', 'intelligence.event_outbox', /insert\s+into\s+"?intelligence"?\."?event_outbox/i],
  ] as const)('G1-49: with the %s insert refused, 500 and no change; restored, it succeeds', async (_what, table, failing) => {
    const a = await distinctCompany(h, 'atomic');
    const token = companyTokens(a.id).ceo();
    const before = await snapshot(h, a.id);
    const body = { address: 'Moved' };
    const spy = spyOnStatements();
    let res: Awaited<ReturnType<typeof patchBody>>;
    try {
      res = await withRevoked(h, table, 'INSERT', async () => await patchBody(app, token, body));
    } finally {
      spy.restore();
    }
    expect([res.status, res.body.error?.code, res.body.error?.message]).toEqual([500, 'INTERNAL_ERROR', 'An unexpected error occurred.']);
    expect(rollbackProblems(spy.statements, /update\s+"?tenant"?\."?configurations/i, failing)).toEqual([]);
    expect(await snapshot(h, a.id)).toEqual(before);
    expect((await patchBody(app, token, body)).status).toBe(200);
    expect((await snapshot(h, a.id)).counts).toEqual({ ...before.counts, audit: before.counts.audit! + 1, outbox: before.counts.outbox! + 1 });
  });
});

describe('G1-50 the use case re-checks the status itself', () => {
  it.each(['suspended', 'terminated'] as const)('G1-50: UC-07 for a %s company is TenantNotActiveError', async (status) => {
    const id = await freshCompany(h, { status });
    const before = await snapshot(h, id);
    for (const [name, call] of useCases) {
      const outcome = await runner.run('tenant', h.userContext({ companyId: id, role: 'ceo' }), call).then(() => 'accepted', errorName);
      expect([name, outcome]).toEqual([name, 'TenantNotActiveError']);
    }
    expect(await snapshot(h, id)).toEqual(before);
  });

  // The probe route has no check but the middleware's: while it still answers 200, the cached status is "active", so
  // the PATCH got past the middleware and what refuses it is UC-06's own read.
  it.each([['suspend', 'TENANT_SUSPENDED'], ['terminate', 'TENANT_TERMINATED']] as const)(
    'G1-50: after %s, a PATCH the warm cache lets through is 403 %s from UC-06, and writes nothing',
    async (command, code) => {
      const cached = await tenantApp(h, 5_000);
      const id = await freshCompany(h);
      const token = companyTokens(id).ceo();
      const warmedAt = performance.now();
      expect((await get(cached, CONTEXT_PROBE, token)).status).toBe(200);
      await lifecycle(command, id);
      const before = await snapshot(h, id);
      const res = await patchBody(cached, token, attempt);
      const stillCached = await get(cached, CONTEXT_PROBE, token);
      expect(performance.now() - warmedAt, 'the cache may have expired: nothing is proved').toBeLessThan(5_000);
      expect(stillCached.status).toBe(200);
      expectClosed(res, code);
      expect(await snapshot(h, id)).toEqual(before);
    },
  );
});

describe('G1-51 and G1-53 over HTTP', () => {
  it.each([
    ['G1-51: defaultCurrency', { defaultCurrency: 'USD' }],
    ['G1-53: isDemo true', { isDemo: true }],
    ['G1-53: isDemo false with a valid field', { isDemo: false, legalName: 'Flip Ltd' }],
  ])('%s is 400 and changes nothing', async (_what, body) => {
    for (const isDemo of [false, true]) {
      const a = await distinctCompany(h, 'frozen', { isDemo });
      const before = await snapshot(h, a.id);
      expectValidation(await patchBody(app, companyTokens(a.id).ceo(), body), 'Flip Ltd');
      expect(await snapshot(h, a.id)).toEqual(before);
    }
  });
});
