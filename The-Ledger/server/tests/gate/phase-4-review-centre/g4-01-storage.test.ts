/**
 * G4-01 to G4-04: file storage. Spec: docs/backend/phases/PHASE-4-review-centre.md 6.5 and 9.2. Job P1.
 *
 * The app is the harness's own (probe modules) with the test adapter of `platform/testing` over a folder and a clock of
 * the file's own. Requests are raw `http.request`: an HTTP client library would resolve `..` before it is sent.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { testFileStorage, type FileStorage } from '../../support/phase4/seams.ts';
import { apiEnv } from '../../support/test-env.ts';

const MAX = 10_485_760;

/** While set, the 32 random bytes an adapter makes its HMAC key of are these, so that the test can sign as it does. */
const KNOWN_KEY = vi.hoisted(() => ({ on: false, byte: 7 }));
vi.mock('node:crypto', async (original) => {
  const actual = await original<typeof import('node:crypto')>();
  const random = ((size: number, ...rest: []) =>
    KNOWN_KEY.on && size === 32 ? Buffer.alloc(32, KNOWN_KEY.byte) : actual.randomBytes(size, ...rest)) as typeof actual.randomBytes;
  return { ...actual, default: { ...actual, randomBytes: random }, randomBytes: random };
});

/** A URL as 6.5 writes it, signed with the known key: for a key the adapter itself would refuse to sign. */
function ownUrl(method: 'PUT' | 'GET', key: string, size?: number): string {
  const e = String(Math.floor(clock() / 1000) + 900);
  const s = size === undefined ? '' : String(size);
  const sig = createHmac('sha256', Buffer.alloc(32, KNOWN_KEY.byte)).update(['v1', method, key, e, 'image/png', s].join('\n')).digest('hex');
  return `/files-local/${key}?e=${e}&t=image%2Fpng${s === '' ? '' : `&s=${s}`}&sig=${sig}`;
}
let h: Harness;
let box: string;
let root: string;
let storage: FileStorage;
let server: Server;
let offset = 0;
const clock = () => Date.now() + offset;
const company = randomUUID();
const incoming = () => `${company}/incoming/${randomUUID()}`;
const checked = () => `${company}/files/${randomUUID()}`;

interface Answer {
  readonly status: number;
  readonly headers: Record<string, unknown>;
  readonly body: Buffer;
}

/**
 * `framing`: `length` states a Content-Length; `chunked` states none. `unfinished` leaves the request open after what it
 * sends: a server that refuses and closes on a client still writing can reset the connection before the answer is read,
 * so a refused upload is given exactly what the server reads before it refuses, and no more.
 */
function raw(
  method: string,
  path: string,
  body?: Buffer,
  headers: Record<string, string> = {},
  framing: 'length' | 'chunked' = 'length',
  unfinished?: { declared?: number },
): Promise<Answer> {
  return new Promise((done, failed) => {
    // Without the header Node would add a Content-Length of its own to a body given to end().
    const stated: Record<string, string> =
      framing === 'chunked' ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': String(unfinished?.declared ?? body?.length ?? 0) };
    const sent = body === undefined && unfinished === undefined ? headers : { ...stated, ...headers };
    const req = httpRequest({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, method, path, headers: sent }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => {
        done({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) });
        if (unfinished !== undefined) req.destroy();
      });
      res.on('error', failed);
    });
    req.on('error', failed);
    if (framing === 'chunked' && req.getHeader('content-length') !== undefined) throw new Error('gate: the chunked request states a length');
    if (unfinished === undefined) req.end(body);
    else if (body === undefined) req.flushHeaders();
    else req.write(body);
  });
}

async function listen(app: Parameters<typeof createServer>[1]): Promise<Server> {
  const made = createServer(app);
  await new Promise<void>((ready) => made.listen(0, '127.0.0.1', ready));
  return made;
}

/** Every file under a folder, with its content: what an attack must not have changed. */
function files(folder: string, from = folder): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) Object.assign(found, files(path, from));
    else found[relative(from, path).replaceAll('\\', '/')] = readFileSync(path).toString('base64').slice(0, 200);
  }
  return found;
}

const partOf = (url: string, name: string): string => new URL(url, 'http://x').searchParams.get(name)!;
const withParam = (url: string, name: string, value: string): string => url.replace(new RegExp(`([?&]${name}=)[^&]*`), (_, lead) => `${lead}${value}`);

/** A stored object with its download URL, and the URL it was uploaded with. */
async function stored(body: Buffer = Buffer.from('gate object')): Promise<{ key: string; up: string; down: string }> {
  const key = incoming();
  const up = await storage.signUpload(key, 'image/png', body.length);
  expect([(await raw('PUT', up.url, body)).status]).toEqual([204]);
  return { key, up: up.url, down: (await storage.signDownload(key, 'image/png')).url };
}

beforeAll(async () => {
  h = await createHarness();
  box = mkdtempSync(join(tmpdir(), 'ledger-gate-files-'));
  root = join(box, 'root');
  mkdirSync(root);
  writeFileSync(join(box, 'sentinel.txt'), 'SENTINEL-OUTSIDE-THE-ROOT');
  KNOWN_KEY.on = true;
  storage = testFileStorage(root, clock);
  KNOWN_KEY.on = false;
  server = await listen((await h.buildApp({ fileStorage: storage })).app);
});
afterAll(async () => {
  server?.closeAllConnections();
  server?.close();
  if (box !== undefined) rmSync(box, { recursive: true, force: true });
  await h?.close();
});

describe('G4-01 a signed URL', () => {
  it('G4-01: the control: an upload answers 204 and the download gives the same bytes as an attachment, not cached', async () => {
    const body = randomBytes(2000);
    const made = await stored(body);
    const got = await raw('GET', made.down);
    expect([got.status, got.body.equals(body)]).toEqual([200, true]);
    expect([got.headers['content-type'], got.headers['content-length'], got.headers['cache-control'], got.headers['x-content-type-options']]).toEqual([
      'image/png', String(body.length), 'no-store', 'nosniff',
    ]);
    expect(String(got.headers['content-disposition'])).toMatch(/^attachment; filename="[^"]+\.png"$/);
  });

  it('G4-01: a changed method, key, expiry, type, size or signature is refused, every one alike, and nothing is read or written', async () => {
    const one = await stored(Buffer.from('gate one'));
    const two = await stored(Buffer.from('gate two'));
    const flip = (value: string) => `${value.slice(0, -1)}${value.endsWith('0') ? '1' : '0'}`;
    const later = String(Number(partOf(one.down, 'e')) + 60);
    const attacks: Array<[string, string, string]> = [
      ['download URL used to upload', 'PUT', one.down],
      ['upload URL used to download', 'GET', one.up],
      ['another object', 'GET', one.down.replace(one.key, two.key)],
      ['later expiry', 'GET', withParam(one.down, 'e', later)],
      ['another type', 'GET', withParam(one.down, 't', encodeURIComponent('application/pdf'))],
      ['a larger size', 'PUT', withParam(one.up, 's', String(Number(partOf(one.up, 's')) + 1))],
      ['a changed signature', 'GET', withParam(one.down, 'sig', flip(partOf(one.down, 'sig')))],
      ['a short signature', 'GET', withParam(one.down, 'sig', 'ab')],
      ['no signature', 'GET', one.down.replace(/&sig=[^&]*/, '')],
      ['a repeated parameter', 'GET', `${one.down}&e=${partOf(one.down, 'e')}`],
      ['an unknown parameter', 'GET', `${one.down}&extra=1`],
      ['another adapter', 'GET', (await testFileStorage(root, clock).signDownload(one.key, 'image/png')).url],
    ];
    const before = files(box);
    const answers: Array<[string, number, string]> = [];
    for (const [label, method, url] of attacks) {
      const got = await raw(method, url, method === 'PUT' ? Buffer.from('gate evil') : undefined);
      answers.push([label, got.status, JSON.parse(got.body.toString()).error.code]);
    }
    expect(answers).toEqual(attacks.map(([label]) => [label, 403, 'FORBIDDEN']));
    expect(files(box)).toEqual(before);
  });

  it('G4-01: a URL lasts 15 minutes and is refused after that', async () => {
    const made = await stored();
    const signed = await storage.signDownload(made.key, 'image/png');
    expect(Math.abs(signed.expiresAt.getTime() - clock() - 900_000)).toBeLessThan(5000);
    try {
      offset = 14 * 60_000;
      expect((await raw('GET', signed.url)).status).toBe(200);
      offset = 16 * 60_000;
      const late = await raw('GET', signed.url);
      expect([late.status, JSON.parse(late.body.toString()).error.code]).toEqual([403, 'FORBIDDEN']);
    } finally {
      offset = 0;
    }
  });

  it('G4-01: a key with "..", a separator or an absolute path is refused by every operation and by the route', async () => {
    const made = await stored();
    const good = made.key;
    const bad = [
      '../sentinel.txt', `${company}/incoming/../../../sentinel.txt`, `${company}/files/..`, join(box, 'sentinel.txt'), '/etc/passwd',
      `${company}\\incoming\\${randomUUID()}`, `/${good}`, good.toUpperCase(), `${good}/`, `${company}/other/${randomUUID()}`, `${good}.part`, '',
    ];
    const before = files(box);
    for (const key of bad) {
      const operations: Array<[string, () => Promise<unknown>]> = [
        ['signUpload', () => storage.signUpload(key, 'image/png', 4)],
        ['signDownload', () => storage.signDownload(key, 'image/png')],
        ['copy from', () => storage.copy(key, checked())],
        ['copy to', () => storage.copy(good, key)],
        ['inspect', () => storage.inspect(key)],
        ['delete', () => storage.delete(key)],
      ];
      for (const [name, operation] of operations) {
        const outcome = await operation().then(() => 'done', () => 'refused');
        expect([name, key, outcome]).toEqual([name, key, 'refused']);
      }
    }
    const query = made.down.slice(made.down.indexOf('?'));
    const paths = [
      `/files-local/${company}/incoming/../../../sentinel.txt`, `/files-local/${company}/incoming/%2e%2e/%2e%2e/%2e%2e/sentinel.txt`,
      '/files-local/..%2fsentinel.txt', '/files-local//etc/passwd', `/files-local/${encodeURIComponent(join(box, 'sentinel.txt'))}`,
    ];
    for (const path of paths) {
      for (const method of ['GET', 'PUT']) {
        const got = await raw(method, `${path}${query}`, method === 'PUT' ? Buffer.from('gate') : undefined);
        expect([path, method, got.status >= 400, got.body.includes('SENTINEL-OUTSIDE')]).toEqual([path, method, true, false]);
      }
    }
    expect(files(box)).toEqual(before);
  });
});

describe('G4-01 an upload URL', () => {
  const refusedPut = async (url: string, label: string) => {
    const got = await raw('PUT', url, Buffer.from('gate evil'));
    expect([label, got.status, JSON.parse(got.body.toString()).error.code]).toEqual([label, 403, 'FORBIDDEN']);
  };

  it('G4-01: a signUpload URL used at 16 minutes is refused, and nothing is written', async () => {
    const key = incoming();
    const signed = await storage.signUpload(key, 'image/png', 9);
    const before = files(box);
    try {
      offset = 16 * 60_000;
      await refusedPut(signed.url, 'late upload');
    } finally {
      offset = 0;
    }
    expect([await storage.inspect(key), files(box)]).toEqual([null, before]);
  });

  it('G4-01: an upload URL with another key is refused, and neither object is written', async () => {
    const [key, other] = [incoming(), incoming()];
    const signed = await storage.signUpload(key, 'image/png', 9);
    await refusedPut(signed.url.replace(key, other), 'changed key');
    expect([await storage.inspect(key), await storage.inspect(other)]).toEqual([null, null]);
  });

  it('G4-01: a key with "..", correctly signed, is still refused by the route: nothing is read or written outside', async () => {
    // The control: this signature is the adapter's own, for a good key.
    const made = await stored(Buffer.from('gate own'));
    expect((await raw('GET', ownUrl('GET', made.key))).status).toBe(200);
    const bad = [
      `${company}/incoming/../../../sentinel.txt`, `${company}/incoming/%2e%2e/%2e%2e/%2e%2e/sentinel.txt`, '../sentinel.txt',
      `${company}/files/../../../sentinel.txt`,
    ];
    const before = files(box);
    for (const key of bad) {
      const read = await raw('GET', ownUrl('GET', key));
      expect([key, read.status >= 400, read.body.includes('SENTINEL-OUTSIDE')]).toEqual([key, true, false]);
      const written = await raw('PUT', ownUrl('PUT', key, 9), Buffer.from('gate evil'));
      expect([key, written.status >= 400]).toEqual([key, true]);
    }
    expect(files(box)).toEqual(before);
  });
});

describe('G4-02 the size of an upload', () => {
  const tooMany = async (framing: 'length' | 'chunked') => {
    const key = incoming();
    const signed = await storage.signUpload(key, 'application/pdf', MAX);
    // With a length, the headers alone are refused; without one, the bytes are counted and the last is one too many.
    const got =
      framing === 'length'
        ? await raw('PUT', signed.url, undefined, {}, framing, { declared: MAX + 1 })
        : await raw('PUT', signed.url, Buffer.alloc(MAX + 1, 1), {}, framing, {});
    expect([framing, got.status]).toEqual([framing, 413]);
    expect(await storage.inspect(key)).toBeNull();
    await expect.poll(() => Object.keys(files(root)).filter((name) => name.endsWith('.part'))).toEqual([]);
  };

  it('G4-02: exactly 10,485,760 bytes are stored', async () => {
    const key = incoming();
    const signed = await storage.signUpload(key, 'application/pdf', MAX);
    expect((await raw('PUT', signed.url, Buffer.alloc(MAX, 7))).status).toBe(204);
    expect((await storage.inspect(key))?.byteSize).toBe(MAX);
  });

  it('G4-02: one byte more is refused, with a Content-Length and without one, and leaves nothing', async () => {
    await tooMany('length');
    await tooMany('chunked');
  });

  it('G4-02: a URL for more than 10,485,760 bytes is not signed', async () => {
    await expect(storage.signUpload(incoming(), 'application/pdf', MAX + 1)).rejects.toThrow();
    await expect(storage.signUpload(incoming(), 'application/pdf', MAX)).resolves.toMatchObject({ method: 'PUT' });
  });

  it('G4-02: a JSON content type is not parsed: broken JSON is stored byte for byte', async () => {
    const key = incoming();
    const body = Buffer.from('{"gate": not json ');
    const signed = await storage.signUpload(key, 'image/jpeg', body.length);
    expect((await raw('PUT', signed.url, body, { 'Content-Type': 'application/json' })).status).toBe(204);
    const got = await raw('GET', (await storage.signDownload(key, 'image/jpeg')).url);
    expect([got.status, got.body.equals(body)]).toEqual([200, true]);
  });
});

describe('G4-03 production has no storage', () => {
  it('G4-03: every operation and the route answer 503 FILES_UNAVAILABLE, and no .data folder is made', async () => {
    const data = join(process.cwd(), '.data');
    const before = existsSync(data) ? files(data) : null;
    const built = await h.buildApp({ env: apiEnv({ NODE_ENV: 'production' }) });
    const production = (built.registries as unknown as { fileStorage?: FileStorage }).fileStorage;
    expect(production, 'gate: needs P1: registries carry fileStorage').toBeDefined();
    const key = incoming();
    const operations: Array<[string, () => Promise<unknown>]> = [
      ['signUpload', () => production!.signUpload(key, 'image/png', 4)],
      ['signDownload', () => production!.signDownload(key, 'image/png')],
      ['copy', () => production!.copy(key, checked())],
      ['inspect', () => production!.inspect(key)],
      ['delete', () => production!.delete(key)],
    ];
    for (const [name, operation] of operations) {
      const outcome = await operation().then(() => 'done', (e: { code?: string; status?: number }) => `${e.status} ${e.code}`);
      expect([name, outcome]).toEqual([name, '503 FILES_UNAVAILABLE']);
    }
    const real = server;
    server = await listen(built.app);
    try {
      for (const method of ['PUT', 'GET']) {
        const signed = await storage.signDownload(key, 'image/png');
        const got = await raw(method, signed.url, method === 'PUT' ? Buffer.from('gate') : undefined);
        expect([method, got.status, JSON.parse(got.body.toString()).error.code]).toEqual([method, 503, 'FILES_UNAVAILABLE']);
      }
    } finally {
      server.closeAllConnections();
      server.close();
      server = real;
    }
    expect(existsSync(data) ? files(data) : null).toEqual(before);
  });
});

describe('G4-04 the logs', () => {
  it('G4-04: no line holds a signature, an expiry or a query string, after good, refused and failed requests', async () => {
    const from = h.logs.everything().length;
    const made = await stored();
    await raw('GET', made.down);
    await raw('GET', withParam(made.down, 'sig', 'a'.repeat(64)));
    const missing = (await storage.signDownload(incoming(), 'image/png')).url;
    expect((await raw('GET', missing)).status).toBe(404);
    // A folder where the object belongs, so that the write fails inside the adapter.
    const broken = incoming();
    const up = (await storage.signUpload(broken, 'image/png', 4)).url;
    mkdirSync(join(root, ...broken.split('/'), 'child'), { recursive: true });
    expect((await raw('PUT', up, Buffer.from('gate'))).status).toBeGreaterThanOrEqual(400);
    // The control: the capture is live in this stretch.
    await raw('GET', '/api/v1/__gate-no-such-route');
    const lines = h.logs.everything().slice(from);
    expect(lines.length).toBeGreaterThan(0);
    const secrets = [made.up, made.down, missing, up].flatMap((url) => [partOf(url, 'sig'), partOf(url, 'e'), url.slice(url.indexOf('?'))]);
    const found = lines.filter((line) => secrets.some((s) => line.includes(s)) || /[?&](sig|e|t|s)=/.test(line));
    expect(found.length).toBe(0);
  });
});
