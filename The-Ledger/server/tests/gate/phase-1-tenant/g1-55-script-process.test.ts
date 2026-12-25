/**
 * G1-55 (a), (b), (c), (e), (f) at SCRIPT level: the exit codes and the real CLI (spec 5.4). That the TLS rule
 * accepts what it should is the platform part (g1-55-script-config): here a refusal and a failed connection both
 * end in STARTUP_FAILED, so only refusals prove anything.
 */
import { connect, createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { testUrls } from '../../support/test-env.ts';
import { scriptEnv, written } from '../../support/phase1/tenant-db.ts';
import { assertRefused, outcomeLines, provisionArgs, resultOf, runTenant, spawnTenant, type ScriptRun } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let sentinel: Server;
let knocks = 0;
let port = 0;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  sentinel = createServer((socket) => {
    knocks += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => sentinel.listen(0, '127.0.0.1', done));
  port = (sentinel.address() as { port: number }).port;
});
afterAll(async () => {
  await new Promise((done) => sentinel.close(done));
  await h?.close();
});

const fakeUrl = (host: string, query = '', at = 5432): string => `postgresql://ledger_app:gate-fake-password@${host}:${at}/gate${query}`;

function ownerOnly(): Record<string, string> {
  const owner = fakeUrl('127.0.0.1', '', port);
  return { NODE_ENV: 'development', LEDGER_MIGRATION_DATABASE_URL: owner, DATABASE_URL: owner, PGHOST: '127.0.0.1', PGPORT: String(port), PGPASSWORD: 'gate-fake-password' };
}

/** Exit 2, the one STARTUP_FAILED line (so no `started` line), nothing written; optionally a variable named in the log. */
async function refusedToStart(run: () => Promise<ScriptRun>, names?: string): Promise<void> {
  const counts = await written(h);
  const r = await run();
  assertRefused(r, 'STARTUP_FAILED');
  if (names !== undefined) expect(new RegExp(`\\b${names}\\b`).test(r.stderr)).toBe(true);
  expect(await written(h)).toEqual(counts);
}

describe('G1-55 the script connects as ledger_app or not at all', () => {
  it('G1-55(a): the real CLI with only owner variables exits 2, names the variable and connects to nothing', async () => {
    await refusedToStart(() => spawnTenant(provisionArgs(), ownerOnly()), 'LEDGER_APP_DATABASE_URL');
    await refusedToStart(() => runTenant(provisionArgs(), ownerOnly()), 'LEDGER_APP_DATABASE_URL');
    expect(knocks).toBe(0);
    // control: a connection to the sentinel is counted
    await new Promise<void>((done) => connect(port, '127.0.0.1').on('close', () => done()).on('error', () => done()));
    expect(knocks).toBe(1);
  });

  it.each(['worker', 'owner'] as const)('G1-55(b): with the %s URL as the application URL it exits 2', async (role) => {
    await refusedToStart(() => spawnTenant(provisionArgs(), { ...scriptEnv(), LEDGER_APP_DATABASE_URL: testUrls()[role] }));
  });

  it('G1-55(c): a correct environment: the start log shows ledger_app, stdout is one JSON line, no URL or password anywhere', async () => {
    const r = await spawnTenant(provisionArgs());
    expect({ exit: r.code, secretHits: r.secretHits }).toEqual({ exit: 0, secretHits: 0 });
    expect(resultOf(r)).toMatchObject({ outcome: 'ok', status: 'active' });
    expect(/"dbRole":"ledger_app"/.test(r.stderr)).toBe(true);
    expect(/postgres(ql)?:\/\//.test(r.stdout + r.stderr)).toBe(false);
    expect(outcomeLines(r).map((l) => l.outcome)).toEqual(['started']);
  });

  it.each(['development', 'test', 'production'])('G1-55(e): %s, a host that is not local without require or verify-full exits 2', async (nodeEnv) => {
    for (const query of ['', '?sslmode=prefer']) {
      await refusedToStart(() => runTenant(provisionArgs(), { NODE_ENV: nodeEnv, LEDGER_APP_DATABASE_URL: fakeUrl('db.example.test', query) }), 'LEDGER_APP_DATABASE_URL');
    }
  });

  it('G1-55(f): VITEST with NODE_ENV=production exits 2 naming VITEST', async () => {
    await refusedToStart(() => runTenant(provisionArgs(), { ...scriptEnv(), NODE_ENV: 'production', VITEST: '1' }), 'VITEST');
  });
});
