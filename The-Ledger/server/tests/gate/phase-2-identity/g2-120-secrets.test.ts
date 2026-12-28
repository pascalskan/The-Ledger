/**
 * G2-120 to G2-123: every flow with marker passwords, names and addresses; no secret in a log, an event, an audit entry
 * or a response that should not hold it. Spec: 9.8. The scripts' output is with the script rows (after I10).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROCESS_START_BOUND_MS, PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';
import { createLogger } from '../../../platform/testing/index.ts';
import { defaultAppRoot } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { TEST_TWO_FACTOR_KEY } from '../../support/keys.ts';
import { drainOutbox, putFirst } from '../../support/outbox-helpers.ts';
import { createLogCapture, discardCapture, forbidInLogs } from '../../support/log-capture.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { gateApp, refreshCookie, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import { auditOf, eventsOf } from '../../support/phase2/seed.ts';
import { ageEmailCodeSend } from '../../support/phase2/state.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { aCeo, again, deliver, type Ceo } from '../../support/phase2/users-api.ts';
import { apiEnv, workerEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD } from '../../support/users.ts';

const hex = (): string => randomBytes(5).toString('hex');
const PASSWORD = `gate marker password ${hex()}`;
const WRONG_PASSWORD = `gate wrong password ${hex()}`;
const RESET_PASSWORD = `gate reset password ${hex()}`;
const NAME = `Zzmarkername ${hex()}`;
const REFUSED_NAME = `Zzrefusedname ${hex()}`;
const EMAIL = `zzmarker.${hex()}@gate.example.invalid`;
const REFUSED_EMAIL = `zzrefused.${hex()}@gate.example.invalid`;
const WORKER_NAME = `Zzworkername ${hex()}`;
const WORKER_EMAIL = `zzworker.${hex()}@gate.example.invalid`;
const WORKER_PASSWORD = `gate worker password ${hex()}`;

const sha = (value: Buffer | string): Buffer => createHash('sha256').update(value).digest();
/** A six-digit code standing by itself: not part of a time, a duration or an id. */
const holdsCode = (text: string, code: string): boolean => new RegExp(`(?<![0-9a-f])${code}(?![0-9a-f])`).test(text);

interface Seen {
  readonly step: string;
  /** What this response may hold. */
  readonly may: ReadonlyArray<'accessToken' | 'secret' | 'recoveryCodes' | 'ownAddress'>;
  readonly res: Response;
}

describe('secrets', () => {
  let h: Harness;
  let gate: Gate;
  let worker: TestWorker;
  let actor: Ceo;
  const responses: Seen[] = [];
  /** Every secret value the flows made: none may be in a log, an event or an audit entry. */
  const secrets = new Set<string>([PASSWORD, WRONG_PASSWORD, RESET_PASSWORD, WORKER_PASSWORD]);
  const personal = [NAME, REFUSED_NAME, EMAIL, REFUSED_EMAIL, WORKER_NAME, WORKER_EMAIL];
  /** Every six-digit code submitted: the authenticator's and the e-mailed ones. */
  const sixDigit = new Set<string>();
  const totp = (secret: Buffer): string => {
    const code = gate.code(secret);
    sixDigit.add(code);
    return code;
  };
  const totpWrong = (secret: Buffer): string => {
    const code = gate.wrong(secret);
    sixDigit.add(code);
    return code;
  };
  /** The hashes of the addresses and of every token made: stored in identity, and nowhere else. */
  const hashes = async (): Promise<string[]> => {
    const stored = await h.ownerQuery<{ hash: Buffer }>(
      `SELECT token_hash AS hash FROM identity.password_tokens WHERE company_id = $1
       UNION ALL SELECT token_hash FROM identity.refresh_tokens WHERE company_id = $1
       UNION ALL SELECT token_hash FROM identity.sign_in_challenges WHERE company_id = $1`,
      [actor.companyId],
    );
    expect(stored.rows.length).toBeGreaterThan(5);
    return [...stored.rows.map((r) => r.hash), ...personal.filter((v) => v.includes('@')).map((v) => sha(v))]
      .flatMap((hash) => [hash.toString('hex'), hash.toString('base64'), hash.toString('base64url')]);
  };
  const passwords = [PASSWORD, WRONG_PASSWORD, RESET_PASSWORD, WORKER_PASSWORD, FIXTURE_PASSWORD];
  const refreshTokens: string[] = [];
  const authenticatorSecrets: string[] = [];
  let targetId = '';

  const keep = (step: string, res: Response, may: Seen['may'] = []): Response => {
    responses.push({ step, may, res });
    const cookie = refreshCookie(res)?.value;
    if (cookie !== undefined && cookie !== '') {
      refreshTokens.push(cookie);
      secrets.add(cookie.split('.')[1]!);
    }
    const data = (res.body?.data ?? {}) as Record<string, unknown>;
    for (const key of ['accessToken', 'setupToken', 'challenge', 'secret'] as const) {
      const value = data[key];
      if (typeof value === 'string') secrets.add(value.includes('.') && key !== 'accessToken' ? value.split('.')[1]! : value);
    }
    if (typeof data.secret === 'string') authenticatorSecrets.push(data.secret);
    for (const code of (data.recoveryCodes ?? []) as string[]) {
      secrets.add(code);
      secrets.add(code.replaceAll('-', ''));
    }
    return res;
  };

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    worker = await identityWorker(h, gate.email);
    forbidInLogs(...personal, ...passwords, TEST_TWO_FACTOR_KEY.text);
    // Other files' events would fill the batches the flows count on.
    await drainOutbox(h);
    actor = await aCeo(h);
    await flows();
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  const link = (to: string): string => {
    const token = gate.email.linkToken(to);
    secrets.add(token.split('.').at(-1)!);
    return token;
  };

  async function flows(): Promise<void> {
    const ok = (res: Response, status: number) => expect([res.status, res.body?.error?.code]).toEqual([status, undefined]);
    const as = { token: actor.token };
    const created = keep('create', await gate.post('/users', { displayName: NAME, email: EMAIL, role: 'ceo', ...again(gate, FIXTURE_PASSWORD) }, as), ['ownAddress']);
    ok(created, 201);
    gate.clock.advanceSteps();
    targetId = created.body.data.userId as string;

    // A failed send whose error quotes the address, the link and the name in every part (G2-85).
    gate.email.mode = 'fail';
    gate.email.failure = (message) => {
      const quoted = `${message.to} ${'link' in message ? message.link : message.code} ${NAME}`;
      return Object.assign(new Error(quoted, { cause: new Error(quoted) }), { name: quoted, code: quoted });
    };
    await putFirst(h, { companyId: actor.companyId });
    await worker.worker.runOnce();
    gate.email.mode = 'accept';
    await h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = now() WHERE company_id = $1 AND status = 'failed'`, [actor.companyId]);
    await deliver(h, worker, actor.companyId);

    const invitation = link(EMAIL);
    const set = keep('invitation', await gate.post('/password-reset/confirm', { token: invitation, password: PASSWORD }));
    ok(set, 200);
    const setupToken = set.body.data.setupToken as string;
    const begun = keep('setup', await gate.post('/two-factor/setup', { setupToken, password: PASSWORD }), ['secret']);
    ok(begun, 200);
    let secret = base32Decode(begun.body.data.secret as string);
    keep('setup with a wrong code', await gate.post('/two-factor/setup/confirm', { setupToken, password: PASSWORD, code: totpWrong(secret) }));
    const confirmed = keep('setup confirm', await gate.post('/two-factor/setup/confirm', { setupToken, password: PASSWORD, code: totp(secret) }), ['accessToken', 'recoveryCodes', 'ownAddress']);
    ok(confirmed, 200);
    gate.clock.advanceSteps();
    let token = confirmed.body.data.accessToken as string;
    const codes = confirmed.body.data.recoveryCodes as string[];

    keep('wrong password', await gate.login(EMAIL, WRONG_PASSWORD));
    keep('unknown address', await gate.login(REFUSED_EMAIL, PASSWORD));
    const first = keep('sign-in', await gate.login(EMAIL, PASSWORD));
    const signedIn = keep('code', await gate.post('/login/code', { challenge: first.body.data.challenge, code: totp(secret) }), ['accessToken', 'ownAddress']);
    ok(signedIn, 200);
    gate.clock.advanceSteps();
    const refreshed = keep('refresh', await gate.post('/refresh', undefined, { cookie: refreshCookie(signedIn)!.value }), ['accessToken', 'ownAddress']);
    ok(refreshed, 200);
    token = refreshed.body.data.accessToken as string;
    keep('me', await gate.me(token), []);
    keep('a bad token', await gate.me(`${token}x`));

    const second = keep('sign-in again', await gate.login(EMAIL, PASSWORD));
    ok(keep('recovery code', await gate.post('/login/code', { challenge: second.body.data.challenge, recoveryCode: codes[0] }), ['accessToken', 'ownAddress']), 200);
    const regenerated = keep('regenerate', await gate.post('/me/two-factor/recovery-codes', { currentPassword: PASSWORD, code: totp(secret) }, { token }), ['recoveryCodes']);
    ok(regenerated, 200);
    gate.clock.advanceSteps();
    const replacing = keep('replace', await gate.post('/me/two-factor/replace', { currentPassword: PASSWORD, code: totp(secret) }, { token }), ['secret']);
    ok(replacing, 200);
    secret = base32Decode(replacing.body.data.secret as string);
    ok(keep('replace confirm', await gate.post('/me/two-factor/replace/confirm', { code: totp(secret) }, { token }), ['recoveryCodes']), 200);
    gate.clock.advanceSteps();

    keep('list', await gate.get('/users', as), ['ownAddress']);
    keep('get', await gate.get(`/users/${targetId}`, as), ['ownAddress']);
    keep('in use', await gate.post('/users', { displayName: NAME, email: EMAIL, role: 'worker' }, as));
    keep('a rule refuses', await gate.post('/users', { displayName: NAME, email: 'not an address', role: 'worker' }, as));

    keep('reset request', await gate.post('/password-reset', { email: EMAIL }));
    await deliver(h, worker, actor.companyId);
    const reset = link(EMAIL);
    ok(keep('reset', await gate.post('/password-reset/confirm', { token: reset, password: RESET_PASSWORD })), 204);
    keep('a used link', await gate.post('/password-reset/confirm', { token: reset, password: RESET_PASSWORD }));

    // A site worker, whose second step is the e-mailed code.
    ok(keep('create worker', await gate.post('/users', { displayName: WORKER_NAME, email: WORKER_EMAIL, role: 'worker' }, as), ['ownAddress']), 201);
    await deliver(h, worker, actor.companyId);
    ok(keep('worker invitation', await gate.post('/password-reset/confirm', { token: link(WORKER_EMAIL), password: WORKER_PASSWORD })), 204);
    const half = keep('worker sign-in', await gate.login(WORKER_EMAIL, WORKER_PASSWORD));
    ok(half, 200);
    const sentCode = (): string => {
      const code = gate.email.signInCode(WORKER_EMAIL);
      sixDigit.add(code);
      return code;
    };
    const first_ = sentCode();
    const wrongOne = String((Number(first_) + 1) % 1_000_000).padStart(6, '0');
    sixDigit.add(wrongOne);
    keep('worker wrong code', await gate.post('/login/code', { challenge: half.body.data.challenge, code: wrongOne }));
    const workerId = (await h.ownerQuery<{ user_id: string }>('SELECT user_id FROM identity.sign_in_addresses WHERE email = $1', [WORKER_EMAIL])).rows[0]!.user_id;
    await ageEmailCodeSend(h, workerId);
    const again_ = keep('worker resend', await gate.post('/login/code/resend', { challenge: half.body.data.challenge }));
    ok(again_, 200);
    ok(keep('worker code', await gate.post('/login/code', { challenge: again_.body.data.challenge, code: sentCode() }), ['accessToken', 'ownAddress']), 200);

    // A refused constraint: PostgreSQL's own error quotes the whole row.
    await h.ownerQuery(`ALTER TABLE identity.users ADD CONSTRAINT gate_g2_120 CHECK (display_name <> '${REFUSED_NAME}') NOT VALID`);
    try {
      const refused = keep('refused constraint', await gate.post('/users', { displayName: REFUSED_NAME, email: REFUSED_EMAIL, role: 'worker' }, as));
      expect(refused.status).toBe(500);
    } finally {
      await h.ownerQuery('ALTER TABLE identity.users DROP CONSTRAINT gate_g2_120');
    }
    // A failed authority read.
    const unread = await withRevoked(h, 'identity.sessions', 'SELECT', async () => keep('failed authority read', await gate.me(actor.token)));
    expect(unread.status).toBe(500);
    keep('sign out', await gate.post('/refresh/logout', undefined, { cookie: refreshTokens.at(-1)! }));
  }

  it('G2-120: a planted line is found by the search', () => {
    const capture = createLogCapture();
    createLogger({ service: 'api', level: 'debug', destination: capture.destination }).info({ planted: `x ${PASSWORD} y` }, 'planted');
    expect(capture.leaks([PASSWORD])).toHaveLength(1);
    discardCapture(capture);
  });

  it('G2-120: the logs of the API and the worker hold no password, name, address, token, hash, secret, code or key, errors included', async () => {
    const lines = h.logs.everything();
    // The errors were logged: without that the search proves nothing about them.
    expect(lines.filter((line) => line.includes('"level":"ERROR"')).length).toBeGreaterThanOrEqual(2);
    const needles = [...secrets, ...personal, FIXTURE_PASSWORD, TEST_TWO_FACTOR_KEY.text].filter((value) => value.length >= 6);
    expect(needles.length).toBeGreaterThan(30);
    // Positions only: the values are not printed.
    expect(h.logs.leaks(needles)).toEqual([]);
    expect(sixDigit.size).toBeGreaterThanOrEqual(8);
    expect([...sixDigit].filter((code) => lines.some((line) => holdsCode(line, code))).length).toBe(0);
    expect(h.logs.leaks(await hashes())).toEqual([]);
    expect(lines.filter((line) => /\$2[aby]\$\d\d\$/.test(line)).length).toBe(0);
    expect(lines.filter((line) => /ledger_refresh=/.test(line)).length).toBe(0);
  });

  it('G2-121: the event log, the outbox with last_error and the audit entries hold none of them', async () => {
    const found = await h.ownerQuery<{ row: string }>(
      `SELECT to_jsonb(t)::text AS row FROM intelligence.event_outbox t WHERE company_id = $1
       UNION ALL SELECT to_jsonb(t)::text FROM intelligence.event_log t WHERE company_id = $1
       UNION ALL SELECT to_jsonb(t)::text FROM audit.audit_entries t WHERE company_id = $1`,
      [actor.companyId],
    );
    const rows = found.rows.map((r) => r.row);
    expect((await eventsOf(h, actor.companyId)).length).toBeGreaterThan(5);
    expect((await auditOf(h, actor.companyId)).length).toBeGreaterThan(5);
    // The failed send left its fixed error behind (the positive side of this search).
    const failed = await h.ownerQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE company_id = $1 AND last_error IS NOT NULL`,
      [actor.companyId],
    );
    expect(failed.rows[0]!.n).toBeGreaterThan(0);
    const needles = [...secrets, ...personal, FIXTURE_PASSWORD].filter((value) => value.length >= 6);
    expect(needles.map((value, at) => (rows.some((row) => row.includes(value)) ? at : -1)).filter((at) => at >= 0)).toEqual([]);
    expect([...sixDigit].filter((code) => rows.some((row) => holdsCode(row, code))).length).toBe(0);
    expect((await hashes()).filter((hash) => rows.some((row) => row.includes(hash))).length).toBe(0);
  });

  it('G2-121 control: the identity tables do hold the name and address, and the authenticator no plain secret', async () => {
    const held = await h.ownerQuery<{ name: string; email: string; box: string }>(
      `SELECT u.display_name AS name, a.email, encode(t.secret_box, 'hex') || ' ' || encode(t.secret_box, 'escape') AS box
         FROM identity.users u JOIN identity.sign_in_addresses a USING (user_id) JOIN identity.authenticators t USING (user_id)
        WHERE u.user_id = $1`,
      [targetId],
    );
    expect(held.rows[0]).toMatchObject({ name: NAME, email: EMAIL });
    expect(authenticatorSecrets.length).toBeGreaterThanOrEqual(2);
    for (const secret of authenticatorSecrets) {
      for (const form of [secret, base32Decode(secret).toString('hex')]) expect(held.rows[0]!.box.includes(form)).toBe(false);
    }
  });

  it('G2-122: no response holds a password, a hash or a refresh token; tokens, secrets and codes only where made', () => {
    expect(responses.length).toBeGreaterThan(20);
    const wrong = responses.flatMap(({ step, may, res }) => {
      const text = res.text ?? '';
      const problems: string[] = [];
      if (passwords.some((value) => text.includes(value))) problems.push('a password');
      if (/\$2[aby]\$\d\d\$|passwordHash|password_hash/.test(text)) problems.push('a hash');
      if (refreshTokens.some((value) => text.includes(value) || text.includes(value.split('.')[1]!))) problems.push('a refresh token');
      if (/"accessToken"/.test(text) !== may.includes('accessToken')) problems.push('accessToken, or none where one is issued');
      if (/"secret"|otpauth/.test(text) !== may.includes('secret')) problems.push('a secret, or none where one is given');
      if (/"recoveryCodes"/.test(text) !== may.includes('recoveryCodes')) problems.push('recovery codes, or none where made');
      if (!may.includes('secret') && authenticatorSecrets.some((value) => text.includes(value))) problems.push('an authenticator secret');
      if (!may.includes('ownAddress') && !may.includes('secret') && text.includes(EMAIL)) problems.push('the address');
      return problems.map((problem) => `${step} (${res.status}): ${problem}`);
    });
    expect(wrong).toEqual([]);
  });

  // ---- 123: the spawned processes --------------------------------------------------------------------------------

  const root = defaultAppRoot();
  const windows = process.platform === 'win32';

  interface Child {
    readonly process: ChildProcess;
    readonly exited: Promise<unknown>;
    output(): string;
  }

  /** One node process per entry point. Windows has no SIGTERM for a child: it is asked over IPC to raise it. */
  function launch(file: string, env: Record<string, string | undefined>): Child {
    const tsx = pathToFileURL(resolve(root, 'node_modules/tsx/dist/esm/index.mjs')).href;
    const raise = 'data:text/javascript,process.on("message", () => process.emit("SIGTERM"))';
    const own: Record<string, string> = { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
    for (const [name, value] of Object.entries(env)) if (value !== undefined) own[name] = value;
    const child = spawn(process.execPath, ['--import', tsx, ...(windows ? ['--import', raise] : []), resolve(root, file)], {
      cwd: tmpdir(),
      env: own,
      stdio: ['ignore', 'pipe', 'pipe', ...(windows ? (['ipc'] as const) : [])],
    });
    let raw = '';
    child.stdout!.on('data', (chunk) => (raw += String(chunk)));
    child.stderr!.on('data', (chunk) => (raw += String(chunk)));
    return { process: child, exited: new Promise((done) => child.on('close', done)), output: () => raw };
  }

  async function until(child: Child, seen: () => boolean, what: string): Promise<void> {
    const deadline = Date.now() + PROCESS_START_BOUND_MS;
    while (!seen()) {
      if (child.process.exitCode !== null || Date.now() > deadline) throw new Error(`gate: the child never ${what}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function stop(child: Child): Promise<void> {
    if (child.process.exitCode === null) {
      if (windows) child.process.send('stop');
      else child.process.kill('SIGTERM');
    }
    const timer = setTimeout(() => (windows ? spawnSync('taskkill', ['/PID', String(child.process.pid), '/T', '/F']) : child.process.kill('SIGKILL')), 15_000);
    await child.exited;
    clearTimeout(timer);
  }

  it('G2-123: the whole output of a spawned API and worker holds none of them', async () => {
    const port = await new Promise<number>((done) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const { port: free } = server.address() as AddressInfo;
        server.close(() => done(free));
      });
    });
    const owner = await aCeo(h);
    const email = `zzspawned.${hex()}@gate.example.invalid`;
    const name = `Zzspawnedname ${hex()}`;
    const password = `gate spawned password ${hex()}`;
    const env = apiEnv({ NODE_ENV: 'development', PORT: String(port) });
    const api = launch('server/index.ts', env);
    const job = launch('server/worker.ts', { ...workerEnv(), NODE_ENV: 'development' });
    let session = '';
    try {
      await until(api, () => api.output().includes('"message":"serving"'), 'served');
      const call = (path: string, body: object, token?: string) =>
        fetch(`http://127.0.0.1:${port}/api/v1/auth${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: env.APP_ORIGIN!, ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
          body: JSON.stringify(body),
        });
      expect((await call('/users', { displayName: name, email, role: 'worker' }, owner.token)).status).toBe(201);
      expect((await call('/login', { email, password })).status).toBe(401);
      expect((await call('/password-reset', { email: owner.user.email })).status).toBe(202);
      const signedIn = await call('/login', { email: owner.user.email, password: FIXTURE_PASSWORD });
      expect(signedIn.status).toBe(200);
      session = ((await signedIn.json()) as { data: { challenge: string } }).data.challenge;
      expect((await call('/users', { displayName: name, email: 'not an address', role: 'worker' }, `${owner.token}x`)).status).toBe(401);
      const open = async () =>
        (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE company_id = $1 AND status <> 'delivered'`, [owner.companyId])).rows[0]!.n;
      const deadline = Date.now() + PROCESS_START_BOUND_MS;
      while ((await open()) > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
      expect(await open()).toBe(0); // the worker did its part
    } finally {
      await Promise.all([stop(api), stop(job)]);
    }
    const output = api.output() + job.output();
    expect(output.length).toBeGreaterThan(200);
    const needles = [email, name, password, FIXTURE_PASSWORD, owner.user.email, owner.token, session.split('.').at(-1)!, TEST_TWO_FACTOR_KEY.text, env.PORTAL_JWT_SECRET!, env.LEDGER_APP_DATABASE_URL!];
    expect(needles.map((value, at) => (output.includes(value) ? at : -1)).filter((at) => at >= 0)).toEqual([]);
    expect(/\$2[aby]\$\d\d\$|BEGIN PRIVATE KEY|ledger_refresh=/.test(output)).toBe(false);
  }, PROCESS_TEST_TIMEOUT_MS + PROCESS_START_BOUND_MS);
});
