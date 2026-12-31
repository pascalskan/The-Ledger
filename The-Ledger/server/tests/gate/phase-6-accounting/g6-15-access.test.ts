/** G6-15 to G6-17 (PHASE-6 9.2), on the routes of settings, providers, the record lists and the summary. */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portalToken } from '../../support/keys.ts';
import { type IntakeGate } from '../../support/phase4/intake.ts';
import { type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { seedBooks, type Books } from '../../support/phase5/books.ts';
import { tokenFor } from '../../support/phase4/intake.ts';
import { acct, company6, enable, footprint6, gate6, good, productionGate, putSettings, sweeper, syncRows } from '../../support/phase6/app.ts';
import { day } from '../../support/phase6/expenses.ts';

let h: Harness;
let g: Gate5;
let production: IntakeGate;
let sweep: () => Promise<void>;
let stop: () => Promise<void>;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate6(h);
  production = await productionGate(h);
  ({ sweep, stop } = await sweeper());
});
afterAll(async () => {
  await stop?.();
  await g?.worker.stop();
  g?.close();
  production?.close();
  await h?.close();
});

type Method = 'get' | 'post' | 'put';
type Route = [Method, string];
/** The routes of settings and providers, and those of the record lists and the summary (built after them). */
const SWITCHES: Route[] = [
  ['get', '/settings'], ['put', '/settings'], ['get', '/providers'],
  ['post', '/providers/simulated/enable'], ['post', '/providers/simulated/disable'], ['post', '/providers/simulated/default'],
];
const lists = (recordId: string): Route[] => [['get', '/records'], ['get', `/records/${recordId}`], ['get', '/summary']];
const settingsBody = { version: 0, syncMode: 'manual', retryEnabled: true, retryMinutes: 60, sendFrom: null };
const PROVIDERS = ['quickbooks', 'xero', 'freshbooks', 'zoho'];

/** A company with rows: the books' records, the provider on, one sweep. */
async function filled() {
  const b = await seedBooks(h);
  const ceo = await tokenFor(h, b.w.ceo);
  await enable(g, ceo, day(-1));
  await sweep();
  expect((await syncRows(h, b.w.companyId)).length).toBeGreaterThan(0);
  return { b, ceo };
}

/** PM, worker, a portal and nobody, on each route: nothing is read or written. */
async function shutOut(b: Books, targets: Route[]) {
  const [pm, worker] = [await tokenFor(h, b.w.pm1), await tokenFor(h, b.w.worker1)];
  const portal = portalToken({ portalAccountId: randomUUID(), companyId: b.w.companyId, clientId: b.w.clientId });
  const before = await footprint6(h, b.w.companyId);
  for (const [method, path] of targets) {
    for (const token of [pm, worker]) {
      const res = await acct(g, method, path, token, method === 'get' ? undefined : { ...settingsBody, x: 1 });
      expect([method, path, res.status, res.body.error?.code, res.body.data]).toEqual([method, path, 403, 'FORBIDDEN', undefined]);
    }
    // the platform answers a portal token on its own routes `401` (as G5-26)
    for (const token of [portal, undefined]) {
      const res = await acct(g, method, path, token, method === 'get' ? undefined : settingsBody);
      expect([method, path, [401, 403].includes(res.status), res.body.data]).toEqual([method, path, true, undefined]);
    }
  }
  expect(await footprint6(h, b.w.companyId)).toEqual(before);
}
/** Good ids, then ids and a query nobody may use: the role is asked first. */
const badly = (routes: Route[]): Route[] => routes.map(([m, p]) => [m, `${p}?x=1`]);

describe('G6-15 the roles and the other company', () => {
  it('G6-15 settings and providers: a PM and a worker get `403`, whatever is sent; a portal token or none gets nothing', async () => {
    const b = await seedBooks(h);
    await enable(g, await tokenFor(h, b.w.ceo), day(-1));
    const unknown: Route[] = [['post', '/providers/nobody/enable']];
    await shutOut(b, [...SWITCHES, ...badly(SWITCHES), ...unknown]);
  });

  it('G6-15 lists and summary: a PM and a worker get `403`; a portal token or none gets nothing', async () => {
    const { b } = await filled();
    await shutOut(b, [...lists(b.direct.recordId), ...badly(lists('not-an-id'))]);
  });

  it('G6-15 settings and providers: another company’s CEO sees and changes only their own', async () => {
    const b = await seedBooks(h);
    await enable(g, await tokenFor(h, b.w.ceo), day(-1));
    const other = await company6(h);
    const before = await footprint6(h, b.w.companyId);
    expect((await good(g, 'get', '/settings', other.t.c1)).version).toBe(0);
    expect((await good(g, 'get', '/providers', other.t.c1)).filter((p: any) => p.enabled)).toEqual([]);
    await enable(g, other.t.c1);
    await putSettings(g, other.t.c1, { retryMinutes: 30 });
    await good(g, 'post', '/providers/simulated/disable', other.t.c1);
    expect(await footprint6(h, b.w.companyId)).toEqual(before);
  });

  it('G6-15 lists and summary: another company’s CEO gets `404` for a record, and lists and counts nothing of it', async () => {
    const a = await filled();
    const other = await company6(h);
    const before = await footprint6(h, a.b.w.companyId);
    for (const id of [a.b.direct.recordId, a.b.expense.recordId, randomUUID()]) {
      const res = await acct(g, 'get', `/records/${id}`, other.t.c1);
      expect([id, res.status, res.body.data]).toEqual([id, 404, undefined]);
    }
    const list = await acct(g, 'get', '/records', other.t.c1);
    expect([list.status, list.body.data]).toEqual([200, []]);
    const numbers = (value: unknown): number[] =>
      typeof value === 'number' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbers) : [];
    const counted = numbers(await good(g, 'get', '/summary', other.t.c1));
    expect(counted.filter((n) => n !== 0)).toEqual([]);
    expect(numbers(await good(g, 'get', '/summary', a.ceo)).some((n) => n > 0)).toBe(true);
    expect(await footprint6(h, a.b.w.companyId)).toEqual(before);
    // control: the company's own CEO reads the record
    expect((await good(g, 'get', `/records/${a.b.direct.recordId}`, a.ceo)).recordId).toBe(a.b.direct.recordId);
  });
});

describe('G6-16 which providers can be switched on', () => {
  async function nothingEnabled(gate: IntakeGate, t: Tokens, companyId: string, provider: string) {
    const before = await footprint6(h, companyId);
    const res = await acct(gate, 'post', `/providers/${provider}/enable`, t.c1, {});
    expect([provider, res.status, res.body.error?.code]).toEqual([provider, 422, 'PROVIDER_NOT_AVAILABLE']);
    expect(await footprint6(h, companyId)).toEqual(before);
  }

  it('G6-16: no real provider is available, with the simulated one or without', async () => {
    const { w, t } = await company6(h);
    for (const gate of [g, production]) {
      const listed = await good(gate, 'get', '/providers', t.c1);
      for (const provider of PROVIDERS) {
        expect(listed.find((p: any) => p.provider === provider)).toMatchObject({ availability: 'not_available', enabled: false, simulated: false });
        await nothingEnabled(gate, t, w.companyId, provider);
      }
    }
  });

  it('G6-16: as production builds it, on a `_test` database, `simulated` is neither listed nor enabled', async () => {
    const { w, t } = await company6(h);
    const listed = await good(production, 'get', '/providers', t.c1);
    expect(listed.map((p: any) => p.provider).sort()).toEqual([...PROVIDERS].sort());
    await nothingEnabled(production, t, w.companyId, 'simulated');
    // control: with the factory's option it is listed, marked simulated
    const here = await good(g, 'get', '/providers', t.c1);
    expect(here.find((p: any) => p.provider === 'simulated')).toMatchObject({ availability: 'available', simulated: true });
  });

  it('G6-16: the use case refuses the simulated provider on a database whose name lacks `_test`', async () => {
    const { w, t } = await company6(h);
    // The database is asked its name; here it answers another. The triggers still see the real one, so only the use case is tried.
    const real = pg.Client.prototype.query as (...args: any[]) => any;
    let asked = 0;
    const renamed = (text: string) =>
      text.replace(/current_database\(\)/gi, () => {
        asked += 1;
        return "'ledger_elsewhere'::text";
      });
    (pg.Client.prototype as any).query = function (this: pg.Client, query: any, ...rest: any[]) {
      if (typeof query === 'string') return real.call(this, renamed(query), ...rest);
      if (typeof query?.text === 'string') return real.call(this, { ...query, text: renamed(query.text) }, ...rest);
      return real.call(this, query, ...rest);
    };
    try {
      await nothingEnabled(g, t, w.companyId, 'simulated');
      const listed = await good(g, 'get', '/providers', t.c1);
      expect(listed.map((p: any) => p.provider)).not.toContain('simulated');
    } finally {
      pg.Client.prototype.query = real as never;
    }
    expect(asked).toBeGreaterThan(0);
    await enable(g, t.c1);
  });
});

describe('G6-17 no route takes a credential', () => {
  const FIELDS = ['apiKey', 'apiSecret', 'clientId', 'clientSecret', 'accessToken', 'refreshToken', 'token', 'secret', 'password', 'credentials',
    'API_KEY', 'Client_Secret', 'access_token', 'PASSWORD'];
  const BODIES: Array<[Method, string, Record<string, unknown>]> = [
    ['put', '/settings', settingsBody], ['post', '/providers/simulated/enable', {}],
    ['post', '/providers/simulated/disable', {}], ['post', '/providers/simulated/default', {}],
  ];

  it('G6-17: each credential name, at the top and nested, is `400` to the CEO and `403` to a PM, and its value is kept nowhere', async () => {
    const { w, t } = await company6(h);
    const mark = `Gatesecret-${randomUUID()}`;
    const before = await footprint6(h, w.companyId);
    for (const [method, path, body] of BODIES) {
      for (const field of FIELDS) {
        for (const sentBody of [{ ...body, [field]: mark }, { ...body, more: [{ deeper: { [field]: mark } }] }]) {
          const ceo = await acct(g, method, path, t.c1, sentBody);
          expect([path, field, ceo.status, ceo.body.error?.code]).toEqual([path, field, 400, 'CREDENTIALS_NOT_ACCEPTED']);
          const pm = await acct(g, method, path, t.p1, sentBody);
          expect([path, field, pm.status, pm.body.error?.code]).toEqual([path, field, 403, 'FORBIDDEN']);
          expect(JSON.stringify([ceo.body, pm.body])).not.toContain(mark);
        }
      }
    }
    expect(await footprint6(h, w.companyId)).toEqual(before);
    expect(h.logs.leaks([mark])).toEqual([]);
  });

  it('G6-17: a body with `itemKey`, another unknown field, is `400` and not mistaken for a credential', async () => {
    const { w, t } = await company6(h);
    const before = await footprint6(h, w.companyId);
    for (const [method, path, body] of BODIES) {
      const res = await acct(g, method, path, t.c1, { ...body, itemKey: 'x' });
      expect([path, res.status, res.body.error?.code === 'CREDENTIALS_NOT_ACCEPTED']).toEqual([path, 400, false]);
    }
    expect(await footprint6(h, w.companyId)).toEqual(before);
  });
});
