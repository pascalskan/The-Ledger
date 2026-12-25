/**
 * G1-55 (a), (b), (e), (f) at PLATFORM level: what the script's configuration loader and runtime opener refuse and
 * accept (spec 5.4 item 3, 5.7). Exit codes and the real CLI are the script's, and are tested with it.
 *
 * Every environment is an explicit object, so no `.env` is read. No assertion holds a URL or a password: refusals
 * are reduced to the error's class, the variables it names, and how often a secret stands in its message.
 */
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScriptLogger, loadCliEnvironment, loadScriptConfig, openScriptRuntime } from '../../../platform/system/index.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import '../../support/phase1/sweep.ts';
import { redact } from '../../support/phase1/redact.ts';
import { testUrls } from '../../support/test-env.ts';

const VARIABLES = ['LEDGER_APP_DATABASE_URL', 'VITEST'] as const;
const loadOptions = { appDir: tmpdir() };
const capture = createLogCapture();

/** A listener that stands where the owner's database would be, and counts who knocks. */
let sentinel: Server;
let knocks = 0;
let port = 0;
beforeAll(async () => {
  sentinel = createServer((socket) => {
    knocks += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => sentinel.listen(0, '127.0.0.1', done));
  port = (sentinel.address() as { port: number }).port;
});
afterAll(async () => {
  await new Promise((done) => sentinel.close(done));
});

const fakeUrl = (host: string, query = '', at = 5432): string => `postgresql://ledger_app:gate-fake-password@${host}:${at}/gate${query}`;

function refusal(env: Record<string, string>, error: unknown): { error: string; names: string[]; secrets: number } {
  const e = error as Error;
  return { error: e.name, names: VARIABLES.filter((v) => new RegExp(`\\b${v}\\b`).test(e.message)), secrets: redact(env, e.message).hits };
}

async function open(env: Record<string, string>): Promise<'opened' | ReturnType<typeof refusal>> {
  try {
    const runtime = await openScriptRuntime([], env, { installRunner: () => undefined, logger: createScriptLogger('debug', capture.destination), loadOptions });
    await runtime.close();
    return 'opened';
  } catch (error) {
    return refusal(env, error);
  }
}

function load(env: Record<string, string>): 'loaded' | ReturnType<typeof refusal> {
  try {
    loadScriptConfig(env, loadOptions);
    return 'loaded';
  } catch (error) {
    return refusal(env, error);
  }
}

const namesUrl = { error: 'ConfigError', names: ['LEDGER_APP_DATABASE_URL'], secrets: 0 };

describe('G1-55 (platform level) the script never connects as the owner', () => {
  it('G1-55(a): with only owner variables it refuses, naming the variable, and connects to nothing', async () => {
    const owner = fakeUrl('127.0.0.1', '', port);
    const env = {
      NODE_ENV: 'development',
      LEDGER_MIGRATION_DATABASE_URL: owner,
      DATABASE_URL: owner,
      PGHOST: '127.0.0.1',
      PGPORT: String(port),
      PGUSER: 'gate_owner',
      PGPASSWORD: 'gate-fake-password',
      PGDATABASE: 'gate',
    };
    let wrapper: unknown = 'loaded';
    try {
      loadCliEnvironment({ ...env }, loadOptions); // what the CLI wrapper runs first
    } catch (error) {
      wrapper = refusal(env, error);
    }
    expect(wrapper).toEqual(namesUrl);
    expect(await open(env)).toEqual(namesUrl);
    expect(knocks).toBe(0);
    // control: a connection to the sentinel is counted
    await new Promise<void>((done) => connect(port, '127.0.0.1').on('close', () => done()).on('error', () => done()));
    expect(knocks).toBe(1);
  });

  it('G1-55(b): the worker role and the owner role are refused by the self-check', async () => {
    for (const role of ['worker', 'owner'] as const) {
      const env = { NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls()[role] };
      expect({ role, outcome: await open(env) }).toEqual({ role, outcome: { error: 'RuntimeRoleError', names: [], secrets: 0 } });
    }
    // the control: the application role opens
    expect(await open({ NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app })).toBe('opened');
  });

  const NODE_ENVS = ['development', 'test', 'production'] as const;
  const at = (query: string, host: string, nodeEnv: string) => ({ NODE_ENV: nodeEnv, LEDGER_APP_DATABASE_URL: fakeUrl(host, query) });

  it.each(NODE_ENVS)('G1-55(e): %s, a host that is not local needs sslmode require or verify-full', (nodeEnv) => {
    for (const host of ['db.example.test', '10.0.0.5', '192.168.1.4', 'localhost.example.test']) {
      for (const query of ['', '?sslmode=prefer', '?sslmode=disable', '?sslmode=allow']) {
        expect({ host, query, outcome: load(at(query, host, nodeEnv)) }).toEqual({ host, query, outcome: namesUrl });
      }
      for (const query of ['?sslmode=require', '?sslmode=verify-full']) {
        expect({ host, query, outcome: load(at(query, host, nodeEnv)) }).toEqual({ host, query, outcome: 'loaded' });
      }
    }
  });

  it.each(NODE_ENVS)('G1-55(e): %s, the four local hosts are accepted without sslmode', (nodeEnv) => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'helium']) {
      expect({ host, outcome: load(at('', host, nodeEnv)) }).toEqual({ host, outcome: 'loaded' });
    }
  });

  it('G1-55(f): VITEST with NODE_ENV=production is a ConfigError naming VITEST', async () => {
    const env = { NODE_ENV: 'production', VITEST: '1', LEDGER_APP_DATABASE_URL: testUrls().app };
    const expected = { error: 'ConfigError', names: ['VITEST'], secrets: 0 };
    expect(load(env)).toEqual(expected);
    expect(await open(env)).toEqual(expected);
  });
});
