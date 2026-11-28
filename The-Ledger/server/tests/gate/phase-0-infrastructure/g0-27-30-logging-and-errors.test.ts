/**
 * G0-27 to G0-30 - logging (gate item 6) and the error envelope and response headers.
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.8, 4.7, 6.2, 6.3, 9.12.
 *
 * Each request carries a unique marker (`MARK-<test>-<random>`). After the request, EVERY captured log line at level
 * debug (whole line, any field, any depth) is searched for every marker and for the token that was sent.
 */
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildLoggerOptions } from '../../../platform/logging/logger.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker, syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { pollUntil } from '../../support/latch.ts';
import { createLogCapture, type LogLine } from '../../support/log-capture.ts';
import { LONG_ROUTE_SEGMENT, LONG_ROUTE_TEMPLATE } from '../../support/probe-modules.ts';
import { commitEvent, drainOutbox, waitUntilDue, withWorker } from '../../support/outbox-helpers.ts';
import { frontendOnlyEnv } from '../../support/test-env.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(() => {
  h.logs.clear();
});

const tokenFor = (email = syntheticEmail('g027')): string =>
  platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email });
const bearer = (token: string): string => `Bearer ${token}`;

/** Waits until the request line of a finished request has been written (the logger writes on `finish`). */
async function requestLines(expected = 1): Promise<LogLine[]> {
  await pollUntil(async () => h.logs.withMessage('request').length >= expected, { label: 'the request line' });
  await new Promise((resolve) => setImmediate(resolve));
  return h.logs.withMessage('request');
}

/** A raw GET, for paths supertest would reject or re-encode. */
async function rawGet(app: Express, path: string, headers: Record<string, string>): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    return await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
      });
      req.setTimeout(10_000, () => req.destroy(new Error(`gate: raw GET ${path.slice(0, 40)} timed out after 10 s`)));
      req.on('error', reject);
      req.end();
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const GENERIC_500 = 'An unexpected error occurred.';

/** An app whose logger has the platform's formatters, hooks and serializers removed: the control that a leak case can leak. */
async function unprotectedApp() {
  const capture = createLogCapture();
  const { formatters, hooks, serializers, ...base } = buildLoggerOptions('api', 'debug');
  void hooks;
  void serializers;
  const logger = pino({ ...base, formatters: { level: formatters!.level! } }, capture.destination);
  const built = await h.buildApp({ logger });
  return { app: built.app, capture };
}

describe('G0-27 no log line contains a request or response body, query, header, parameter or token (gate item 6)', () => {
  it('G0-27(a): a JSON body containing a marker, echoed in the response -> not in any log line', async () => {
    const m = marker('g027a');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/echo').set('Authorization', bearer(token)).send({ secret: m });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ secret: m }); // control: the marker really went through the app
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(b): a marker in the query string -> not in any log line', async () => {
    const m = marker('g027b');
    const token = tokenFor();
    const res = await request(h.api.app).post(`/api/v1/__probe/echo?filter=${m}`).set('Authorization', bearer(token)).send({});
    expect(res.status).toBe(200);
    const [line] = await requestLines();
    expect(line!.route).toBe('/api/v1/__probe/echo');
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(c): a marker in a Cookie header and in an extra X-Request-Id -> not in any log line; the logged request ID is the server\'s', async () => {
    const cookie = marker('g027c-cookie');
    const clientId = marker('g027c-reqid');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/echo').set('Authorization', bearer(token)).set('Cookie', `session=${cookie}`).set('X-Request-Id', clientId).send({});
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).not.toBe(clientId);
    const [line] = await requestLines();
    expect(line!.requestId).toBe(res.headers['x-request-id']);
    expect(h.logs.leaks([cookie, clientId, token])).toEqual([]);
  });

  it('G0-27(d): a malformed JSON body that starts with a marker (V8 quotes it) -> 400 MALFORMED_JSON, no marker anywhere', async () => {
    // V8 quotes only the first ten or so characters of the body, so this marker is short enough to be quoted whole.
    const m = `MK${randomUUID().replace(/-/g, '').slice(0, 6)}`;
    const quoted = (() => {
      try {
        JSON.parse(`${m}{broken`);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })();
    expect(quoted, 'V8 does not quote the marker in its parse error: the case would be vacuous').toContain(m);
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/echo').set('Authorization', bearer(token)).set('Content-Type', 'application/json').send(`${m}{broken`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
    expect(res.text).not.toContain(m);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(e): a body failing Zod validation with a marker as the invalid enum value -> 400 VALIDATION_ERROR; not in any log line', async () => {
    const m = marker('g027e');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/validate').set('Authorization', bearer(token)).send({ kind: m });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(f): a body over 1 MB that contains a marker -> 413; not in any log line', async () => {
    const m = marker('g027f');
    const token = tokenFor();
    const body = `{"marker":"${m}","pad":"${'x'.repeat(1_100_000)}"}`;
    const res = await request(h.api.app).post('/api/v1/__probe/echo').set('Authorization', bearer(token)).set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(g): a marker passed into a failing query (SELECT $1::uuid -> 22P02, whose message quotes it) -> 500 INTERNAL_ERROR, generic message, no marker anywhere', async () => {
    const m = marker('g027g');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/bad-query').set('Authorization', bearer(token)).send({ value: m });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: GENERIC_500 });
    expect(res.text).not.toContain(m);
    await requestLines();
    // Controls: the database really does quote the marker, and WITHOUT the platform's logger protections the same
    // route puts it in the log (so the protection is what keeps it out).
    const direct = await h.pools.owner.withClient((c) => c.query('SELECT $1::uuid', [m]).catch((e: Error) => e.message));
    expect(String(direct)).toContain(m);
    const loose = await unprotectedApp();
    const control = marker('g027g-control');
    expect((await request(loose.app).post('/api/v1/__probe/bad-query').set('Authorization', bearer(token)).send({ value: control })).status).toBe(500);
    await pollUntil(async () => loose.capture.raw().length > 0, { label: 'the unprotected log' });
    expect(loose.capture.leaks([control]).length, 'the unprotected logger did not leak: the case would be vacuous').toBeGreaterThan(0);
    expect(h.logs.leaks([m, token])).toEqual([]);
    expect(h.logs.atLevel('ERROR').length).toBeGreaterThanOrEqual(1);
  });

  it('G0-27(h): a failing Drizzle insert with a marker as a bound parameter -> 500, no marker anywhere', async () => {
    const m = marker('g027h');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/bad-insert').set('Authorization', bearer(token)).send({ value: m });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: GENERIC_500 });
    expect(res.text).not.toContain(m);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
    // Control: without the platform's logger protections the same route does leak the bound parameter.
    const loose = await unprotectedApp();
    const control = marker('g027h-control');
    expect((await request(loose.app).post('/api/v1/__probe/bad-insert').set('Authorization', bearer(token)).send({ value: control })).status).toBe(500);
    await pollUntil(async () => loose.capture.raw().length > 0, { label: 'the unprotected log' });
    expect(loose.capture.leaks([control]).length, 'the unprotected logger did not leak: the case would be vacuous').toBeGreaterThan(0);
  });

  it("G0-27(i): a route that throws new Error('internal') after reading a marker-bearing body -> 500, no marker anywhere", async () => {
    const m = marker('g027i');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/throws').set('Authorization', bearer(token)).send({ secret: m });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: GENERIC_500 });
    expect(res.text).not.toContain(m);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(j): a valid platform token whose claims carry a marker in email -> accepted, and the marker is in no log line', async () => {
    const m = marker('g027j');
    const token = tokenFor(`${m}@gate.example.invalid`);
    const res = await request(h.api.app).get('/api/v1/__probe/context').set('Authorization', bearer(token));
    expect(res.status).toBe(200);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(k): the 23505 detail, logged under `failure` and nested, raw and Drizzle-style, never leaks - and the same calls DO leak from an unprotected logger', async () => {
    const m = marker('g027k');
    const token = tokenFor();

    // First, the control: with formatters.log (and the other protections) switched off, the same route leaks the marker.
    const capture = createLogCapture();
    const { formatters, hooks, serializers, ...unprotectedBase } = buildLoggerOptions('api', 'debug');
    void hooks;
    void serializers;
    const unprotected = pino({ ...unprotectedBase, formatters: { level: formatters!.level! } }, capture.destination);
    const loose = await h.buildApp({ logger: unprotected });
    const controlMarker = marker('g027k-control');
    const control = await request(loose.app).post('/api/v1/__probe/log-23505').set('Authorization', bearer(token)).send({ value: controlMarker });
    expect(control.status).toBe(200);
    const logged = capture.lines().filter((l) => l.message === 'logged under failure' || l.message === 'logged nested');
    expect(logged).toHaveLength(6);
    for (const line of logged) {
      expect(JSON.stringify(line), `the unprotected logger did not leak in "${line.message}": the case would be vacuous`).toContain(controlMarker);
    }

    // Then the protected logger of the platform.
    const res = await request(h.api.app).post('/api/v1/__probe/log-23505').set('Authorization', bearer(token)).send({ value: m });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ logged: 6 });
    expect(h.logs.withMessage('logged under failure')).toHaveLength(3);
    expect(h.logs.withMessage('logged nested')).toHaveLength(3);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(l): Content-Type application/json; charset=x-MARK... -> 415 UNSUPPORTED_MEDIA_TYPE, no marker anywhere', async () => {
    const m = marker('g027l');
    const token = tokenFor();
    const res = await request(h.api.app).post('/api/v1/__probe/echo').set('Authorization', bearer(token)).set('Content-Type', `application/json; charset=x-${m}`).send(Buffer.from('{}'));
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(res.text).not.toContain(m);
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(m): a marker as an unmatched path -> 404; the request line has route "<unmatched>"', async () => {
    const m = marker('g027m');
    const token = tokenFor();
    const res = await request(h.api.app).get(`/api/v1/${m}`).set('Authorization', bearer(token));
    expect(res.status).toBe(404);
    const lines = await requestLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.route).toBe('<unmatched>');
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(n): a marker as a non-UUID value of a matched path parameter -> the request line has the route template', async () => {
    const m = marker('g027n');
    const token = tokenFor();
    const res = await request(h.api.app).get(`/api/v1/__probe/items/${m}`).set('Authorization', bearer(token));
    expect(res.status).toBe(400);
    const lines = await requestLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.route).toBe('/api/v1/__probe/items/:id');
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(o): router-level middleware throws for a marker path -> 500 INTERNAL_ERROR; both the ERROR line and the request line say "<unmatched>"', async () => {
    const m = marker('g027o');
    const token = tokenFor();
    const res = await request(h.api.app).get(`/api/v1/__probe/${m}`).set('Authorization', bearer(token));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    const lines = await requestLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.route).toBe('<unmatched>');
    const errors = h.logs.atLevel('ERROR');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.route).toBe('<unmatched>');
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27(p): a path parameter that cannot be URL-decoded (MARK%E0%A4%A) -> 400 BAD_REQUEST; no marker anywhere', async () => {
    const m = marker('g027p');
    const token = tokenFor();
    const res = await rawGet(h.api.app, `/api/v1/__probe/items/${m}%E0%A4%A`, { Authorization: bearer(token) });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('BAD_REQUEST');
    await requestLines();
    expect(h.logs.leaks([m, token])).toEqual([]);
  });

  it('G0-27: exactly one request line is written per request, whichever way it ends', async () => {
    const token = tokenFor();
    const paths: Array<[string, number]> = [
      ['/api/v1/__probe/context', 200],
      ['/api/v1/nothing', 404],
      ['/api/v1/__probe/items/not-a-uuid', 400],
    ];
    for (const [path, status] of paths) {
      h.logs.clear();
      const res = await request(h.api.app).get(path).set('Authorization', bearer(token));
      expect(res.status).toBe(status);
      expect(await requestLines()).toHaveLength(1);
    }
    h.logs.clear();
    expect((await request(h.api.app).get('/api/v1/__probe/context')).status).toBe(401);
    expect(await requestLines()).toHaveLength(1);
  });
});

describe('G0-28 worker logs carry no payloads', () => {
  it('G0-28: an event whose payload holds a marker; the subscriber fails once, then succeeds -> no worker log line has the marker; the lines name event, type, company, subscriber and attempt', async () => {
    await drainOutbox(h);
    h.kit.reset();
    const m = marker('g028');
    let calls = 0;
    h.kit.on('one', () => {
      calls += 1;
      if (calls === 1) throw new Error('subscriber failed once');
    });
    const { eventId } = await commitEvent(h, { payload: { secret: m } });
    await withWorker(h, {}, async (w) => {
      await w.worker.runOnce();
      await waitUntilDue(h, eventId);
      await w.worker.runOnce();
    });
    expect(calls).toBe(2);
    expect((await h.ownerQuery(`SELECT status FROM intelligence.event_outbox WHERE event_id = $1`, [eventId])).rows).toEqual([{ status: 'delivered' }]);
    // Primary: two WARN lines about the event (the subscriber's failure and the scheduled retry), no ERROR line, every
    // one naming the event, its type and the company; the failure line also names the subscriber and the attempt.
    const warn = h.logs.lines().filter((l) => l.eventId === eventId && l.level === 'WARN');
    expect(warn).toHaveLength(2);
    expect(h.logs.lines().filter((l) => l.eventId === eventId && l.level === 'ERROR')).toEqual([]);
    for (const line of warn) expect(line).toMatchObject({ eventId, eventType: 'GateProbeRecorded', companyId: h.ids.companyA, attempt: 1 });
    expect(warn.filter((l) => l.subscriber === 'gate_alpha.one')).toHaveLength(1);
    // Secondary: the wording.
    expect(warn.map((l) => l.message).sort()).toEqual(['Event delivery failed; it will be retried', 'Subscriber failed']);
    expect(h.logs.leaks([m]), 'the payload marker was logged').toEqual([]);
  });
});

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('G0-29 log structure and correlation (4.7; R2-13)', () => {
  it('G0-29: request lines for /health, an unknown path, a probe route with its own line, and a 300-character route', async () => {
    const token = tokenFor();
    const clientId = marker('g029-reqid');
    const cases: Array<{ name: string; send: () => request.Test; expectedRoute: string; level: string; authenticated: boolean }> = [
      { name: 'health', send: () => request(h.api.app).get('/health'), expectedRoute: '/health', level: 'DEBUG', authenticated: false },
      { name: 'unknown', send: () => request(h.api.app).get('/api/v1/nothing?q=secret-query').set('Authorization', bearer(token)), expectedRoute: '<unmatched>', level: 'INFO', authenticated: true },
      { name: 'own line', send: () => request(h.api.app).get('/api/v1/__probe/logs').set('Authorization', bearer(token)).set('X-Request-Id', clientId), expectedRoute: '/api/v1/__probe/logs', level: 'INFO', authenticated: true },
      { name: 'long route', send: () => request(h.api.app).get(`/api/v1/__probe${LONG_ROUTE_SEGMENT}`).set('Authorization', bearer(token)), expectedRoute: LONG_ROUTE_TEMPLATE.slice(0, 256), level: 'INFO', authenticated: true },
    ];
    for (const c of cases) {
      h.logs.clear();
      const res = await c.send();
      const [line] = await requestLines();
      expect(line, c.name).toMatchObject({ level: c.level, method: 'GET', route: c.expectedRoute, statusCode: res.status });
      expect(typeof line!.timestamp === 'string' && ISO.test(line!.timestamp), `${c.name}: timestamp ${String(line!.timestamp)}`).toBe(true);
      expect(typeof line!.requestId).toBe('string');
      expect(typeof line!.durationMs).toBe('number');
      expect(line!.requestId, `${c.name}: logged requestId equals the X-Request-Id header`).toBe(res.headers['x-request-id']);
      expect(res.headers['x-request-id']).not.toBe(clientId); // never the value the client sent
      if (c.authenticated) expect(line).toMatchObject({ companyId: h.ids.companyA, userId: h.ids.userU1 });
      else {
        expect(line!.companyId).toBeUndefined();
        expect(line!.userId).toBeUndefined();
      }
      expect(JSON.stringify(line)).not.toContain('secret-query'); // never a raw path or query string
      if (c.name === 'own line') {
        const own = h.logs.withMessage('probe own line');
        expect(own).toHaveLength(1);
        expect(own[0]!.requestId).toBe(line!.requestId); // the route's own line carries the same requestId
      }
    }
    // The 300-character route was logged truncated to exactly 256 characters.
    expect(LONG_ROUTE_TEMPLATE).toHaveLength(300);
  });

  it('G0-29: the route is a template and never carries a path parameter value', async () => {
    const token = tokenFor();
    const id = randomUUID();
    await request(h.api.app).get(`/api/v1/__probe/items/${id}`).set('Authorization', bearer(token));
    const [line] = await requestLines();
    expect(line!.route).toBe('/api/v1/__probe/items/:id');
    expect(JSON.stringify(line)).not.toContain(id);
  });
});

describe('G0-30 error envelope and response headers (6.2, 6.3; R2-15, RP-07)', () => {
  const ORIGIN = 'https://evil.example';
  const CSP = "default-src 'none'; frame-ancestors 'none'";
  const sensitive = (res: { headers: http.IncomingHttpHeaders }) => Object.keys(res.headers).filter((k) => k.startsWith('access-control-') || k === 'x-powered-by');

  const expectHeaders = (res: { headers: http.IncomingHttpHeaders }, label: string): void => {
    expect(res.headers['cache-control'], label).toBe('no-store');
    expect(res.headers['x-content-type-options'], label).toBe('nosniff');
    expect(res.headers['referrer-policy'], label).toBe('no-referrer');
    expect(res.headers['x-frame-options'], label).toBe('DENY');
    expect(res.headers['content-security-policy'], label).toBe(CSP);
    expect(res.headers['content-type'], label).toMatch(/^application\/json; charset=utf-8$/);
    expect(sensitive(res), `${label}: X-Powered-By or an Access-Control header`).toEqual([]);
  };

  const expectEnvelope = (res: { status: number; body: any; headers: http.IncomingHttpHeaders; text: string }, status: number, code: string, label: string): void => {
    expect(res.status, label).toBe(status);
    expect(Object.keys(res.body), label).toEqual(['error']);
    expect(Object.keys(res.body.error).sort(), label).toEqual(['code', 'details', 'message', 'requestId']);
    expect(res.body.error.code, label).toBe(code);
    expect(typeof res.body.error.details, label).toBe('object');
    expect(res.body.error.details, label).not.toBeNull();
    expect(res.body.error.requestId, label).toBe(res.headers['x-request-id']);
    expect(res.text, `${label}: a stack trace`).not.toMatch(/\bat .*\(.*:\d+:\d+\)|stack/i);
  };

  it('G0-30: statuses 400, 401, 404, 413, 415 and 500, each sent with an Origin header, give the exact envelope and the headers', async () => {
    const token = tokenFor();
    const auth = bearer(token);
    const app = h.api.app;
    const cases: Array<[string, request.Test, number, string]> = [
      ['400', request(app).post('/api/v1/__probe/echo').set('Authorization', auth).set('Origin', ORIGIN).set('Content-Type', 'application/json').send('{broken'), 400, 'MALFORMED_JSON'],
      ['401', request(app).get('/api/v1/__probe/context').set('Origin', ORIGIN), 401, 'UNAUTHENTICATED'],
      ['404', request(app).get('/api/v1/nothing').set('Authorization', auth).set('Origin', ORIGIN), 404, 'NOT_FOUND'],
      ['413', request(app).post('/api/v1/__probe/echo').set('Authorization', auth).set('Origin', ORIGIN).set('Content-Type', 'application/json').send(`{"pad":"${'x'.repeat(1_100_000)}"}`), 413, 'PAYLOAD_TOO_LARGE'],
      ['415', request(app).post('/api/v1/__probe/echo').set('Authorization', auth).set('Origin', ORIGIN).set('Content-Type', 'application/json; charset=x-unknown').send(Buffer.from('{}')), 415, 'UNSUPPORTED_MEDIA_TYPE'],
      ['500', request(app).post('/api/v1/__probe/throws').set('Authorization', auth).set('Origin', ORIGIN).send({}), 500, 'INTERNAL_ERROR'],
    ];
    for (const [label, req, status, code] of cases) {
      const res = await req;
      expectEnvelope(res, status, code, label);
      expectHeaders(res, label);
    }
    // A 500 says the same generic thing even though the thrown error said something else ("internal").
    const failure = await request(app).post('/api/v1/__probe/throws').set('Authorization', auth).send({});
    expect(failure.body.error.message).toBe(GENERIC_500);
    // The 401 carries WWW-Authenticate (6.2).
    expect((await request(app).get('/api/v1/__probe/context')).headers['www-authenticate']).toBe('Bearer');
  });

  it('G0-30: the portal surface, /health and the frontend-only 503 carry the same headers', async () => {
    const portal = await request(h.api.app).get('/portal/v1/__probe/context').set('Origin', ORIGIN);
    expectEnvelope(portal, 401, 'UNAUTHENTICATED', 'portal 401');
    expectHeaders(portal, 'portal 401');
    const health = await request(h.api.app).get('/health').set('Origin', ORIGIN);
    expect(health.status).toBe(200);
    expectHeaders(health, '/health');
    const frontendOnly = await h.buildApp({ env: frontendOnlyEnv() });
    const unconfigured = await request(frontendOnly.app).get('/api/v1/x').set('Origin', ORIGIN);
    expectEnvelope(unconfigured, 503, 'BACKEND_NOT_CONFIGURED', '503');
    expectHeaders(unconfigured, '503');
    const portalUnconfigured = await request(frontendOnly.app).get('/portal/v1/x').set('Origin', ORIGIN);
    expectEnvelope(portalUnconfigured, 503, 'BACKEND_NOT_CONFIGURED', 'portal 503');
  });

  it('G0-30: a frontend path has no X-Powered-By and no Access-Control-* header, and no frame-denial header (so the Replit preview works)', async () => {
    const built = await h.buildApp();
    built.app.use((_req, res) => {
      res.status(200).type('html').send('<html><body>FRONTEND-SENTINEL</body></html>');
    });
    const res = await request(built.app).get('/portal/projects').set('Origin', ORIGIN);
    expect(res.status).toBe(200);
    expect(res.text).toContain('FRONTEND-SENTINEL');
    expect(sensitive(res)).toEqual([]);
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.headers['x-request-id']).toBeDefined(); // X-Request-Id is on every response (6.2)
  });
});
