/**
 * Harness smoke test (not a spec row): proves the support layer itself works against the test database,
 * so the gate tests built on it fail for the platform's reasons and not the harness's.
 *
 * It checks the fixtures, the probe modules (routes, public route, catalogue, subscribers), the log capture, the
 * statement recorder, and the app and worker builders, each against the real platform and the real database.
 */
import { sql } from 'drizzle-orm';
import { existsSync, mkdtempSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, recordStatements, type Harness } from '../../support/harness.ts';
import { platformToken } from '../../support/keys.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES, PROBE_MODULES, PROBE_SUBSCRIBERS, portalAuthorityStub, userAuthorityStub, withPlatformStubs } from '../../support/probe-modules.ts';
import { tenantStatusPort, userAuthorityPort } from '../../../platform/index.ts';
import { bind, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { PROBE_PATHS } from '../../support/token-cases.ts';
import { GATE_SESSION_IDS, syntheticEmail } from '../../support/ids.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { countSecretLines, createLogCapture, createdCaptures } from '../../support/log-capture.ts';
import { sweepStaleTempDirs } from '../../support/temp-app.ts';
import { assertGrantsIntact, withAuditInsertRevoked } from '../../support/unit-helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

afterAll(async () => {
  await h?.close();
});

const token = (role: 'ceo' | 'pm' | 'worker' = 'pm'): string =>
  platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role, email: syntheticEmail('smoke') });

describe('harness smoke: app, probe routes, log capture', () => {
  it('HARNESS(health): the full-mode app answers /health from the test database', async () => {
    const res = await request(h.api.app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', mode: 'full' });
  });

  it('HARNESS(context): a valid token reaches the probe route; the request line is captured at INFO with the route template', async () => {
    h.logs.clear();
    const t = token();
    const res = await request(h.api.app).get(PROBE_PATHS.apiContext).set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      companyId: h.ids.companyA,
      actor: { kind: 'user', userId: h.ids.userU1, role: 'pm' },
      causation: null,
    });
    expect(h.kit.runs('context')).toBeGreaterThanOrEqual(1);
    const requestLines = h.logs.withMessage('request').filter((l) => l.route === PROBE_PATHS.apiContext);
    expect(requestLines).toHaveLength(1);
    expect(requestLines[0]).toMatchObject({ level: 'INFO', method: 'GET', statusCode: 200, companyId: h.ids.companyA, userId: h.ids.userU1 });
    expect(h.logs.leaks([t])).toEqual([]);
  });

  it('HARNESS(401): no token is refused and the probe handler does not run', async () => {
    const before = h.kit.runs('context');
    const res = await request(h.api.app).get(PROBE_PATHS.apiContext);
    expect(res.status).toBe(401);
    expect(h.kit.runs('context')).toBe(before);
  });

  it('HARNESS(namespaces): Alpha middleware runs on Alpha paths only; the public route needs no token', async () => {
    const alpha = await request(h.api.app).get('/api/v1/__alpha/ping').set('Authorization', `Bearer ${token()}`);
    expect(alpha.status).toBe(200);
    expect(alpha.headers['x-alpha']).toBe('1');
    const beta = await request(h.api.app).get('/api/v1/__beta/x').set('Authorization', `Bearer ${token()}`);
    expect(beta.status).toBe(200);
    expect(beta.headers['x-alpha']).toBeUndefined();
    const pub = await request(h.api.app).post('/api/v1/__alpha/login');
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({ public: true });
  });
});

describe('harness smoke: unit of work, statement recorder, worker', () => {
  it('HARNESS(unit): a unit writes probe_state, an audit entry and an outbox event, and commits', async () => {
    const ctx = h.userContext();
    const id = crypto.randomUUID();
    await h.run(PROBE_MODULES.alpha, ctx, async (uow) => {
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${id}, ${ctx.companyId}, 'smoke')`);
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id });
      await uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id, payload: { n: 1 } });
    });
    const state = await h.ownerQuery('SELECT 1 FROM gate_test.probe_state WHERE id = $1', [id]);
    const audit = await h.ownerQuery('SELECT actor_role FROM audit.audit_entries WHERE source_object_id = $1', [id]);
    const outbox = await h.ownerQuery('SELECT status, source_module FROM intelligence.event_outbox WHERE source_object_id = $1', [id]);
    expect(state.rowCount).toBe(1);
    expect(audit.rows).toEqual([{ actor_role: 'pm' }]);
    expect(outbox.rows).toEqual([{ status: 'pending', source_module: PROBE_MODULES.alpha }]);
  });

  it('HARNESS(statements): one write is BEGIN, INSERT, the integrity SELECT, COMMIT on the recorded client', async () => {
    const recorded = recordStatements(h.pools.app);
    const built = await h.buildApp({ db: recorded.pool });
    const ctx = h.userContext();
    await built.registries!.runner.run(PROBE_MODULES.alpha, ctx, async (uow) => {
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: crypto.randomUUID() });
    });
    const kinds = recorded.statements.map((s) => s.trim().split(/\s+/)[0]!.toUpperCase());
    expect(kinds).toEqual(['BEGIN', 'INSERT', 'SELECT', 'COMMIT']);
  });

  it('HARNESS(worker): a committed event is delivered to both probe subscribers, once each, with the envelope', async () => {
    const ctx = h.userContext();
    const id = crypto.randomUUID();
    h.kit.reset();
    // One cycle claims one batch, oldest first: what earlier files left undelivered would fill it.
    await drainOutbox(h);
    const eventId = await h.run(PROBE_MODULES.alpha, ctx, (uow) =>
      uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id, payload: { n: 2 } }),
    );
    const w = await h.createTestWorker();
    try {
      await w.worker.runOnce();
    } finally {
      await w.stop();
    }
    const one = h.kit.callsOf(PROBE_SUBSCRIBERS.one);
    const two = h.kit.callsOf(PROBE_SUBSCRIBERS.two);
    expect(one.filter((c) => c.event.eventId === eventId)).toHaveLength(1);
    expect(two.filter((c) => c.event.eventId === eventId)).toHaveLength(1);
    const call = one.find((c) => c.event.eventId === eventId)!;
    expect(call.event).toMatchObject({ eventType: PROBE_EVENT_TYPES.plain, eventVersion: '1.0', companyId: h.ids.companyA, actorId: h.ids.userU1 });
    const row = await h.ownerQuery('SELECT status FROM intelligence.event_outbox WHERE event_id = $1', [eventId]);
    expect(row.rows).toEqual([{ status: 'delivered' }]);
  });
});

describe('harness smoke: the grant check that runs before every file', () => {
  it('HARNESS(grants): passes with the 3.5 grants intact and fails, naming the grant, while one is revoked', async () => {
    await expect(assertGrantsIntact(h)).resolves.toBeUndefined();
    await withAuditInsertRevoked(h, async () => {
      await expect(assertGrantsIntact(h)).rejects.toThrow(/ledger_app INSERT on audit\.audit_entries/);
    });
    await expect(assertGrantsIntact(h)).resolves.toBeUndefined();
  });
});

describe('harness smoke: stale temp directories', () => {
  it('HARNESS(sweep): a ledger-gate-* directory older than the limit is removed, a fresh one is kept', () => {
    const stale = mkdtempSync(join(tmpdir(), 'ledger-gate-sweep-'));
    const fresh = mkdtempSync(join(tmpdir(), 'ledger-gate-sweep-'));
    const old = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(stale, old, old);
    try {
      expect(sweepStaleTempDirs(10 * 60 * 1000, true)).toBeGreaterThanOrEqual(1);
      expect(existsSync(stale)).toBe(false);
      expect(existsSync(fresh)).toBe(true);
    } finally {
      sweepStaleTempDirs(-1, true); // removes our fresh one too
    }
  });
});

describe('harness smoke: the secret sweep', () => {
  it('HARNESS(secrets): the sweep counts lines holding a secret and says nothing else; leaks() returns positions only', async () => {
    const capture = createLogCapture();
    const fake = `fake-secret-${crypto.randomUUID()}`;
    capture.destination.write(JSON.stringify({ message: `a line with ${fake} in it` }) + '\n');
    capture.destination.write(JSON.stringify({ message: 'a clean line' }) + '\n');
    expect(countSecretLines([capture], [fake])).toBe(1);
    expect(countSecretLines([capture], ['absent-secret-value-1234'])).toBe(0);
    // A short secret is matched only in URL position.
    expect(countSecretLines([capture], ['line'])).toBe(0);
    expect(capture.leaks(['x', fake])).toEqual([{ marker: 1, line: 0 }]);
    // Remove it from the registry: it was created on purpose to hold a (fake) secret.
    createdCaptures.splice(createdCaptures.indexOf(capture), 1);
  });
});

describe('harness smoke: the PEM header needle', () => {
  it('HARNESS(pem): a captured -----BEGIN line makes close() throw, with the count only', async () => {
    const other = await createHarness();
    other.logs.destination.write(JSON.stringify({ message: '-----BEGIN PRIVATE KEY----- pretend' }) + '\n');
    const error = (await other.close().then(() => undefined, (e: unknown) => e)) as Error | undefined;
    expect(error, 'the sweep did not fire').toBeInstanceOf(Error);
    expect(error!.message).toMatch(/^gate: 1 captured log line\(s\)/);
    expect(error!.message.includes('-----BEGIN')).toBe(false);
  });
});

describe('harness smoke: the platform.tenantStatus stub', () => {
  it('HARNESS(tenant-status): the accessor answers active for a gate company', async () => {
    const port = h.api.registries?.platformPorts.tenantStatus();
    expect(port).toBeDefined();
    for (const companyId of [h.ids.companyA, h.ids.companyB]) {
      const status = await h.run(PROBE_MODULES.probe, h.userContext({ companyId }), (uow) => port!.getStatus(uow));
      expect(status).toBe('active');
    }
  });

  it('HARNESS(tenant-status): a module list that provides the port gets no stub', async () => {
    const own: ModuleRegistration = {
      name: 'gate_own_tenant',
      providesPorts: [
        bind(tenantStatusPort, () => ({
          getStatus: async () => 'suspended' as const,
          getStatusAndVersion: async () => ({ status: 'suspended' as const, lifecycleVersion: 1 }),
        })),
      ],
    };
    // No status stub beside its own binding; the two authority stubs are still added.
    expect(withPlatformStubs([own])).toEqual([own, userAuthorityStub, portalAuthorityStub]);
    const built = await h.buildApp({ modules: [own] });
    const port = built.registries!.platformPorts.tenantStatus()!;
    await expect(h.run(PROBE_MODULES.probe, h.userContext(), (uow) => port.getStatus(uow))).resolves.toBe('suspended');
  });
});

describe('harness smoke: the platform.userAuthority stub', () => {
  const ownAuthority: ModuleRegistration = {
    name: 'gate_own_identity',
    providesPorts: [bind(userAuthorityPort, () => ({ check: async () => null, lockAndConfirm: async () => undefined }))],
  };

  it('HARNESS(user-authority): each stub is added only when its own port has no provider', () => {
    const statusStubOnly = withPlatformStubs([ownAuthority]);
    expect(statusStubOnly).toHaveLength(3);
    expect(statusStubOnly[1]!.providesPorts!.map((b) => b.token.name)).toEqual([tenantStatusPort.name]);
    expect(statusStubOnly[2]).toBe(portalAuthorityStub);
    const both = [...statusStubOnly];
    expect(withPlatformStubs(both)).toEqual(both);
  });

  it('HARNESS(user-authority): the role comes from the fixed session id; an unknown one has no session', async () => {
    const port = h.api.registries!.platformPorts.userAuthority()!;
    const check = (sessionId: string) =>
      h.run(PROBE_MODULES.probe, h.userContext(), (uow) => port.check(uow, h.ids.userU1, sessionId));
    for (const role of ['ceo', 'pm', 'worker'] as const) {
      await expect(check(GATE_SESSION_IDS[role])).resolves.toEqual({
        status: 'active',
        role,
        session: { live: true, tenantLifecycleVersion: Number.MAX_SAFE_INTEGER },
      });
    }
    await expect(check(h.ids.userU1)).resolves.toMatchObject({ session: null });
  });

  it('HARNESS(user-authority): lockAndConfirm accepts the role in the context and refuses any other', async () => {
    const port = h.api.registries!.platformPorts.userAuthority()!;
    const confirm = () => h.run(PROBE_MODULES.probe, h.userContext({ role: 'pm' }), (uow) => port.lockAndConfirm(uow, ['pm']));
    await expect(confirm()).resolves.toBeUndefined();
    await expect(
      h.run(PROBE_MODULES.probe, h.userContext({ role: 'worker' }), (uow) => port.lockAndConfirm(uow, ['ceo', 'pm'])),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
