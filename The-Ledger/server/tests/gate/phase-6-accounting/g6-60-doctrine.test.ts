/**
 * G6-15 and G6-17 on the routes of sending, and G6-60 and G6-61 (PHASE-6 9.2): who may call them, no credential in any
 * body, and Gate 1: nothing Accounting does changes a financial or a review row.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testFileStorage } from '../../support/phase4/seams.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portalToken } from '../../support/keys.ts';
import { appModules } from '../../support/phase5/app.ts';
import { acct, footprint6 } from '../../support/phase6/app.ts';
import { ACCEPT, ARRIVED_UNKNOWN, LOST, NOT_REACHED, REFUSE } from '../../support/phase6/provider.ts';
import { Stage, type Company } from '../../support/phase6/send.ts';
import { apiEnv } from '../../support/test-env.ts';

let h: Harness;
let s: Stage;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await Stage.open(h);
}, 90_000);
afterEach(async () => {
  await s?.tidy();
});
afterAll(async () => {
  await s?.close();
  await h?.close();
});

type Method = 'get' | 'post';
type Route = readonly [Method, string, Record<string, unknown> | undefined];
/** Every route of 6 that G3 adds, with a body that is well formed. */
const routes = (c: Company, requestId: string, version: unknown): Route[] => [
  ['get', '/send-requests', undefined],
  ['post', '/send-requests', { requestId, all: true }],
  ['post', `/send-requests/${requestId}/withdraw`, {}],
  ['post', `/records/${c.record}/retry`, {}],
  ['post', `/records/${c.record}/held`, { answer: 'nothing', note: 'Gate answer note', version }],
  ['post', '/do-not-send', { recordIds: [c.record], reason: 'Gate exclusion reason' }],
  ['post', '/send-again', { recordIds: [c.record], reason: 'Gate exclusion reason' }],
];
const send = (method: Method, path: string, token: string | undefined, body: unknown) => acct(s.g, method, path, token, body as never);

/** A company with a row, a failed send and an open request. */
async function busy() {
  const c = await s.company();
  s.books.plan(c.reference, REFUSE);
  const requestId = await s.ask(c);
  await s.a.send();
  return { c, requestId, version: await s.version(c) };
}

describe('G6-15 the routes of sending: roles and the other company', () => {
  it('G6-15: a PM and a worker get `403` whatever is sent; a portal token or none gets nothing; nothing changes', async () => {
    const { c, requestId, version } = await busy();
    const portal = portalToken({ portalAccountId: randomUUID(), companyId: c.id, clientId: c.w.clientId });
    const before = await footprint6(h, c.id);
    for (const [method, path, body] of routes(c, requestId, version)) {
      for (const sentBody of [body, body && { ...body, x: 1 }, body && {}]) {
        for (const token of [c.t.p1, c.t.w1]) {
          const res = await send(method, path, token, sentBody);
          expect([method, path, res.status, res.body.error?.code, res.body.data]).toEqual([method, path, 403, 'FORBIDDEN', undefined]);
        }
        for (const token of [portal, undefined]) {
          const res = await send(method, path, token, sentBody);
          expect([method, path, [401, 403].includes(res.status), res.body.data]).toEqual([method, path, true, undefined]);
        }
      }
    }
    expect(await footprint6(h, c.id)).toEqual(before);
  });

  it('G6-15: another company’s CEO gets `404` for a record or a request, lists none, and changes nothing', async () => {
    const { c, requestId, version } = await busy();
    const other = await s.company();
    const before = await footprint6(h, c.id);
    for (const [method, path, body] of routes(c, requestId, version)) {
      if (!path.includes(c.record) && !path.includes(requestId)) continue;
      const res = await send(method, path, other.t.c1, body);
      expect([path, res.status, res.body.data]).toEqual([path, 404, undefined]);
    }
    for (const path of ['/do-not-send', '/send-again']) {
      const res = await send('post', path, other.t.c1, { recordIds: [c.record], reason: 'Gate exclusion reason' });
      expect([path, res.status]).toEqual([path, 404]);
    }
    const named = await send('post', '/send-requests', other.t.c1, { requestId: randomUUID(), recordIds: [c.record] });
    expect([[404, 409].includes(named.status), named.body.data]).toEqual([true, undefined]);
    const listed = await send('get', '/send-requests', other.t.c1, undefined);
    expect([listed.status, listed.text.includes(requestId)]).toEqual([200, false]);
    // the same id is the other company's own to use
    expect((await send('post', '/send-requests', other.t.c1, { requestId, all: true })).status).toBe(200);
    expect(await footprint6(h, c.id)).toEqual(before);
  });
});

const FIELDS = ['apiKey', 'apiSecret', 'clientId', 'clientSecret', 'accessToken', 'refreshToken', 'token', 'secret', 'password', 'credentials',
  'API_KEY', 'Client_Secret', 'access_token', 'PASSWORD'];

describe('G6-17 no credential in any body of sending', () => {
  it('G6-17: the CEO `400 CREDENTIALS_NOT_ACCEPTED`, a PM `403`; nothing echoed, stored or logged', async () => {
    const { c, requestId, version } = await busy();
    const mark = 'gate-credential-5f21';
    const before = await footprint6(h, c.id);
    for (const [method, path, body] of routes(c, requestId, version)) {
      if (method !== 'post') continue;
      for (const field of FIELDS) {
        for (const sentBody of [{ ...body, [field]: mark }, { ...body, more: [{ deeper: { [field]: mark } }] }]) {
          const ceo = await send(method, path, c.t.c1, sentBody);
          expect([path, field, ceo.status, ceo.body.error?.code]).toEqual([path, field, 400, 'CREDENTIALS_NOT_ACCEPTED']);
          const pm = await send(method, path, c.t.p1, sentBody);
          expect([path, field, pm.status]).toEqual([path, field, 403]);
          expect(ceo.text + pm.text).not.toContain(mark);
        }
      }
    }
    expect(await footprint6(h, c.id)).toEqual(before);
    expect(h.logs.leaks([mark])).toEqual([]);
  }, 90_000);
});

/** Every route the accounting module registers. */
async function registered(): Promise<string[]> {
  type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
  const names = (stack: Layer[], out: string[] = []): string[] => {
    for (const layer of stack) {
      if (layer.route) out.push(...Object.keys(layer.route.methods).map((m) => `${m} ${layer.route!.path}`));
      else if (layer.handle?.stack) names(layer.handle.stack, out);
    }
    return out;
  };
  const root = mkdtempSync(join(tmpdir(), 'ledger-gate-routes-'));
  try {
    const built = await h.buildApp({ env: apiEnv({}), fileStorage: testFileStorage(root), modules: [...(await appModules()), s.module()] });
    const registries = built.registries as unknown as { apiRouters: Array<{ module: string; router: { stack: Layer[] } }> };
    return registries.apiRouters.filter((m) => m.module === 'accounting').flatMap((m) => names(m.router.stack));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const KNOWN = [
  'get /settings', 'put /settings', 'get /providers', 'post /providers/:provider/enable', 'post /providers/:provider/disable',
  'post /providers/:provider/default', 'get /records', 'get /records/:recordId', 'get /summary', 'get /send-requests',
  'post /send-requests', 'post /send-requests/:requestId/withdraw', 'post /records/:recordId/retry', 'post /records/:recordId/held',
  'post /do-not-send', 'post /send-again',
];

async function frozen(companies: string[]) {
  const tables = await s.rows(`SELECT table_schema AS s, table_name AS t FROM information_schema.tables
    WHERE table_schema IN ('financial','review') AND table_type = 'BASE TABLE' ORDER BY 1, 2`);
  const out: Record<string, unknown> = {};
  for (const { s: schema, t } of tables) {
    const [found] = await s.rows(
      `SELECT count(*)::int AS n, md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS d FROM "${schema}"."${t}" x
        WHERE to_jsonb(x)->>'company_id' = ANY($1::text[])`, [companies],
    );
    out[`${schema}.${t}`] = found;
  }
  return out;
}

describe('G6-60 Gate 1, application: nothing Accounting does writes a financial or a review row', () => {
  it('G6-60: every route, valid, forged and repeated, and every task, succeeding and failing', async () => {
    expect((await registered()).filter((name) => !KNOWN.includes(name))).toEqual([]);
    const c = await s.company();
    const records = [c.record];
    for (let i = 0; i < 5; i += 1) records.push((await s.expense(c)).record);
    await s.a.sweep();
    // corrections are Financial's own writes: all are made before the rows are taken
    await s.correct(c, { amount: '20.00' });
    let before = await frozen([c.id]);
    expect(Object.keys(before).length).toBeGreaterThan(5);

    const scripts = [ACCEPT, REFUSE, NOT_REACHED, LOST, ARRIVED_UNKNOWN, { arrives: false, answer: 'throws' as const }];
    records.forEach((record, i) => s.books.plan(`ledger:${record}`, scripts[i]!));
    const requestId = await s.ask(c);
    await s.a.sweep();
    await s.a.crashing();
    const version = await s.version(c);
    const all = [...routes(c, requestId, version),
      ...records.flatMap((record) => routes({ ...c, record }, randomUUID(), version).filter(([, p]) => p.includes(record)))];
    for (const [method, path, body] of all) {
      for (const sentBody of [body, body, body && { ...body, amount: '999.00', recordType: 'revenue', status: 'synced' }]) {
        const res = await send(method, path, c.t.c1, sentBody);
        expect([path, res.status < 500]).toEqual([path, true]);
      }
    }
    for (const attempt of await s.rows(`SELECT a.attempt_id, r.record_id FROM accounting.sync_attempts a JOIN accounting.sync_records r USING (company_id, sync_id)
      WHERE a.company_id = $1`, [c.id])) {
      await s.answer(c, { answer: 'attempt', attemptId: attempt.attempt_id }, attempt.record_id);
    }

    // a real failure of each task: its audit write fails
    expect(await frozen([c.id])).toEqual(before);
    const fresh = (await s.expense(c)).record;
    before = await frozen([c.id]);
    const restore = await s.failAudit(c);
    await s.a.crashing('accounting.sweep');
    expect(await s.rows('SELECT 1 FROM accounting.sync_records WHERE company_id = $1 AND record_id = $2', [c.id, fresh])).toEqual([]);
    await restore();
    await s.a.sweep();
    await s.ask(c, { recordIds: [fresh] });
    const failing = await s.failAudit(c);
    await s.a.crashing();
    await failing();
    // the claim or step 2 failed: nothing was called
    expect(['pending', 'syncing']).toContain((await s.row(c, fresh)).status);
    expect(s.books.callsOf(`ledger:${fresh}`)).toEqual([]);
    await s.a.crashing();

    // every route answered with success at least once
    const done = new Set<string>();
    const ok = async (name: string, path: string, body?: unknown) => {
      const [method] = name.split(' ') as ['get' | 'post' | 'put'];
      const res = await acct(s.g, method, path, c.t.c1, body as never);
      expect([name, res.status < 300, res.body.error?.code]).toEqual([name, true, undefined]);
      done.add(name);
      return res.body.data;
    };
    const settings = await ok('get /settings', '/settings');
    await ok('put /settings', '/settings', { version: settings.version, syncMode: 'manual', retryEnabled: false, retryMinutes: 60, sendFrom: settings.sendFrom });
    await ok('get /providers', '/providers');
    await ok('post /providers/:provider/enable', '/providers/simulated/enable', {});
    await ok('post /providers/:provider/default', '/providers/simulated/default', {});
    await ok('get /records', '/records');
    await ok('get /records/:recordId', `/records/${c.record}`);
    await ok('get /summary', '/summary');
    expect(await frozen([c.id])).toEqual(before);
    const last = (await s.expense(c)).record;
    before = await frozen([c.id]);
    await s.a.sweep();
    const open = randomUUID();
    await ok('post /send-requests', '/send-requests', { requestId: open, recordIds: [last] });
    await ok('get /send-requests', '/send-requests');
    await ok('post /send-requests/:requestId/withdraw', `/send-requests/${open}/withdraw`, {});
    s.books.plan(`ledger:${last}`, REFUSE);
    await ok('post /send-requests', '/send-requests', { requestId: randomUUID(), recordIds: [last] });
    await s.a.crashing();
    await ok('post /records/:recordId/retry', `/records/${last}/retry`, {});
    await ok('post /records/:recordId/held', `/records/${last}/held`, { answer: 'nothing', note: 'Gate answer note', version: await s.version(c, last) });
    await ok('post /do-not-send', '/do-not-send', { recordIds: [last], reason: 'Gate exclusion reason' });
    await ok('post /send-again', '/send-again', { recordIds: [last], reason: 'Gate exclusion reason' });
    await ok('post /providers/:provider/disable', '/providers/simulated/disable', {});
    expect([...done].sort()).toEqual([...KNOWN].sort());
    expect(s.books.calls.length).toBeGreaterThan(0);
    expect(await frozen([c.id])).toEqual(before);
  }, 90_000);
});

const source = (dir: string): Array<[string, string]> =>
  (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => /\.(ts|sql)$/.test(f) && !/\.test\.ts$/.test(f))
    .map((f) => [f.replaceAll('\\', '/'), readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/.*$/gm, '')]);

describe('G6-61 the module’s own source', () => {
  const files = source(fileURLToPath(new URL('../../../modules/accounting', import.meta.url)));

  it('G6-61: no SQL names a `financial` table', async () => {
    const tables = (await s.rows(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'financial' AND table_type = 'BASE TABLE'`)).map((r) => r.t);
    expect(tables.length).toBeGreaterThan(0);
    const named = files.flatMap(([f, text]) => tables.filter((t) => new RegExp(`financial"?\\."?${t}\\b|\\b(FROM|JOIN|INTO|UPDATE)\\s+financial\\.${t}\\b`, 'i').test(text)).map((t) => `${f}: ${t}`));
    expect(named).toEqual([]);
  });

  it('G6-61: no role name outside the policy file', () => {
    expect(files.length).toBeGreaterThan(0);
    const named = files.filter(([f, text]) => !/polic(y|ies)/i.test(f) && /(['"`])(ceo|pm|worker|client)\1/i.test(text)).map(([f]) => f);
    expect(named).toEqual([]);
  });
});
