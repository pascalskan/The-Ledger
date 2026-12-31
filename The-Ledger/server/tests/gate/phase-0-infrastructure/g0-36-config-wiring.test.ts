/**
 * G0-36 - the configuration loaders fail fast without leaking values (S-02; R2-09, R2-14, RP-02, RP-03, RB2-02 to RB2-04).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.10 (G0-36), 4.6, 9.12.
 *
 * The cases are data (`support/config-cases.ts`, with controls in `g0-36-51-config.test.ts`). Here each is given to
 * `loadApiConfig` / `loadWorkerConfig`: a refusal must throw `ConfigError` whose `.variables` are what the spec says
 * and whose message, issues and captured FATAL line (from `startApi` / `startWorker` with an injected `exit`) hold no
 * marker or key material; a success must return a configuration in which a deep scan finds none of the owner values.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../../../platform/errors/config-error.ts';
import {
  createLogger,
  loadApiConfig,
  loadWorkerConfig,
  startApi,
  startWorker,
} from '../../../platform/testing/index.ts';
import type { FullApiConfig } from '../../../platform/config/index.ts';
import { defaultAppRoot } from '../../support/boundary-scanner.ts';
import { HARDENED_API, HARDENED_WORKER, SCRUB_KEPT_API, SCRUB_KEPT_WORKER, SCRUB_NAMES, dotEnvCase, envExampleCase, g036Cases, type ConfigCase, type VariablesExpectation } from '../../support/config-cases.ts';
import { deepContains, runScrubSequence } from '../../support/config-runner.ts';
import { PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { withPlatformStubs } from '../../support/probe-modules.ts';
import { withTempAppDir } from '../../support/temp-app.ts';
import { apiEnv, workerEnv } from '../../support/test-env.ts';
import { marker } from '../../support/ids.ts';

type Loaded = { config: ReturnType<typeof loadApiConfig> | ReturnType<typeof loadWorkerConfig> } | { error: unknown };

function load(c: ConfigCase, appDir: string): Loaded {
  try {
    const options = { appDir, loadDotEnv: false };
    return { config: c.loader === 'api' ? loadApiConfig(c.env, options) : loadWorkerConfig(c.env, options) };
  } catch (error) {
    return { error };
  }
}

function expectVariables(actual: readonly string[], expected: VariablesExpectation, label: string): void {
  if ('exact' in expected) expect([...actual].sort(), label).toEqual([...expected.exact].sort());
  else if ('includes' in expected) expect(actual, label).toEqual(expect.arrayContaining([...expected.includes]));
  else {
    expect(actual.length, `${label}: no variable named`).toBeGreaterThan(0);
    for (const name of actual) expect(expected.onlyFrom, `${label}: ${name}`).toContain(name);
  }
}

/** Runs the process entry sequence with an injected exit and a captured logger; returns the exit codes and FATAL lines. */
async function startAndCapture(c: ConfigCase, appDir: string) {
  const capture = createLogCapture();
  const logger = createLogger({ service: c.loader === 'api' ? 'api' : 'worker', level: 'debug', destination: capture.destination });
  const exits: number[] = [];
  const common = { env: c.env, loadOptions: { appDir, loadDotEnv: false }, exit: (code: number) => void exits.push(code), logger };
  if (c.loader === 'api') await startApi({ ...common, modules: withPlatformStubs([]), listen: false });
  else await startWorker({ ...common, modules: withPlatformStubs([]), handleSignals: false, startLoop: false });
  return { capture, exits };
}

describe('G0-36 refusals: ConfigError names the right variables and holds no value', () => {
  const g036 = g036Cases();
  for (const c of g036.filter((x) => 'throws' in x.expect)) {
    it(`${c.id}: ${c.description}`, async () => {
      await withTempAppDir(c.appDirFiles ?? {}, async (appDir) => {
        const result = load(c, appDir);
        expect('error' in result, `${c.id} did not throw`).toBe(true);
        const error = (result as { error: unknown }).error;
        expect(error).toBeInstanceOf(ConfigError);
        const configError = error as ConfigError;
        expectVariables(configError.variables, (c.expect as { throws: VariablesExpectation }).throws, c.id);
        // The message, the issues and the stack carry names and fixed phrases, never a value.
        const text = JSON.stringify({ message: configError.message, issues: configError.issues, stack: configError.stack });
        expect(deepContains(text, c.forbidden), `${c.id}: a value or key material is in the error`).toEqual([]);
        for (const issue of configError.issues) expect(issue.problem).not.toMatch(/MARK-|-----BEGIN/);

        // The captured FATAL line from the process entry sequence: same variables, same silence, exit code 1.
        const { capture, exits } = await startAndCapture(c, appDir);
        expect(exits).toEqual([1]);
        const fatal = capture.atLevel('FATAL');
        expect(fatal, `${c.id}: exactly one FATAL line`).toHaveLength(1);
        expectVariables(fatal[0]!.variables as string[], (c.expect as { throws: VariablesExpectation }).throws, `${c.id} FATAL`);
        expect(capture.leaks(c.forbidden), `${c.id}: the FATAL line holds a value`).toEqual([]);
      });
    });
  }

  it('G0-36(a): exactly the missing variable is named - the empty one counts as missing (f)', async () => {
    // (a1)-(a4) and (f) are covered above with expectVariables(exact). This asserts the shape of (f) explicitly.
    const f = g036.find((x) => x.id === 'G0-36(f)')!;
    expect(f.env.LEDGER_APP_DATABASE_URL).toBe('');
    await withTempAppDir({}, (appDir) => {
      const result = load(f, appDir);
      expect((result as { error: ConfigError }).error.variables).toEqual(['LEDGER_APP_DATABASE_URL']);
    });
  });

  it('G0-36(e): every value from the committed .env.example -> ConfigError naming every backend variable, no value in the message', async () => {
    const example = envExampleCase(readFileSync(join(defaultAppRoot(), '.env.example'), 'utf8'));
    expect(example.forbidden.length, 'the example holds no values to look for').toBeGreaterThan(0);
    await withTempAppDir({}, async (appDir) => {
      const result = load(example, appDir);
      expect('error' in result).toBe(true);
      const error = (result as { error: ConfigError }).error;
      expect(error).toBeInstanceOf(ConfigError);
      expectVariables(error.variables, (example.expect as { throws: VariablesExpectation }).throws, 'G0-36(e)');
      expect(deepContains(JSON.stringify({ m: error.message, i: error.issues }), example.forbidden)).toEqual([]);
      const { capture, exits } = await startAndCapture(example, appDir);
      expect(exits).toEqual([1]);
      const fatal = capture.atLevel('FATAL');
      expect(fatal).toHaveLength(1);
      expectVariables(fatal[0]!.variables as string[], (example.expect as { throws: VariablesExpectation }).throws, 'G0-36(e) FATAL');
      expect(capture.leaks(example.forbidden)).toEqual([]);
    });
  });
});

describe('G0-36(j) Replit injected variables are never read (RP-02)', () => {
  const g036 = g036Cases();
  for (const c of g036.filter((x) => x.id.startsWith('G0-36(j'))) {
    it(`${c.id}: ${c.description}`, async () => {
      await withTempAppDir({}, (appDir) => {
        const result = load(c, appDir);
        expect('config' in result, `${c.id} threw: ${(result as { error?: Error }).error?.message}`).toBe(true);
        const config = (result as unknown as { config: Record<string, unknown> }).config;
        if (c.loader === 'api') expect(config.mode).toBe('full');
        expect(config.nodeEnv).toBe('production');
        expect(deepContains(config, c.forbidden), 'an owner value or marker is in the returned configuration').toEqual([]);
        // Only the LEDGER_APP_ / LEDGER_WORKER_ settings reached the pool settings.
        const database = config.database as { user: string; host: string };
        expect(database.user).toBe(c.loader === 'api' ? 'ledger_app' : 'ledger_worker');
        expect(database.host).not.toContain('MARK-');
      });
    });
  }
});

describe('G0-36(m) TLS fails closed in production (RB2-03)', () => {
  const g036 = g036Cases();
  for (const c of g036.filter((x) => x.id.startsWith('G0-36(m'))) {
    it(`${c.id}: ${c.description}`, async () => {
      await withTempAppDir({}, (appDir) => {
        const result = load(c, appDir);
        if ('throws' in c.expect) {
          const error = (result as { error: ConfigError }).error;
          expect(error).toBeInstanceOf(ConfigError);
          expect(error.variables).toEqual(['LEDGER_APP_DATABASE_URL']);
          expect(deepContains(JSON.stringify(error.issues), c.forbidden)).toEqual([]);
        } else {
          const config = (result as { config: FullApiConfig }).config;
          expect(config.mode).toBe('full');
          if (c.expect.ssl === 'verified') expect(config.database.ssl).toMatchObject({ rejectUnauthorized: true });
          else expect(config.database.ssl).toBe(false);
        }
      });
    });
  }
});

describe('G0-36(n) no .env on Replit (RB2-04)', () => {
  it('G0-36(n): without REPL_ID the .env marker is loaded; with REPL_ID it is not, and exactly one WARN names .env without its contents', async () => {
    const c = dotEnvCase();
    await withTempAppDir(c.files, async (appDir) => {
      const base = { NODE_ENV: 'test' };
      expect(process.env[c.name]).toBeUndefined();
      try {
        // First load WITHOUT REPL_ID: proves the file is otherwise read.
        loadApiConfig(base, { appDir, loadDotEnv: true });
        expect(process.env[c.name], 'the .env file was not read even without REPL_ID').toBe(c.value);
      } finally {
        delete process.env[c.name];
      }
      // Then WITH REPL_ID.
      const config = loadApiConfig({ ...base, REPL_ID: c.replId }, { appDir, loadDotEnv: true });
      expect(process.env[c.name], 'the .env file was read on Replit').toBeUndefined();
      expect(config.warnings).toHaveLength(1);
      expect(config.warnings[0]).toContain('.env');
      expect(config.warnings[0]).not.toContain(c.value);
      expect(config.warnings[0]).not.toContain(c.name);

      // The WARN line the entry point writes: exactly one names .env, and it holds no contents.
      const capture = createLogCapture();
      const logger = createLogger({ service: 'api', level: 'debug', destination: capture.destination });
      const running = await startApi({ modules: withPlatformStubs([]), env: { ...base, REPL_ID: c.replId }, loadOptions: { appDir, loadDotEnv: true }, logger, listen: false, exit: () => undefined });
      try {
        const warnings = capture.atLevel('WARN').filter((l) => String(l.message).includes('.env'));
        expect(warnings).toHaveLength(1);
        expect(capture.leaks([c.value, c.name])).toEqual([]);
        expect(process.env[c.name]).toBeUndefined();
      } finally {
        await running?.close();
      }
    });
  });
});

describe('G0-36(o) the entry points scrub the owner variables after loading (RB2-02)', () => {
  const owner = (): Record<string, string> => Object.fromEntries(SCRUB_NAMES.map((n) => [n, marker('g036o')]));

  for (const mode of ['api', 'worker'] as const) {
    it(`G0-36(o): the ${mode} entry sequence, run in a spawned process on its real environment, removes the owner variables (and the runtime credentials it consumed) from the process and from a new grandchild`, async () => {
      const hardened = mode === 'api' ? HARDENED_API : HARDENED_WORKER;
      const kept = mode === 'api' ? SCRUB_KEPT_API : SCRUB_KEPT_WORKER;
      const base = mode === 'api' ? apiEnv() : workerEnv();
      // D-57: a made-up key, which the entry sequence must remove; on a test database nothing is sent.
      const email = { RESEND_API_KEY: 're_gate_made_up', EMAIL_FROM: 'no-reply@gate.example.invalid' };
      const env = { ...base, ...owner(), ...email, PORT: '5999', OUTBOX_BATCH_SIZE: '7' } as Record<string, string | undefined>;
      const watched = [...SCRUB_NAMES, ...hardened];
      const report = await runScrubSequence(mode, env, watched, kept);
      expect(report.started, 'the entry sequence did not complete').toBe(true);
      expect(report.exits).toEqual([]);
      // Before: every name is set, in the process and in the first grandchild (so the test cannot pass vacuously).
      for (const n of watched) {
        expect(report.before.process[n], `${n} not present in the process before the entry sequence`).toBe(true);
        expect(report.before.grandchild[n], `${n} not present in the first grandchild`).toBe(true);
      }
      // After: the owner variables are gone from the process and from a NEW grandchild with the default inherited environment ...
      for (const n of SCRUB_NAMES) {
        expect(report.after.process[n], `${n} still in the process after the entry sequence`).toBe(false);
        expect(report.after.grandchild[n], `${n} still in a new grandchild after the entry sequence`).toBe(false);
      }
      // ... and so are the runtime credentials the process had consumed (hardenEnvironment, accepted beyond the spec).
      for (const n of hardened) {
        expect(report.after.process[n], `${n} still in the process after the entry sequence`).toBe(false);
        expect(report.after.grandchild[n], `${n} still in a new grandchild after the entry sequence`).toBe(false);
      }
      // Variables neither step removes are untouched.
      for (const n of kept) {
        expect(report.kept.process[n], `${n} missing from the process`).toBe(true);
        expect(report.kept.grandchild[n], `${n} missing from the grandchild`).toBe(true);
      }
    }, PROCESS_TEST_TIMEOUT_MS);
  }
});
