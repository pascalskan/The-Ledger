/**
 * G1-64 … G1-68: the pagination helper (spec 5.5, 9.13), at unit level and through the test-only list route over
 * `gate_test.probe_list`. Phase 1 has no production list route; each later one needs its own repository test.
 */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildPage, decodeCursor, encodeCursor, parsePageQuery } from '../../../platform/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { ensureProbeListTable } from '../../support/phase1/probe-list-table.ts';
import { createListModule } from '../../support/phase1/probe-modules.ts';
import { createPrng } from '../../support/phase1/race.ts';

let h: Harness;
let app: Express;
const list = createListModule();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await h.pools.owner.withClient((client) => ensureProbeListTable(client));
  ({ app } = await h.buildApp({ modules: [...h.kit.modules, list.module] }));
});
afterAll(async () => {
  await h?.close();
});

// --- helpers ---------------------------------------------------------------

/** A tenant of its own per test: the probe list has no foreign key, and the status port is the harness stub. */
function tenant(): { id: string; get: (query: string) => request.Test } {
  const id = randomUUID();
  const token = platformToken({ userId: randomUUID(), companyId: id, role: 'ceo', email: syntheticEmail('page') });
  return { id, get: (query) => request(app).get(`/api/v1/__list${query === '' ? '' : `?${query}`}`).set('Authorization', `Bearer ${token}`) };
}

interface Row {
  readonly id: string;
  readonly createdAt: string;
}

async function insert(companyId: string, createdAt: string, id: string = randomUUID()): Promise<Row> {
  await h.ownerQuery('INSERT INTO gate_test.probe_list (id, company_id, created_at, value) VALUES ($1, $2, $3, $4)', [id, companyId, createdAt, `row-of-${companyId}`]);
  return { id, createdAt };
}

/** A timestamp as PostgreSQL prints it in a UTC session, so text order is time order. `micros` 0..999999. */
const at = (second: number, micros = 0): string => `2026-03-01 10:00:${String(second).padStart(2, '0')}.${String(micros).padStart(6, '0')}+00`;
const order = (a: Row, b: Row): number => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt));
const ids = (rows: ReadonlyArray<{ id: string }>): string[] => rows.map((r) => r.id);

const anySchema = z.record(z.union([z.string(), z.number(), z.boolean(), z.null()]));
const listSchema = z.object({ createdAt: z.string(), id: z.string().uuid() }).strict();

const LIMIT_MESSAGE = 'The limit must be a whole number from 1 to 200.';
const CURSOR_MESSAGE = 'The cursor is not valid.';

function thrown(run: () => unknown): { name: string; code: unknown; status: unknown; details: unknown } | 'did not throw' {
  try {
    run();
    return 'did not throw';
  } catch (error) {
    const e = error as { name: string; code?: unknown; status?: unknown; details?: unknown };
    return { name: e.name, code: e.code, status: e.status, details: e.details };
  }
}
const refused = (details: Record<string, string[]>) => ({ name: 'ValidationError', code: 'VALIDATION_ERROR', status: 400, details });

// --- G1-64 -----------------------------------------------------------------

describe('G1-64 limit', () => {
  it.each([
    ['', 50],
    ['limit=1', 1],
    ['limit=50', 50],
    ['limit=200', 200],
  ])('G1-64: "%s" passes, as %i', async (query, limit) => {
    const res = await tenant().get(query);
    expect(res.status).toBe(200);
    expect(res.body.pagination.limit).toBe(limit);
  });

  it.each(['limit=0', 'limit=201', 'limit=-1', 'limit=1.5', 'limit=abc', 'limit=50x', 'limit=', 'limit=1e2', 'limit=%205', 'limit=5%20', 'limit=1&limit=2'])(
    'G1-64: "%s" is refused with 400 on limit, not clamped',
    async (query) => {
      const res = await tenant().get(query);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { limit: [LIMIT_MESSAGE] } });
      expect(res.body.data).toBeUndefined();
    },
  );

  it('G1-64: parsePageQuery itself answers the same', () => {
    expect(parsePageQuery({})).toEqual({ limit: 50 });
    for (const limit of ['0', '201', ' 5', '1e2', '', ['1', '2'], 5]) expect(thrown(() => parsePageQuery({ limit })), JSON.stringify(limit)).toEqual(refused({ limit: [LIMIT_MESSAGE] }));
  });
});

// --- G1-65 -----------------------------------------------------------------

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
const json = (value: unknown): string => b64(JSON.stringify(value));
const KEY = { createdAt: at(1), id: '00000000-0000-4000-8000-000000000001' };
const withKey = (extra: string): string => b64(`{"createdAt":"${KEY.createdAt}","id":"${KEY.id}",${extra}}`);

const BAD_CURSORS: Array<[string, string]> = [
  ['random text', 'q9!z~not*a*cursor'],
  ['text of the right alphabet', 'zzzzzzzzzzzzzzzz'],
  ['base64 of non-JSON', b64('this is not JSON at all')],
  ['base64 of bytes that are not UTF-8', Buffer.from([0x7b, 0xff, 0xfe, 0x7d]).toString('base64url')],
  ['a JSON array', json([KEY.createdAt, KEY.id])],
  ['a JSON string', json('a-json-string')],
  ['JSON null', b64('null')],
  ['a nested object', json({ createdAt: { at: KEY.createdAt }, id: KEY.id })],
  ['an array value', json({ createdAt: [KEY.createdAt], id: KEY.id })],
  ['a __proto__ key', b64('{"__proto__":{}}')],
  ['a __proto__ key beside a good key', withKey('"__proto__":"x"')],
  ['a constructor key', withKey('"constructor":"x"')],
  ['a prototype key', withKey('"prototype":"x"')],
  ['nine keys', json(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i])))],
  ['an unknown key for the strict schema', withKey('"other":"x"')],
  ['a number where a timestamp belongs', json({ createdAt: 5, id: KEY.id })],
  ['an id that is not a UUID', json({ createdAt: KEY.createdAt, id: 'nope' })],
  ['a key missing', json({ id: KEY.id })],
  ['1 025 characters', 'A'.repeat(1025)],
  ['a large valid base64 body', json({ createdAt: KEY.createdAt, id: KEY.id, pad: 'p'.repeat(6000) })],
];

describe('G1-65 cursor decoding', () => {
  it('G1-65 (control): the key these cases are built from is accepted', async () => {
    const res = await tenant().get(`cursor=${json(KEY)}`);
    expect(res.status).toBe(200);
  });

  it.each(BAD_CURSORS)('G1-65: %s is 400 on cursor, and the cursor is in neither the response nor the logs', async (_what, cursor) => {
    const before = h.logs.raw().length;
    const res = await tenant().get(`cursor=${encodeURIComponent(cursor)}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { cursor: [CURSOR_MESSAGE] } });
    const lines = h.logs.raw().slice(before);
    expect(lines.length).toBeGreaterThan(0);
    const piece = cursor.slice(0, 16);
    expect({ response: res.text.includes(piece), logs: lines.filter((l) => l.includes(piece)).length }).toEqual({ response: false, logs: 0 });
  });

  it('G1-65: a repeated cursor is 400 on cursor', async () => {
    const res = await tenant().get(`cursor=${json(KEY)}&cursor=${json(KEY)}`);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ cursor: [CURSOR_MESSAGE] });
  });

  // Larger than a request line can carry, so it is given to the two functions.
  it('G1-65: a megabyte of valid base64 is refused by both functions', () => {
    const huge = json({ pad: 'p'.repeat(1_000_000) });
    expect(thrown(() => parsePageQuery({ cursor: huge }))).toEqual(refused({ cursor: [CURSOR_MESSAGE] }));
    expect(thrown(() => decodeCursor(huge, anySchema))).toEqual(refused({ cursor: [CURSOR_MESSAGE] }));
  });

  it('G1-65: every case is refused by decodeCursor with the same error, whatever the schema allows', () => {
    for (const [what, cursor] of BAD_CURSORS) {
      expect(thrown(() => decodeCursor(cursor, listSchema)), what).toEqual(refused({ cursor: [CURSOR_MESSAGE] }));
    }
    // nesting, arrays and the dangerous keys are refused before the schema is asked
    for (const [what, cursor] of BAD_CURSORS.filter(([w]) => /array|nested|__proto__|constructor|prototype|nine/.test(w))) {
      expect(thrown(() => decodeCursor(cursor, z.any())), what).toEqual(refused({ cursor: [CURSOR_MESSAGE] }));
    }
  });
});

// --- G1-66 -----------------------------------------------------------------

describe('G1-66 round trip and shape', () => {
  const KEYS: Array<Record<string, string | number | boolean | null>> = [
    { name: 'Zoë 𝒜 — ™ ☃', n: 0, m: -12.5, yes: true, no: false, nothing: null },
    { a: '>>>???>>>???', b: '~~~~~' },
    { createdAt: at(3, 123456), id: KEY.id },
    { big: Number.MAX_SAFE_INTEGER, empty: '' },
    { s: '"quoted" \\ back' },
  ];

  it.each(KEYS.map((key, i) => [i, key] as const))('G1-66: key %i round-trips, and its cursor has no +, / or =', (_i, key) => {
    const cursor = encodeCursor(key);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, anySchema)).toEqual(key);
  });

  it('G1-66: standard base64 with padding, and base64url without, are both accepted', () => {
    const key = { a: '>>>???>>>???', b: '~~~~~' };
    const standard = Buffer.from(JSON.stringify(key)).toString('base64');
    expect(/[+/]/.test(standard) && standard.endsWith('=')).toBe(true); // otherwise the case proves nothing
    for (const cursor of [standard, standard.replace(/=+$/, ''), encodeCursor(key)]) expect(decodeCursor(cursor, anySchema)).toEqual(key);
  });

  it('G1-66: buildPage at zero rows, exactly limit and limit + 1', () => {
    const rows = [1, 2, 3].map((n) => ({ n }));
    const page = (count: number) => buildPage(rows.slice(0, count), 2, (r) => ({ n: r.n }));
    expect(page(0)).toEqual({ data: [], pagination: { nextCursor: null, hasMore: false, limit: 2 } });
    expect(page(2)).toEqual({ data: rows.slice(0, 2), pagination: { nextCursor: null, hasMore: false, limit: 2 } });
    expect(page(3)).toEqual({ data: rows.slice(0, 2), pagination: { nextCursor: encodeCursor({ n: 2 }), hasMore: true, limit: 2 } });
  });

  it.each([
    [0, 0, false],
    [3, 3, false],
    [4, 3, true],
  ])('G1-66: through the route, %i rows with limit 3: %i returned, hasMore %s', async (count, returned, hasMore) => {
    const a = tenant();
    const rows: Row[] = [];
    for (let i = 0; i < count; i += 1) rows.push(await insert(a.id, at(i)));
    const res = await a.get('limit=3');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['data', 'pagination']);
    expect(Object.keys(res.body.pagination).sort()).toEqual(['hasMore', 'limit', 'nextCursor']);
    expect(ids(res.body.data)).toEqual(ids(rows.slice(0, returned)));
    expect({ hasMore: res.body.pagination.hasMore, limit: res.body.pagination.limit, next: res.body.pagination.nextCursor !== null }).toEqual({
      hasMore,
      limit: 3,
      next: hasMore,
    });
  });
});

// --- G1-67 -----------------------------------------------------------------

describe('G1-67 stable paging', () => {
  it('G1-67: rows inserted between pages, equal and near timestamps among them: none repeated, none skipped', async () => {
    for (let seed = 670; seed < 675; seed += 1) {
      const prng = createPrng(seed);
      const a = tenant();
      const all: Row[] = [];
      // few distinct timestamps, some a microsecond apart, so that ties and near ties are common
      const stamp = () => at(prng.int(0, 3), prng.int(0, 2));
      for (let i = 0; i < 9; i += 1) all.push(await insert(a.id, stamp()));
      const got: Row[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 40; page += 1) {
        const last = got.at(-1);
        // what the next page must be, from the rows there are now
        const after = all.filter((r) => last === undefined || order(r, last) > 0).sort(order);
        const res = await a.get(`limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
        expect(res.status, `seed ${seed}`).toBe(200);
        expect(ids(res.body.data), `seed ${seed} page ${page}`).toEqual(ids(after.slice(0, 2)));
        expect(res.body.pagination.hasMore, `seed ${seed} page ${page}`).toBe(after.length > 2);
        got.push(...(res.body.data as Row[]).map((r) => all.find((x) => x.id === r.id)!));
        cursor = res.body.pagination.nextCursor as string | null;
        if (cursor === null) break;
        if (all.length < 16) {
          // one at the very timestamp of the last row returned, and one anywhere
          all.push(await insert(a.id, got.at(-1)!.createdAt));
          all.push(await insert(a.id, stamp()));
        }
      }
      expect(cursor, `seed ${seed}`).toBeNull();
      expect(new Set(ids(got)).size, `seed ${seed}`).toBe(got.length);
      expect(got, `seed ${seed}`).toEqual([...got].sort(order));
    }
  });
});

// --- G1-68 -----------------------------------------------------------------

describe('G1-68 a cursor is not a credential', () => {
  let a: ReturnType<typeof tenant>;
  let b: ReturnType<typeof tenant>;
  const mine: Row[] = [];
  const theirs: Row[] = [];
  beforeAll(async () => {
    a = tenant();
    b = tenant();
    for (let i = 0; i < 6; i += 1) (i % 2 === 0 ? mine : theirs).push(await insert(i % 2 === 0 ? a.id : b.id, at(i)));
  });

  const nothingOfB = (text: string) => [b.id, ...ids(theirs)].filter((value) => text.includes(value)).length;

  it('G1-68 (control): B sees its own rows', async () => {
    const res = await b.get('limit=200');
    expect(ids(res.body.data)).toEqual(ids(theirs));
  });

  it("G1-68: A with a cursor from B's page receives only A's rows after that key", async () => {
    const theirPage = await b.get('limit=1');
    const res = await a.get(`limit=200&cursor=${theirPage.body.pagination.nextCursor}`);
    expect(res.status).toBe(200);
    expect(ids(res.body.data)).toEqual(ids(mine.filter((r) => order(r, theirs[0]!) > 0)));
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(nothingOfB(res.text)).toBe(0);
  });

  it("G1-68: a cursor hand-built from a key of B's rows is only a position", async () => {
    for (const key of theirs) {
      const res = await a.get(`limit=200&cursor=${json({ createdAt: key.createdAt, id: key.id })}`);
      expect(res.status).toBe(200);
      expect(ids(res.body.data)).toEqual(ids(mine.filter((r) => order(r, key) > 0)));
      expect(nothingOfB(res.text)).toBe(0);
    }
  });

  it.each(['companyId', 'company_id'])('G1-68: a cursor with a %s key is 400, and returns nothing', async (name) => {
    const res = await a.get(`cursor=${json({ createdAt: theirs[0]!.createdAt, id: theirs[0]!.id, [name]: b.id })}`);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ cursor: [CURSOR_MESSAGE] });
    expect(res.body.data).toBeUndefined();
    expect(nothingOfB(res.text)).toBe(0);
  });
});
