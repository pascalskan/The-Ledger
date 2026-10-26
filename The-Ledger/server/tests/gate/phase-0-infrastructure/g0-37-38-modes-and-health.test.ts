/**
 * G0-37 (frontend-only mode) and G0-38 (health).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.10 (G0-37, G0-38), 4.6 (modes), PS-04, PS-08, 9.13.
 */
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import express from 'express';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FullApiConfig } from '../../../platform/config/index.ts';
import { createRuntimePool, loadApiConfig, testDatabase } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { Latch, bounded } from '../../support/latch.ts';
import { spyOnPgConstructors } from '../../support/pg-spy.ts';
import { apiEnv, frontendOnlyEnv, testUrls, urlParts } from '../../support/test-env.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h.close();
});

/** Records connections opened to one TCP port (the database's). */
function watchPort(port: number): { connections: unknown[][]; restore(): void } {
  const proto = net.Socket.prototype;
  const original = proto.connect;
  const connections: unknown[][] = [];
  proto.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = args[0] as { port?: number } | number | undefined;
    const target = typeof first === 'object' && first !== null ? first.port : first;
    if (target === port) connections.push(args);
    return (original as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof proto.connect;
  return {
    connections,
    restore() {
      proto.connect = original;
    },
  };
}

describe('G0-37 frontend-only mode (4.6; D-13)', () => {
  it('G0-37: NODE_ENV=development and none of the four variables -> /api and /portal/v1 are 503 BACKEND_NOT_CONFIGURED; /health is ok; the frontend is reached; no pool, no socket, one WARN', async () => {
    const dbPort = urlParts(testUrls().app).port;
    const pools = spyOnPgConstructors();
    const sockets = watchPort(dbPort);
    try {
      h.logs.clear();
      const built = await h.buildApp({ env: frontendOnlyEnv() });
      expect(built.config.mode).toBe('frontend_only');
      let frontend = 0;
      // The sentinel frontend handler, mounted last (PS-02 step 5).
      built.app.use((_req, res) => {
        frontend += 1;
        res.status(200).type('html').send('<html><body>FRONTEND-SENTINEL</body></html>');
      });

      for (const path of ['/api/v1/x', '/api/foo', '/portal/v1/x']) {
        const res = await request(built.app).get(path);
        expect(res.status, path).toBe(503);
        expect(res.body.error, path).toMatchObject({ code: 'BACKEND_NOT_CONFIGURED', details: {} });
        expect(res.body.error.requestId, path).toBe(res.headers['x-request-id']);
        expect(res.headers['content-type'], path).not.toMatch(/html/);
      }
      const health = await request(built.app).get('/health');
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ status: 'ok', mode: 'frontend_only' });
      expect(frontend).toBe(0); // none of the above reached the frontend
      for (const path of ['/', '/portal/projects']) {
        const res = await request(built.app).get(path);
        expect(res.status, path).toBe(200);
        expect(res.text, path).toContain('FRONTEND-SENTINEL');
      }
      expect(frontend).toBe(2);

      expect(pools.poolCalls, 'a pool was constructed in frontend-only mode').toEqual([]);
      expect(sockets.connections, 'a connection to the database was opened in frontend-only mode').toEqual([]);
      const warnings = h.logs.atLevel('WARN');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.message).toBe('Backend not configured: running in frontend-only mode');
      expect(JSON.stringify(warnings[0])).not.toMatch(/postgres|MARK-|-----BEGIN/); // names, no values

      // Control: the watcher does see a connection to the database when one is made.
      const pool = createRuntimePool({ settings: testDatabase().app, logger: h.logger, expectedRole: 'ledger_app', max: 1 });
      try {
        await pool.withClient((c) => c.query('SELECT 1'));
      } finally {
        await pool.end();
      }
      expect(sockets.connections.length, 'the socket watcher is blind').toBeGreaterThan(0);
      expect(pools.poolCalls.length).toBeGreaterThan(0); // and the pool recorder sees constructions
    } finally {
      sockets.restore();
      pools.restore();
    }
  });
});

describe('G0-38 health (S-08; R2-15)', () => {
  const body = (res: { body: unknown }) => res.body as Record<string, unknown>;

  async function appOnPool(env: Record<string, string | undefined>) {
    const config = loadApiConfig(env, { loadDotEnv: false }) as FullApiConfig;
    const pool = createRuntimePool({ settings: config.database, logger: h.logger, expectedRole: 'ledger_app', max: 2 });
    const built = await h.buildApp({ env, db: pool });
    return { app: built.app, pool };
  }

  it('G0-38: full mode with a reachable test database -> 200 {"status":"ok","mode":"full"}, no other keys', async () => {
    const { app, pool } = await appOnPool(apiEnv());
    try {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(body(res)).toEqual({ status: 'ok', mode: 'full' });
    } finally {
      await pool.end();
    }
  });

  it('G0-38: full mode with the database URL pointing at a closed local port -> 503 {"status":"unavailable","mode":"full"} within 3 seconds, no other keys', async () => {
    // A port that is closed because we bound an ephemeral one on 127.0.0.1 and closed it (never a fixed port such
    // as 5000, which the Replit workspace's running app uses).
    const closed = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => resolve(port));
      });
    });
    const url = `postgresql://ledger_app:gate-placeholder-pw@127.0.0.1:${closed}/${testDatabase().database}`;
    const { app, pool } = await appOnPool(apiEnv({ LEDGER_APP_DATABASE_URL: url }));
    try {
      const started = Date.now();
      const res = await request(app).get('/health');
      const elapsed = Date.now() - started;
      expect(res.status).toBe(503);
      expect(body(res)).toEqual({ status: 'unavailable', mode: 'full' });
      expect(elapsed, `the 503 took ${elapsed} ms`).toBeLessThan(3000);
      expect(h.logs.leaks(['gate-placeholder-pw'])).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it('G0-38: 50 concurrent /health requests cause exactly one pool.connect call (the first check is held on a latch until all 50 are in flight)', async () => {
    const { app, pool } = await appOnPool(apiEnv());
    const latch = new Latch({ label: 'G0-38 first check' });
    let arrived = 0;
    // Counts requests as they enter the app; the 50th lets the held first check proceed.
    const counting = express();
    counting.use((_req, _res, next) => {
      arrived += 1;
      if (arrived === 50) latch.release();
      next();
    });
    counting.use(app);

    const proto = pg.Pool.prototype as unknown as { connect: (...a: unknown[]) => unknown };
    const hadOwn = Object.prototype.hasOwnProperty.call(proto, 'connect');
    const original = proto.connect;
    let connectCalls = 0;
    proto.connect = function (this: unknown, ...args: unknown[]) {
      connectCalls += 1;
      // Hold ONLY the first call; every later call (there must be none) would run straight through.
      if (connectCalls === 1) return latch.wait().then(() => original.apply(this, args));
      return original.apply(this, args);
    };
    const server = http.createServer(counting);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const responses = await bounded(
        Promise.all(Array.from({ length: 50 }, () => request(base).get('/health'))),
        20_000,
        '50 concurrent /health requests',
      );
      expect(responses.map((r) => r.status)).toEqual(new Array(50).fill(200));
      expect(arrived).toBe(50);
      expect(connectCalls, 'the health checks were not deduplicated').toBe(1);
    } finally {
      if (hadOwn) proto.connect = original;
      else delete (proto as { connect?: unknown }).connect;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  });
});
