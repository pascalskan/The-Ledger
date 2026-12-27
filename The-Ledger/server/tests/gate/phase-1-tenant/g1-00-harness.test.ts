/**
 * Harness smoke test for the Phase 1 additions (not a spec row): each helper works against the real platform and
 * database, AND can fail, so a later gate test that passes has really checked something. The tenant module does not
 * exist yet; stand-in modules take its place where one is needed.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bind, encodeCursor, tenantStatusPort, type ModuleRegistration } from '../../../platform/index.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { platformToken } from '../../support/keys.ts';
import { apiEnv, testUrls } from '../../support/test-env.ts';
import { countForbiddenLines, createLogCapture, discardCapture, forbidInLogs, takeForbiddenLines } from '../../support/log-capture.ts';
import { readBoundaryInputs } from '../../support/boundary-scanner.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { PROBE_EVENT_TYPES, PROBE_MODULES, PROBE_SUBSCRIBERS } from '../../support/probe-modules.ts';
import { analysePhase1 } from '../../support/phase1/boundary-rules.ts';
import { createFaultyPort } from '../../support/phase1/faulty-port.ts';
import { forbiddenBodies } from '../../support/phase1/forbidden-bodies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { ensureProbeListTable } from '../../support/phase1/probe-list-table.ts';
import { createListModule, createPolicyWatch, createTenantWatch, LifecycleProjection, POLICY_SUBSCRIBERS, TENANT_EVENT_TYPES, writeIfActive } from '../../support/phase1/probe-modules.ts';
import { grantsOn, withRevoked } from '../../support/phase1/revoke.ts';
import { rollbackProblems, spyOnStatements, type SpiedStatement } from '../../support/phase1/statement-spy.ts';
import { createPrng, holdRowLock, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { SCANNER_FIXTURES } from '../../support/phase1/scanner-fixtures.ts';
import { killChildren, spawnCli, startCli } from '../../support/phase1/spawn-cli.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { scriptIo, unsweptRuns } from '../../support/phase1/sweep-coverage.ts';
import { ceoBearer } from '../../support/phase1/tenant-app.ts';
import { PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';

let h: Harness;
const list = createListModule();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await h.pools.owner.withClient((client) => ensureProbeListTable(client));
});

afterAll(async () => {
  await h?.close();
});

async function probeRow(): Promise<string> {
  const id = randomUUID();
  await h.ownerQuery('INSERT INTO gate_test.probe_state (id, company_id) VALUES ($1, $2)', [id, h.ids.companyA]);
  return id;
}

describe('Phase 1 harness: lock timeout and race helpers', () => {
  it('P1-HARNESS(lock): the harness app gets API_LOCK_TIMEOUT_MS as its default lock timeout', async () => {
    const built = await h.buildApp({ env: apiEnv({ API_LOCK_TIMEOUT_MS: '200' }) });
    const id = await probeRow();
    const lock = await holdRowLock(h, 'SELECT id FROM gate_test.probe_state WHERE id = $1 FOR UPDATE', [id]);
    try {
      const blocked = built.registries!.runner.run(PROBE_MODULES.probe, h.userContext(), (uow) =>
        uow.tx.execute(sql`UPDATE gate_test.probe_state SET value = 'x' WHERE id = ${id}`),
      );
      // Without the default the unit waits for ever, and this times out instead.
      const error = await bounded(blocked.then(() => undefined, (e: unknown) => e), 3_000, 'the blocked unit');
      expect(JSON.stringify(error, ['code', 'cause'])).toContain('55P03');
    } finally {
      await lock.release();
    }
  });

  it('P1-HARNESS(lock waiters): a queued statement is seen, and release lets it through', async () => {
    const id = await probeRow();
    const lock = await holdRowLock(h, 'SELECT id FROM gate_test.probe_state WHERE id = $1 FOR UPDATE', [id]);
    const queued = h.run(PROBE_MODULES.probe, h.userContext(), (uow) =>
      uow.tx.execute(sql`UPDATE gate_test.probe_state SET value = 'x' WHERE id = ${id}`),
    );
    try {
      await waitForLockWaiters(h, 1);
    } finally {
      await lock.release();
    }
    await queued;
  });

  it('P1-HARNESS(lock no row): holding a lock on nothing is an error, not a silent no-op', async () => {
    await expect(holdRowLock(h, 'SELECT id FROM gate_test.probe_state WHERE id = $1 FOR UPDATE', [randomUUID()])).rejects.toThrow('matched no row');
  });

  it('P1-HARNESS(prng): the same seed gives the same run, and a failure names its seed', async () => {
    const take = (seed: number): number[] => {
      const prng = createPrng(seed);
      return [prng.next(), prng.next(), prng.int(0, 9)];
    };
    expect(take(7)).toEqual(take(7));
    expect(take(7)).not.toEqual(take(8));
    await expect(seededRuns('demo', 5, async (_prng, i) => expect(i).toBeLessThan(2), 100)).rejects.toThrow('run 3/5 with seed=102');
  });
});

describe('Phase 1 harness: faulty port, activity probe', () => {
  const tenantStandIn: ModuleRegistration = {
    name: 'gate_own_tenant',
    providesPorts: [
      bind(tenantStatusPort, () => ({
        getStatus: async () => 'active' as const,
        getStatusAndVersion: async () => ({ status: 'active' as const, lifecycleVersion: 1 }),
      })),
    ],
  };

  it('P1-HARNESS(faulty port): delegates, then holds, then throws', async () => {
    const faulty = createFaultyPort();
    const built = await h.buildApp({ modules: faulty.wrap([tenantStandIn]) });
    const port = built.registries!.platformPorts.tenantStatus()!;
    const ask = () => h.run(PROBE_MODULES.probe, h.userContext(), (uow) => port.getStatus(uow));
    await expect(ask()).resolves.toBe('active');

    const held = faulty.hold();
    const waiting = ask();
    // Held: it cannot settle, however long the unit's own round trips take.
    await expect(bounded(waiting, 300, 'the held lookup')).rejects.toThrow('did not settle');
    held.release();
    await expect(waiting).resolves.toBe('active');

    faulty.failWith(new Error('switched'));
    await expect(ask()).rejects.toThrow('switched');
    faulty.pass();
    await expect(ask()).resolves.toBe('active');
    expect(faulty.calls).toBe(4);
  });

  it('P1-HARNESS(faulty port): getStatusAndVersion is counted, faulted and delegated too', async () => {
    const faulty = createFaultyPort();
    const built = await h.buildApp({ modules: faulty.wrap([tenantStandIn]) });
    const port = built.registries!.platformPorts.tenantStatus()!;
    const ask = () => h.run(PROBE_MODULES.probe, h.userContext(), (uow) => port.getStatusAndVersion!(uow));
    await expect(ask()).resolves.toEqual({ status: 'active', lifecycleVersion: 1 });
    faulty.failWith(new Error('switched'));
    await expect(ask()).rejects.toThrow('switched');
    expect(faulty.calls).toBe(2);
  });

  it('P1-HARNESS(faulty port): wrapping a list with no provider fails', () => {
    expect(() => createFaultyPort().wrap(h.kit.modules)).toThrow('nothing to wrap');
  });

  it('P1-HARNESS(activity probe): the row is written only when the check passes', async () => {
    const written = async (id: string): Promise<number> => (await h.ownerQuery('SELECT 1 FROM gate_test.probe_state WHERE id = $1', [id])).rows.length;
    const ok = randomUUID();
    await h.run(PROBE_MODULES.probe, h.userContext(), (uow) => writeIfActive(uow, ok, async () => undefined));
    expect(await written(ok)).toBe(1);
    const refused = randomUUID();
    const attempt = h.run(PROBE_MODULES.probe, h.userContext(), (uow) =>
      writeIfActive(uow, refused, async () => {
        throw new Error('not active');
      }),
    );
    await expect(attempt).rejects.toThrow('not active');
    expect(await written(refused)).toBe(0);
  });
});

describe('Phase 1 harness: probe routes and subscribers', () => {
  it('P1-HARNESS(list): pages in (created_at, id) order, only the caller tenant, and refuses a foreign key in the cursor', async () => {
    const built = await h.buildApp({ modules: [list.module] });
    const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
    for (const [companyId, id] of [...ids.map((i) => [h.ids.companyA, i]), [h.ids.companyB, randomUUID()]]) {
      await h.ownerQuery("INSERT INTO gate_test.probe_list (id, company_id, created_at) VALUES ($1, $2, '2026-01-01 00:00:00.000001+00')", [id, companyId]);
    }
    const first = await request(built.app).get('/api/v1/__list?limit=2').set('Authorization', ceoBearer(h, h.ids.companyA));
    expect(first.status).toBe(200);
    const second = await request(built.app)
      .get(`/api/v1/__list?limit=2&cursor=${first.body.pagination.nextCursor}`)
      .set('Authorization', ceoBearer(h, h.ids.companyA));
    expect([...first.body.data, ...second.body.data].map((r: { id: string }) => r.id)).toEqual(ids);
    expect(second.body.pagination).toEqual({ nextCursor: null, hasMore: false, limit: 2 });
    const forged = encodeCursor({ createdAt: '2026-01-01 00:00:00+00', id: ids[0]!, companyId: h.ids.companyB });
    const refused = await request(built.app).get(`/api/v1/__list?cursor=${forged}`).set('Authorization', ceoBearer(h, h.ids.companyA));
    expect(refused.status).toBe(400);
    expect(list.runs()).toBe(3);
  });

  it('P1-HARNESS(projection): a redelivery and a stale version change nothing', () => {
    const projection = new LifecycleProjection();
    const event = (eventId: string, eventType: string, lifecycleVersion: number) => ({ eventId, eventType, companyId: h.ids.companyA, payload: { lifecycleVersion } });
    projection.apply(event('e2', 'TenantSuspended', 3));
    projection.apply(event('e1', 'TenantReactivated', 2));
    projection.apply(event('e2', 'TenantSuspended', 3));
    expect(projection.state(h.ids.companyA)).toEqual({ status: 'suspended', version: 3 });
    expect(projection.seen.map((s) => s.eventId)).toEqual(['e2', 'e1']);
  });

  it('P1-HARNESS(watchers): both sets of subscribers build in a worker and receive a delivered event', async () => {
    const policy = createPolicyWatch();
    const tenant = createTenantWatch();
    const events: ModuleRegistration = {
      name: 'gate_tenant_events',
      producesEvents: TENANT_EVENT_TYPES.map((type) => ({ type, jobRequired: false })),
    };
    // rows other files left undelivered would fill the one batch this test runs
    await drainOutbox(h);
    const worker = await h.createTestWorker({ modules: [...h.kit.modules, events, tenant.module, policy.module] });
    expect(worker.registries.subscribers.subscribersFor('TenantSuspended').map((s) => s.subscriber.tenantStatusPolicy).sort()).toEqual(['active_only', 'any']);
    const eventId = await h.run(PROBE_MODULES.alpha, h.userContext(), (uow) =>
      uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } }),
    );
    await worker.worker.runOnce();
    await worker.stop();
    expect(policy.calls.filter((c) => c.eventId === eventId).map((c) => c.subscriber).sort()).toEqual([POLICY_SUBSCRIBERS.activeOnly, POLICY_SUBSCRIBERS.any]);
    expect(h.kit.callsOf(PROBE_SUBSCRIBERS.one).length).toBeGreaterThan(0);
  });
});

describe('Phase 1 harness: table FB, the log sweep, the spawned CLI', () => {
  it('P1-HARNESS(FB): every id from FB-1 to FB-21 is there, as sendable JSON', () => {
    const bodies = forbiddenBodies({ companyB: h.ids.companyB, marker: 'ZQX-fb' });
    expect([...new Set(bodies.map((b) => b.id))]).toEqual(Array.from({ length: 21 }, (_, i) => `FB-${i + 1}`));
    for (const b of bodies) expect(() => JSON.parse(b.body) as unknown).not.toThrow();
    expect((JSON.parse(bodies.find((b) => b.id === 'FB-15')!.body) as { legalName: string }).legalName).toHaveLength(201);
  });

  it('P1-HARNESS(log sweep): a leaking line is counted, a clean one is not', () => {
    // A private capture, taken out of the close() sweep, so this deliberate leak does not fail the file.
    const clean = createLogCapture();
    const leaking = createLogCapture();
    const value = marker('smoke');
    clean.destination.write('{"message":"fine"}\n');
    leaking.destination.write(`{"message":"${value}"}\n`);
    expect(countForbiddenLines([clean])).toBe(0);
    expect(countForbiddenLines([leaking])).toBe(1);
    expect(() => forbidInLogs('a')).toThrow('at least 6');
    leaking.clear();
    discardCapture(leaking);
  });

  it('P1-HARNESS(log sweep): closing a harness fails when one of its captures leaked', async () => {
    const other = await createHarness();
    const value = marker('close');
    other.logger.info({ note: value }, 'a deliberately leaking line');
    await expect(other.close()).rejects.toThrow('forbidden string');
  });

  it('P1-HARNESS(log sweep): a minted token, even tampered, is a forbidden string', () => {
    const capture = createLogCapture();
    const token = platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email: syntheticEmail('sweep') });
    capture.destination.write(`{"authorization":"${token.slice(0, -4)}AAAA"}\n`);
    expect(countForbiddenLines([capture])).toBe(1);
    discardCapture(capture);
  });

  // The hook fails this test; `it.fails` turns that into a pass, and without the hook it would fail.
  it.fails('P1-HARNESS(per-test sweep): a test that leaks a forbidden string is failed', () => {
    createLogCapture().destination.write(`{"message":"${marker('per-test')}"}\n`);
  });

  it('P1-HARNESS(per-test sweep): and the line is reported once, not against later tests', () => {
    expect(takeForbiddenLines()).toBe(0);
  });

  it('P1-HARNESS(sweep coverage): every Phase 1 gate file runs apps, workers and scripts with a capture', () => {
    const dir = new URL('./', import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith('.test.ts'));
    expect(files).toContain('g1-00-harness.test.ts');
    for (const name of files) expect(unsweptRuns(readFileSync(new URL(name, dir), 'utf8')), name).toEqual([]);
  });

  // The hook and the list of forbidden strings come with an import; a file without one would be swept for less.
  it('P1-HARNESS(sweep coverage): every Phase 1 gate file installs the sweep', () => {
    const dir = new URL('./', import.meta.url);
    const without = readdirSync(dir)
      .filter((name) => name.endsWith('.test.ts'))
      .filter((name) => !/from '\.\.\/\.\.\/support\/harness\.ts'|'\.\.\/\.\.\/support\/phase1\/sweep\.ts'/.test(readFileSync(new URL(name, dir), 'utf8')));
    expect(without).toEqual([]);
  });

  it.each([
    ['an app without a logger', 'createApiApp({ config });'],
    ['an entry point without a logger', 'await startWorker({ modules: [], env });'],
    ['a logger that writes to stdout', "const l = createLogger({ service: 'api' });"],
    ['a logger on another destination', "const l = createLogger({ service: 'api', destination: process.stdout });"],
    ['a pino logger of its own', "import pino from 'pino';"],
    ['the script run without scriptIo', "import { run } from '../../../scripts/tenant.ts';\nawait run([], io);"],
    ['a script logger without a destination', "createScriptLogger('info');"],
    ['a process of its own', "import { spawn } from 'node:child_process';"],
  ])('P1-HARNESS(sweep coverage): %s is reported', (_name, source) => {
    expect(unsweptRuns(source)).toHaveLength(1);
  });

  it('P1-HARNESS(sweep coverage): the same calls with a capture pass', () => {
    const source = [
      "const c = createLogCapture(); const logger = createLogger({ service: 'api', destination: c.destination });",
      'createApiApp({ config, logger }); await startApi({ modules: [], logger });',
      "import { run } from '../../../scripts/tenant.ts'; await run([], scriptIo(env, c).io);",
    ].join('\n');
    expect(unsweptRuns(source)).toEqual([]);
  });

  it('P1-HARNESS(script io): output written in pieces reaches the sweep as whole lines', () => {
    const capture = createLogCapture();
    const run = scriptIo({ A: 'b' }, capture);
    run.io.stdout.write('{"outcome":');
    run.io.stdout.write('"ok"}\n');
    run.io.stderr.write('tail');
    expect(run.stdout()).toBe('{"outcome":"ok"}\n');
    expect(run.stderr()).toBe('tail');
    expect(capture.raw()).toEqual(['{"outcome":"ok"}', 'tail']);
  });

  it('P1-HARNESS(spawn): the child has no VITEST, reports variable names, and an unhandled rejection exits 4', async () => {
    const script = 'server/tests/support/phase1/fixtures-smoke.cli.ts';
    const env = { SOME_OTHER_SECRET: 'x', VITEST: '1', NODE_ENV: 'development' };
    const capture = createLogCapture();
    const plain = await spawnCli({ script, env, capture });
    expect(plain.code).toBe(0);
    expect(plain.variablesAtExit).toContain('SOME_OTHER_SECRET');
    expect(plain.variablesAtStart).toContain('SOME_OTHER_SECRET');
    expect(plain.secretHits).toBe(0);
    expect(plain.variablesAtExit?.filter((n) => n.startsWith('VITEST'))).toEqual([]);
    expect(plain.variablesAtExit).not.toContain('LEDGER_APP_DATABASE_URL_TEST');
    expect(testUrls().app).toBeTruthy(); // the harness's own variables are untouched
    const crashed = await spawnCli({ script, args: ['wait'], env, capture, forceRejection: true });
    expect(crashed.code).toBe(4);
    expect(crashed.stderr).toContain('Unhandled promise rejection');
  }, PROCESS_TEST_TIMEOUT_MS);

  it('P1-HARNESS(spawnCli): runs outside the app folder, takes secrets out of the output, and kills what a test leaves', async () => {
    const script = 'server/tests/support/phase1/fixtures-smoke.cli.ts';
    const capture = createLogCapture();
    const planted = 'gate-planted-secret-value';
    const echoed = await spawnCli({ script, args: ['echo', planted], env: { SOME_OTHER_SECRET: planted }, capture });
    expect({ code: echoed.code, stdout: echoed.stdout, secretHits: echoed.secretHits }).toEqual({ code: 0, stdout: 'ready\nno-dotenv\n<secret>\n', secretHits: 1 });
    const running = startCli({ script, args: ['wait'], env: {}, capture });
    await killChildren(); // what the after-each hook does when a test fails while its child runs
    expect((await running.done).code).not.toBe(0);
    expect(() => process.kill(running.pid!, 0)).toThrow();
  }, PROCESS_TEST_TIMEOUT_MS);
});

describe('Phase 1 harness: the G1-24 rules', () => {
  it.each(SCANNER_FIXTURES.map((fixture) => [fixture.id, fixture] as const))('P1-HARNESS(%s): flagged by its rule only', (_id, fixture) => {
    const rules = analysePhase1([{ path: fixture.path, text: fixture.text }]).map((v) => v.rule);
    expect([...new Set(rules)]).toEqual(fixture.rule === undefined ? [] : [fixture.rule]);
  });

  it('P1-HARNESS(real tree): the rules report nothing on the tree as it is', () => {
    const { sources } = readBoundaryInputs();
    expect(sources.length).toBeGreaterThan(20);
    expect(analysePhase1(sources)).toEqual([]);
  });
});

describe('Phase 1 harness: fault injection and the statement spy', () => {
  const insertAudit = `INSERT INTO audit.audit_entries (company_id, entry_type, actor_role, source_object_type, source_object_id)
     VALUES ($1, 'gate_test_probe', 'system', 'probe', gen_random_uuid())`;

  it('P1-HARNESS(revoke): INSERT is refused inside and the grants come back exactly', async () => {
    const before = await grantsOn(h, 'audit.audit_entries', 'INSERT');
    const inside = await withRevoked(h, 'audit.audit_entries', 'INSERT', () => asRole(h, 'ledger_app', insertAudit, [h.ids.companyA]));
    expect(inside.code).toBe('42501');
    expect(await grantsOn(h, 'audit.audit_entries', 'INSERT')).toEqual(before);
    expect(before.every((g) => g.column !== null)).toBe(true); // column grants, not widened to the table
    expect((await asRole(h, 'ledger_app', insertAudit, [h.ids.companyA])).ok).toBe(true);
  });

  it('P1-HARNESS(revoke): refuses to revoke nothing', async () => {
    await expect(withRevoked(h, 'audit.audit_entries', 'UPDATE', async () => undefined)).rejects.toThrow(/nothing would be revoked/);
  });

  it('P1-HARNESS(spy): sees a pool it did not wrap, with the refusal and the rollback', async () => {
    const spy = spyOnStatements();
    try {
      await h.pools.app.withClient(async (client) => {
        await client.query('BEGIN');
        await client.query(insertAudit, [h.ids.companyA]);
        await client.query('SELECT 1 FROM gate_test.no_such_table').catch(() => undefined);
        await client.query('ROLLBACK');
      });
    } finally {
      spy.restore();
    }
    expect(rollbackProblems(spy.statements, /insert into audit/i, /no_such_table/, '42P01')).toEqual([]);
    expect(rollbackProblems(spy.statements, /insert into tenant/i, /no_such_table/, '42P01')).toEqual(['the first write did not succeed inside the transaction']);
    expect(rollbackProblems(spy.statements, /insert into audit/i, /insert into audit/i)).toEqual(['the failing statement was never refused']);
  });

  // The statements a real unit of work and the real writers send, which the fault-injection tests depend on.
  it('P1-HARNESS(spy): a real unit that fails on its second write shows the rollback', async () => {
    const spy = spyOnStatements();
    try {
      await withRevoked(h, 'intelligence.event_outbox', 'INSERT', () =>
        expect(
          h.run(PROBE_MODULES.alpha, h.userContext(), async (uow) => {
            await uow.audit.append({ entryType: 'gate_test_probe', sourceObjectType: 'probe', sourceObjectId: randomUUID() });
            await uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } });
          }),
        ).rejects.toThrow(),
      );
    } finally {
      spy.restore();
    }
    const audit = /insert\s+into\s+"?audit"?\."?audit_entries/i;
    const outbox = /insert\s+into\s+"?intelligence"?\."?event_outbox/i;
    expect(rollbackProblems(spy.statements, audit, outbox)).toEqual([]);
  });

  it('P1-HARNESS(spy): reports a COMMIT, a missing BEGIN and a wrong SQLSTATE', () => {
    const run = (...rows: Array<[string, boolean, string?]>): SpiedStatement[] => rows.map(([text, ok, code]) => ({ connection: 1, text, ok, code }));
    expect(rollbackProblems(run(['begin', true], ['insert into a', true], ['insert into b', false, '23505'], ['commit', true]), /into a/, /into b/)).toEqual([
      'refused with 23505, not 42501',
      'the transaction did not end in ROLLBACK',
    ]);
    expect(rollbackProblems(run(['insert into a', true], ['insert into b', false, '42501']), /into a/, /into b/)).toEqual(['no BEGIN before the failing statement']);
  });
});
