/** G1-75: the real CLI removes the secrets it does not need; `run` with an explicit environment removes nothing. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { scriptEnv } from '../../support/phase1/tenant-db.ts';
import { resultOf, runTenant, SHOW_KEYS, spawnTenant } from '../../support/phase1/tenant-script.ts';
import { PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';

let h: Harness;
let dir: string;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  dir = mkdtempSync(join(tmpdir(), 'ledger-gate-ca-'));
  writeFileSync(join(dir, 'ca.pem'), rootCertificates[0]!); // a real certificate: Node warns about a bad file
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await h?.close();
});

/** The allowlist of spec 5.4 without LEDGER_APP_DATABASE_URL, which the wrapper deletes before `run` starts. */
const MAY_REMAIN = ['NODE_ENV', 'LOG_LEVEL', 'PATH', 'HOME', 'USERPROFILE', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'LANG', 'LC_ALL', 'NODE_EXTRA_CA_CERTS', 'LEDGER_TEST_SECOND_COMPANY'];
const REMOVED = [
  'DATABASE_URL',
  'PGPASSWORD',
  'PGHOST',
  'LEDGER_MIGRATION_DATABASE_URL',
  'JWT_PRIVATE_KEY',
  'JWT_PUBLIC_KEY',
  'PORTAL_JWT_SECRET',
  'LEDGER_WORKER_DATABASE_URL',
  'SOME_OTHER_SECRET',
  'LEDGER_APP_DATABASE_URL',
];

const environment = (): Record<string, string> => ({
  DATABASE_URL: 'postgresql://gate_owner:gate-fake-password@127.0.0.1:1/gate',
  PGPASSWORD: 'gate-fake-password',
  PGHOST: '127.0.0.1',
  LEDGER_MIGRATION_DATABASE_URL: 'postgresql://gate_owner:gate-fake-password@127.0.0.1:1/gate',
  JWT_PRIVATE_KEY: 'gate-fake-private-key',
  JWT_PUBLIC_KEY: 'gate-fake-public-key',
  PORTAL_JWT_SECRET: 'gate-fake-portal-secret',
  LEDGER_WORKER_DATABASE_URL: 'postgresql://ledger_worker:gate-fake-password@127.0.0.1:1/gate',
  SOME_OTHER_SECRET: 'gate-fake-other-secret',
  NODE_EXTRA_CA_CERTS: join(dir, 'ca.pem'),
  ...scriptEnv(),
});

/** Variable names compare without regard to case on Windows. */
const upper = (names: readonly string[] | undefined) => (names ?? []).map((n) => n.toUpperCase());

describe('G1-75 the CLI environment', () => {
  it('G1-75: the spawned CLI keeps only the allowlist, without the database URL, and show still succeeds', async () => {
    const company = await freshCompany(h);
    const env = environment();
    const r = await spawnTenant(['show', '--company', company], env);
    expect({ exit: r.code, secretHits: r.secretHits }).toEqual({ exit: 0, secretHits: 0 });
    expect(Object.keys(resultOf(r)).sort()).toEqual([...SHOW_KEYS].sort());
    expect(/"dbRole":"ledger_app"/.test(r.stderr)).toBe(true);
    const atStart = upper(r.variablesAtStart);
    const atExit = upper(r.variablesAtExit);
    expect([...REMOVED, 'PATH', 'NODE_ENV', 'NODE_EXTRA_CA_CERTS'].filter((n) => !atStart.includes(n))).toEqual([]); // all were there
    expect(atExit.filter((n) => !MAY_REMAIN.includes(n))).toEqual([]);
    expect(['PATH', 'NODE_ENV', 'LOG_LEVEL', 'NODE_EXTRA_CA_CERTS'].filter((n) => !atExit.includes(n))).toEqual([]);
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-75: run with an explicit environment leaves the process environment and io.env as they were', async () => {
    const company = await freshCompany(h);
    const env = environment();
    const io = { ...env };
    const before = JSON.stringify(process.env);
    const r = await runTenant(['show', '--company', company], io);
    expect(r.code).toBe(0);
    // booleans: a diff would print the values
    expect(JSON.stringify(process.env) === before).toBe(true);
    expect(JSON.stringify(io) === JSON.stringify(env)).toBe(true);
  });
});
