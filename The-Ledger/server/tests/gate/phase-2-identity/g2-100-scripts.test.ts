/**
 * G2-100 to G2-109, G2-113, G2-115, G2-116, G2-191, G2-196 and G2-198: the operator's scripts. Spec: 4.3, 5.8, 7, 8.
 * `provision`'s one-company rows are in g2-150.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdentityAdmin, checkFirstCeoInput } from '../../../modules/identity/admin.ts';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime } from '../../../platform/system/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { defaultAppRoot } from '../../support/boundary-scanner.ts';
import { drainOutbox, putFirst } from '../../support/outbox-helpers.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { PROCESS_START_BOUND_MS, PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { killWhenPrinted, spawnCli, startCli } from '../../support/phase1/spawn-cli.ts';
import { lifecycle, provisionArgs } from '../../support/phase1/tenant-script.ts';
import { written } from '../../support/phase1/tenant-db.ts';
import { expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import {
  addressLines, ceoLines, identity, identityArgs, ok, outcomeLines, person, refused, resultOf, scriptEnv, tenant, OPERATOR, type ScriptRun,
} from '../../support/phase2/identity-script.ts';
import { LOCK_GUARD } from '../../support/phase2/races.ts';
import { auditOf, entriesOf, eventsOf, liveSessions, newUser, seedLinkToken, writesNothing } from '../../support/phase2/seed.ts';
import { addressHash, attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { aCeo, again, deliver, tokensOf, userRow } from '../../support/phase2/users-api.ts';
import { apiEnv, frontendOnlyEnv, workerEnv } from '../../support/test-env.ts';
import { signInAs } from '../../support/users.ts';

const IDENTITY_SCRIPT = 'server/scripts/identity.ts';

describe('the operator scripts', () => {
  let h: Harness;
  let gate: Gate;
  let worker: TestWorker;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    worker = await identityWorker(h, gate.email);
  });
  afterAll(async () => {
    await h?.close();
  });

  const company = () => freshCompany(h, { users: false });
  const userStatus = async (userId: string) => (await userRow(h, userId)).status;
  const unthrottle = (email: string) => h.ownerQuery('DELETE FROM identity.sign_in_attempts WHERE address_hash = $1', [addressHash(email)]);

  // ---- provision -------------------------------------------------------------------------------------------------

  it('G2-100: provision makes the company, an invited CEO and the guard row, and prints ceoUserId', async () => {
    const who = person();
    const r = await tenant(provisionArgs(), ceoLines(who));
    expect(r.code).toBe(0);
    const { companyId, ceoUserId } = resultOf(r) as { companyId: string; ceoUserId: string };
    expect(await userRow(h, ceoUserId)).toMatchObject({ role: 'ceo', status: 'invited', display_name: who.name, email: who.email, password_hash: null });
    expect((await h.ownerQuery('SELECT count(*)::int AS n FROM identity.company_guards WHERE company_id = $1', [companyId])).rows[0]).toEqual({ n: 1 });
    const made = (await eventsOf(h, companyId)).filter((e) => e.event_type === 'UserCreated' || e.event_type === 'PasswordLinkRequested');
    expect(made.map((e) => [e.event_type, e.payload]).sort()).toEqual([
      ['PasswordLinkRequested', { userId: ceoUserId, purpose: 'invitation' }], ['UserCreated', { userId: ceoUserId, role: 'ceo' }],
    ]);
    const [entry] = await entriesOf(h, companyId, 'user_created');
    expect(entry).toMatchObject({ actor_role: 'system', source_object_id: ceoUserId, previous_value: null, new_value: { role: 'ceo', status: 'invited' } });
    expect((entry!.metadata as Record<string, unknown>).platformAdmin).toEqual({
      operator: OPERATOR, hostAccount: expect.any(String), scriptRunId: resultOf(r).scriptRunId, command: 'provision',
    });
    for (const text of [r.stdout, r.stderr]) expect(text.includes(who.email) || text.includes(who.name)).toBe(false);
  });

  const MISMATCH = 'The two e-mail addresses do not match.';
  const BAD_ADDRESS = 'Enter a valid email address.';
  const LONG_NAME = 'This text is too long.';

  it.each([
    ['an address in use', async () => { const taken = await newUser(h, 'pm'); return [ceoLines({ name: 'Gate Refused', email: taken.email }), 'ADDRESS_IN_USE'] as const; }, undefined],
    ['a bad name', async () => [ceoLines({ ...person(), name: 'x'.repeat(201) }), 'VALIDATION_ERROR'] as const, LONG_NAME],
    ['a bad address', async () => [ceoLines({ name: 'Gate Refused', email: 'not an address' }), 'VALIDATION_ERROR'] as const, BAD_ADDRESS],
    ['two different addresses', async () => [['Gate Refused', person().email, person().email], 'VALIDATION_ERROR'] as const, MISMATCH],
    ['ended input', async () => [['Gate Refused'], 'VALIDATION_ERROR'] as const, 'A value was expected and none was given.'],
  ])('G2-101: provision with %s says so and makes no company', async (_case, prepare, message) => {
    const [lines, code] = await prepare();
    const before = await written(h);
    refused(await tenant(provisionArgs(), lines), code, message === undefined ? {} : { message });
    expect(await written(h)).toEqual(before);
  });

  it('G2-102: the same provision run twice makes one company', async () => {
    const who = person();
    const env = { ...scriptEnv(), LEDGER_TEST_SECOND_COMPANY: undefined };
    const first = await tenant(provisionArgs(), ceoLines(who));
    expect(first.code).toBe(0);
    const before = await written(h);
    const second = await tenant(provisionArgs(), ceoLines(who), env);
    expect([second.code, second.stdout]).toEqual([3, '']);
    expect(outcomeLines(second).at(-1)).toMatchObject({ outcome: 'refused', code: 'COMPANY_EXISTS' });
    expect(await written(h)).toEqual(before);
  });

  // ---- each command ----------------------------------------------------------------------------------------------

  it('G2-103: each command succeeds and writes as stated, every entry with platformAdmin; list-ceos shows no name or address', async () => {
    const companyId = await company();
    const who = person();
    const runs: Array<{ command: string; scriptRunId: string; reason?: string }> = [];
    const go = async (command: string, args: Parameters<typeof identityArgs>[1], lines?: string[]) => {
      const result = await ok(identityArgs(command, { company: companyId, ...args }), lines);
      expect(result).toMatchObject({ outcome: 'ok', companyId, scriptRunId: expect.any(String) });
      runs.push({ command, scriptRunId: result.scriptRunId as string, ...(args.reason === undefined ? {} : { reason: args.reason }) });
      const { outcome, companyId: _c, scriptRunId, ...added } = result;
      return added as Record<string, any>;
    };

    const { userId } = (await go('create-first-ceo', {}, ceoLines(who))) as { userId: string };
    expect(await userRow(h, userId)).toMatchObject({ role: 'ceo', status: 'invited', email: who.email });
    const listed = await go('list-ceos', {});
    expect(listed).toEqual({ ceos: [{ userId, status: 'invited', createdAt: expect.any(String), activatedAt: null }] });

    const corrected = person();
    expect(await go('correct-address', { user: userId, reason: 'ticket 1' }, addressLines(corrected.email))).toEqual({});
    expect((await userRow(h, userId)).email).toBe(corrected.email);
    await unthrottle(corrected.email);
    expect(await go('resend-invitation', { user: userId })).toEqual({});
    expect(await go('clear-block', { user: userId })).toEqual({});

    const active = await newUser(h, 'ceo', { companyId });
    const { userId: recovery } = (await go('create-recovery-ceo', { reason: 'ticket 2' }, ceoLines(person()))) as { userId: string };
    expect(await userStatus(recovery)).toBe('invited');
    expect(await go('two-factor-keys', {})).toEqual({ keys: [{ keyId: expect.any(String), users: 1, userIds: [active.userId] }] });
    expect(await go('reset-two-factor', { user: active.userId, reason: 'ticket 3' })).toEqual({ changed: true });
    expect(await go('two-factor-keys', {})).toEqual({ keys: [] });
    expect(await go('deactivate-user', { user: userId, reason: 'ticket 4' })).toEqual({ changed: true });
    expect(await userStatus(userId)).toBe('deactivated');

    const audited = (await auditOf(h, companyId)).filter((e) => e.actor_role === 'system');
    const byRun = new Map(runs.map((r) => [r.scriptRunId, r]));
    for (const entry of audited) {
      const admin = (entry.metadata as Record<string, any>).platformAdmin;
      const ran = byRun.get(admin?.scriptRunId);
      expect(ran, `${entry.entry_type} names no run of these`).toBeDefined();
      expect(admin).toEqual({
        operator: OPERATOR, hostAccount: expect.any(String), scriptRunId: ran!.scriptRunId, command: ran!.command,
        ...(ran!.reason === undefined ? {} : { reason: ran!.reason }),
      });
    }
    // Each command that changes something writes its own entry (5.8, 8): one each, and none under another's name.
    expect(audited.map((e) => `${(e.metadata as Record<string, any>).platformAdmin.command}: ${e.entry_type}`).sort()).toEqual([
      'clear-block: sign_in_block_cleared',
      'correct-address: user_address_corrected',
      'create-first-ceo: user_created',
      'create-recovery-ceo: user_created',
      'deactivate-user: user_deactivated',
      'resend-invitation: user_invitation_requested',
      'reset-two-factor: two_factor_reset',
    ]);
  });

  // ---- every refusal ---------------------------------------------------------------------------------------------

  interface Case {
    readonly run: () => Promise<ScriptRun>;
    readonly code: Parameters<typeof refused>[1];
    readonly extra?: Parameters<typeof refused>[2];
    readonly companies: string[];
  }
  const made = async (role: 'ceo' | 'pm', options: { status?: 'active' | 'invited' | 'deactivated'; companyId?: string } = {}) =>
    newUser(h, role, options);
  const one = (command: string, args: Parameters<typeof identityArgs>[1], lines?: string[]) => () => identity(identityArgs(command, args), lines);

  const notAnother = (command: string, lines?: () => string[]): [string, () => Promise<Case>] => [
    `${command} with another company's user`,
    async () => {
      const mine = await made('ceo', { status: 'invited' });
      const theirs = await made('ceo', { status: 'invited' });
      const reason = ['correct-address', 'deactivate-user', 'reset-two-factor'].includes(command) ? 'ticket' : undefined;
      return {
        run: one(command, { company: mine.companyId, user: theirs.userId, reason }, lines?.()),
        code: 'NOT_FOUND', extra: { message: 'The user was not found.' }, companies: [mine.companyId, theirs.companyId],
      };
    },
  ];

  const inStatus = (command: string, to: 'suspend' | 'terminate', lines?: () => string[]): [string, () => Promise<Case>] => [
    `${command} for a company after ${to}`,
    async () => {
      const user = await made(command === 'create-first-ceo' ? 'pm' : 'ceo', { status: 'invited' });
      await lifecycle(to, user.companyId);
      const needsUser = command === 'correct-address' || command === 'resend-invitation';
      const reason = command === 'correct-address' || command === 'create-recovery-ceo' ? 'ticket' : undefined;
      return {
        run: one(command, { company: user.companyId, ...(needsUser ? { user: user.userId } : {}), reason }, lines?.()),
        code: to === 'suspend' ? 'TENANT_SUSPENDED' : 'TENANT_TERMINATED', companies: [user.companyId],
      };
    },
  ];

  const refusals: Array<[string, () => Promise<Case>]> = [
    ['create-first-ceo with an address in use', async () => {
      const companyId = await company();
      const taken = await made('pm');
      return { run: one('create-first-ceo', { company: companyId }, ceoLines({ name: 'Gate Refused', email: taken.email })), code: 'ADDRESS_IN_USE', companies: [companyId, taken.companyId] };
    }],
    ['create-first-ceo where a CEO is invited', async () => {
      const ceo = await made('ceo', { status: 'invited' });
      return { run: one('create-first-ceo', { company: ceo.companyId }, ceoLines(person())), code: 'CEO_EXISTS', companies: [ceo.companyId] };
    }],
    ['list-ceos for an unknown company', async () => ({
      run: one('list-ceos', { company: randomUUID() }), code: 'NOT_FOUND', extra: { message: 'The company was not found.' }, companies: [],
    })],
    ['clear-block for an unknown user', async () => {
      const companyId = await company();
      return { run: one('clear-block', { company: companyId, user: randomUUID() }), code: 'NOT_FOUND', extra: { message: 'The user was not found.' }, companies: [companyId] };
    }],
    ['reset-two-factor on a project manager', async () => {
      const pm = await made('pm');
      return { run: one('reset-two-factor', { company: pm.companyId, user: pm.userId, reason: 'ticket' }), code: 'NOT_A_CEO', extra: { message: "The company's CEO resets this user. Nothing was changed." }, companies: [pm.companyId] };
    }],
    ['--replace naming a project manager', async () => {
      const pm = await made('pm');
      return { run: one('create-recovery-ceo', { company: pm.companyId, reason: 'ticket', replace: pm.userId }, ceoLines(person())), code: 'NOT_A_CEO', extra: { message: 'That user is not a CEO. Nothing was changed.' }, companies: [pm.companyId] };
    }],
    ['correct-address for an active user', async () => {
      const ceo = await made('ceo');
      return { run: one('correct-address', { company: ceo.companyId, user: ceo.userId, reason: 'ticket' }, addressLines(person().email)), code: 'NOT_INVITED', companies: [ceo.companyId] };
    }],
    ['resend-invitation for an active user', async () => {
      const ceo = await made('ceo');
      return { run: one('resend-invitation', { company: ceo.companyId, user: ceo.userId }), code: 'NOT_INVITED', companies: [ceo.companyId] };
    }],
    ['resend-invitation twice within five minutes', async () => {
      const ceo = await made('ceo', { status: 'invited' });
      await ok(identityArgs('resend-invitation', { company: ceo.companyId, user: ceo.userId }));
      return { run: one('resend-invitation', { company: ceo.companyId, user: ceo.userId }), code: 'INVITATION_LIMIT', companies: [ceo.companyId] };
    }],
    ['deactivate-user on the last active CEO, with an invited recovery CEO', async () => {
      const ceo = await made('ceo');
      await ok(identityArgs('create-recovery-ceo', { company: ceo.companyId, reason: 'ticket' }), ceoLines(person()));
      return { run: one('deactivate-user', { company: ceo.companyId, user: ceo.userId, reason: 'ticket' }), code: 'LAST_ACTIVE_CEO', companies: [ceo.companyId] };
    }],
    ['clear-block on an archived user', async () => {
      const user = await made('pm', { status: 'deactivated' });
      return { run: one('clear-block', { company: user.companyId, user: user.userId }), code: 'USER_DEACTIVATED', companies: [user.companyId] };
    }],
    ['reset-two-factor on an archived CEO', async () => {
      const user = await made('ceo', { status: 'deactivated' });
      return { run: one('reset-two-factor', { company: user.companyId, user: user.userId, reason: 'ticket' }), code: 'USER_DEACTIVATED', companies: [user.companyId] };
    }],
    ['--replace on an archived CEO', async () => {
      const user = await made('ceo', { status: 'deactivated' });
      return { run: one('create-recovery-ceo', { company: user.companyId, reason: 'ticket', replace: user.userId }, ceoLines(person())), code: 'USER_DEACTIVATED', companies: [user.companyId] };
    }],
    ['a reason with an @', async () => {
      const ceo = await made('ceo');
      return { run: one('reset-two-factor', { company: ceo.companyId, user: ceo.userId, reason: 'ask someone@example' }), code: 'VALIDATION_ERROR', extra: { message: 'This text contains characters that are not allowed.', option: '--reason' }, companies: [ceo.companyId] };
    }],
    ['a bad name', async () => {
      const companyId = await company();
      return { run: one('create-first-ceo', { company: companyId }, ceoLines({ ...person(), name: 'x'.repeat(201) })), code: 'VALIDATION_ERROR', extra: { message: LONG_NAME }, companies: [companyId] };
    }],
    ['a bad address', async () => {
      const companyId = await company();
      return { run: one('create-first-ceo', { company: companyId }, ceoLines({ name: 'Gate Refused', email: 'nothing' })), code: 'VALIDATION_ERROR', extra: { message: BAD_ADDRESS }, companies: [companyId] };
    }],
    ['two different addresses', async () => {
      const companyId = await company();
      return { run: one('create-first-ceo', { company: companyId }, ['Gate Refused', person().email, person().email]), code: 'VALIDATION_ERROR', extra: { message: MISMATCH }, companies: [companyId] };
    }],
    ['a company id that is no UUID', async () => ({
      run: one('list-ceos', { company: 'nothing' }), code: 'USAGE_ERROR', extra: { option: '--company' }, companies: [],
    })],
    notAnother('correct-address', () => addressLines(person().email)),
    notAnother('resend-invitation'),
    notAnother('clear-block'),
    notAnother('deactivate-user'),
    inStatus('create-first-ceo', 'suspend', () => ceoLines(person())),
    inStatus('create-first-ceo', 'terminate', () => ceoLines(person())),
    inStatus('correct-address', 'suspend', () => addressLines(person().email)),
    inStatus('resend-invitation', 'terminate'),
    inStatus('create-recovery-ceo', 'suspend', () => ceoLines(person())),
  ];

  it.each(refusals)('G2-104: %s is refused and nothing is written', async (_case, prepare) => {
    const c = await prepare();
    await writesNothing(h, c.companies, async () => refused(await c.run(), c.code, c.extra));
  });

  it('G2-104: the other commands work for a suspended company', async () => {
    const ceo = await made('ceo');
    await lifecycle('suspend', ceo.companyId);
    for (const command of ['list-ceos', 'two-factor-keys']) await ok(identityArgs(command, { company: ceo.companyId }));
    await ok(identityArgs('clear-block', { company: ceo.companyId, user: ceo.userId }));
    await ok(identityArgs('reset-two-factor', { company: ceo.companyId, user: ceo.userId, reason: 'ticket' }));
  });

  it('G2-191: reset-two-factor with another company\'s user is NOT_FOUND', async () => {
    const [, prepare] = notAnother('reset-two-factor');
    const c = await prepare();
    await writesNothing(h, c.companies, async () => refused(await c.run(), c.code, c.extra));
  });

  it('G2-105: create-first-ceo twice at once: one CEO, one CEO_EXISTS', async () => {
    const companyId = await company();
    // Both are seen waiting on the guard before either may count the CEOs. UC2-15 makes the row only if it is missing.
    await h.ownerQuery('INSERT INTO identity.company_guards (company_id) VALUES ($1) ON CONFLICT DO NOTHING', [companyId]);
    const lock = await holdRowLock(h, LOCK_GUARD, [companyId]);
    const args = identityArgs('create-first-ceo', { company: companyId });
    let first: ReturnType<typeof spawnCli> | undefined;
    let second: Promise<ScriptRun> | undefined;
    try {
      first = spawnCli({ script: IDENTITY_SCRIPT, args, env: scriptEnv(), capture: createLogCapture(), input: `${ceoLines(person()).join('\n')}\n` });
      await waitForLockWaiters(h, 1, { timeoutMs: PROCESS_START_BOUND_MS });
      // in this process, so that it arrives well within the first one's lock timeout
      second = identity(args, ceoLines(person()));
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const [a, b] = await Promise.all([first, second]);
    expect([a!.code, b!.code]).toEqual([0, 3]);
    refused(b!, 'CEO_EXISTS');
    expect((await h.ownerQuery('SELECT count(*)::int AS n FROM identity.users WHERE company_id = $1', [companyId])).rows[0]).toEqual({ n: 1 });
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G2-106: correct-address supersedes the old link and asks for a new one', async () => {
    const companyId = await company();
    const who = person();
    const { userId } = (await ok(identityArgs('create-first-ceo', { company: companyId }), ceoLines(who))) as { userId: string };
    await deliver(h, worker, companyId);
    const old = gate.email.linkToken(who.email);
    const next = person();
    await ok(identityArgs('correct-address', { company: companyId, user: userId, reason: 'ticket' }), addressLines(next.email));
    // Superseded by the command itself. Once the address has changed the old link is refused for that too.
    expect((await tokensOf(h, userId)).map((t) => t.superseded)).toEqual([true]);
    await deliver(h, worker, companyId);
    expectError(await gate.post('/password-reset/confirm', { token: old, password: 'a new pass phrase 106' }), 'INVALID_LINK');
    const res = await gate.post('/password-reset/confirm', { token: gate.email.linkToken(next.email), password: 'a new pass phrase 106' });
    expect([res.status, res.body.data?.next]).toEqual([200, 'two_factor_setup']);
  });

  it('G2-107: clear-block lets the right password in at once, zeroes the four counters and the re-entry count, and deletes no row', async () => {
    const user = await made('ceo');
    const purposes = ['sign_in', 'reset', 'invitation', 'two_factor'] as const;
    for (const purpose of purposes) await setAttemptRow(h, user.email, purpose, { count: 9, windowStartedSecondsAgo: 60, blockedForSeconds: 600 });
    await h.ownerQuery(
      `UPDATE identity.credentials SET reentry_count = 9, reentry_blocked_until = now() + interval '10 minutes' WHERE user_id = $1`, [user.userId]);
    expectError(await gate.login(user.email), 'TOO_MANY_ATTEMPTS');
    await ok(identityArgs('clear-block', { company: user.companyId, user: user.userId }));
    for (const purpose of purposes) {
      expect([purpose, await attemptRow(h, user.email, purpose)]).toEqual([purpose, expect.objectContaining({ failure_count: 0, blocked_until: null })]);
    }
    expect((await h.ownerQuery('SELECT reentry_count, reentry_blocked_until FROM identity.credentials WHERE user_id = $1', [user.userId])).rows[0])
      .toEqual({ reentry_count: 0, reentry_blocked_until: null });
    expect((await gate.login(user.email)).status).toBe(200);
  });

  it('G2-107: clear-block on an archived user leaves the counters as they were', async () => {
    const user = await made('pm', { status: 'deactivated' });
    await setAttemptRow(h, user.email, 'sign_in', { count: 7, windowStartedSecondsAgo: 60 });
    refused(await identity(identityArgs('clear-block', { company: user.companyId, user: user.userId })), 'USER_DEACTIVATED');
    expect((await attemptRow(h, user.email))!.failure_count).toBe(7);
  });

  it.each([['--ceo-name'], ['--ceo-email']])('G2-108: %s is USAGE_ERROR and its value is not echoed', async (option) => {
    const companyId = await company();
    const value = `zzvalue-${randomUUID()}@gate.example.invalid`;
    const before = await written(h);
    for (const r of [
      await identity([...identityArgs('create-first-ceo', { company: companyId }), option, value], ceoLines(person())),
      await tenant([...provisionArgs(), option, value], ceoLines(person())),
    ]) {
      refused(r, 'USAGE_ERROR');
      expect(r.stderr.includes(value)).toBe(false);
    }
    expect(await written(h)).toEqual(before);
  });

  // ---- 109: through npm ------------------------------------------------------------------------------------------

  function npmRun(args: string[], input: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const cli = process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath : join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (!existsSync(cli)) throw new Error('gate: npm-cli.js was not found');
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, APPDATA: process.env.APPDATA, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ...scriptEnv() })) {
      if (value !== undefined) env[name] = value;
    }
    return new Promise((done, reject) => {
      const child = spawn(process.execPath, [cli, 'run', '-s', ...args], { cwd: defaultAppRoot(), env, timeout: 90_000 });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += String(c)));
      child.stderr.on('data', (c) => (stderr += String(c)));
      child.on('error', reject);
      child.on('close', (code) => done({ code, stdout, stderr }));
      child.stdin.end(input);
    });
  }

  it('G2-109: through npm run -s with piped input the values reach the script and appear in neither stream', async () => {
    const companyId = await company();
    const who = person();
    const r = await npmRun(['identity', '--', ...identityArgs('create-first-ceo', { company: companyId })], `${ceoLines(who).join('\n')}\n`);
    expect(r.code).toBe(0);
    const { userId } = JSON.parse(r.stdout.trim()) as { userId: string };
    expect(await userRow(h, userId)).toMatchObject({ display_name: who.name, email: who.email });
    for (const text of [r.stdout, r.stderr]) expect(text.includes(who.email) || text.includes(who.name)).toBe(false);
  }, PROCESS_TEST_TIMEOUT_MS);

  // ---- 66: the authority port ------------------------------------------------------------------------------------

  const withoutAuthority = (role: 'api' | 'worker', binding: 'bound' | 'unbound') =>
    spawnCli({
      script: 'server/tests/support/phase2/without-authority.cli.ts', args: [role, binding],
      env: role === 'api' ? apiEnv() : workerEnv(), capture: createLogCapture(),
    });

  it.each(['api', 'worker'] as const)('G2-66: the %s without platform.userAuthority does not start, with one FATAL line naming it', async (role) => {
    const r = await withoutAuthority(role, 'unbound');
    const fatal = r.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as { level: unknown; message?: string })
      .filter((line) => line.level === 60 || String(line.level).toLowerCase() === 'fatal');
    expect([r.code, fatal.length]).toEqual([1, 1]);
    expect(fatal[0]!.message).toContain('"platform.userAuthority"');
    // the twin: the same list with the port bound starts
    expect((await withoutAuthority(role, 'bound')).code).toBe(0);
  }, PROCESS_TEST_TIMEOUT_MS);

  // ---- 111: start-up --------------------------------------------------------------------------------------------

  // the default limit (a process start under load can take most of a minute)
  const boot = (script: string, env: Record<string, string | undefined>) => spawnCli({ script, env, capture: createLogCapture() });
  const freePort = () =>
    new Promise<string>((done) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => done(String(port)));
      });
    });
  const bad = [['missing', undefined], ['with a path', 'https://ledger.example.invalid/app'], ['plain http for another host', 'http://ledger.example.invalid']] as const;

  it.each(bad)('G2-111: APP_ORIGIN %s: the API and the full-mode worker do not start and name it', async (_case, origin) => {
    const api = await boot('server/index.ts', { ...apiEnv({ NODE_ENV: 'development', PORT: await freePort() }), APP_ORIGIN: origin });
    const job = await boot('server/worker.ts', { ...workerEnv(), NODE_ENV: 'development', APP_ORIGIN: origin });
    for (const [name, r] of [['api', api], ['worker', job]] as const) {
      expect([name, r.code !== null && r.code !== 0]).toEqual([name, true]); // it stopped by itself
      expect(r.stdout + r.stderr).toContain('APP_ORIGIN');
    }
  }, PROCESS_TEST_TIMEOUT_MS);

  /** The process is stopped as soon as it says it is up. */
  const comesUp = async (script: string, env: Record<string, string | undefined>, ready: string) => {
    const running = startCli({ script, env, capture: createLogCapture() });
    const up = await killWhenPrinted(running, `"message":"${ready}"`);
    const r = await running.done;
    expect({ script, up, stderr: up ? '' : r.stderr.slice(-300) }).toEqual({ script, up: true, stderr: '' });
  };

  it('G2-111: a good value starts both, frontend-only mode starts without one, and so does the script', async () => {
    await drainOutbox(h); // a started worker claims whatever waits
    await comesUp('server/index.ts', apiEnv({ NODE_ENV: 'development', PORT: await freePort() }), 'serving');
    await comesUp('server/index.ts', frontendOnlyEnv({ PORT: await freePort() }), 'serving');
    await comesUp('server/worker.ts', { ...workerEnv(), NODE_ENV: 'development' }, 'worker started');
    const ceo = await made('ceo');
    expect((scriptEnv() as Record<string, string>).APP_ORIGIN).toBeUndefined();
    await ok(identityArgs('list-ceos', { company: ceo.companyId }));
  }, PROCESS_TEST_TIMEOUT_MS + 2 * PROCESS_START_BOUND_MS);

  // ---- 113 -------------------------------------------------------------------------------------------------------

  it('G2-113: every use case but checkFirstCeoInput wants a script context, and each writing one platformAdmin', async () => {
    const logger = createScriptLogger('error', createLogCapture().destination);
    const runtime = await openScriptRuntime([tenantModule, createIdentityModule()], scriptEnv(), { installRunner: () => undefined, logger });
    try {
      const admin = createIdentityAdmin({ logger });
      const target = await made('ceo', { status: 'invited' });
      const platformAdmin = { operator: OPERATOR, hostAccount: 'gate', scriptRunId: randomUUID(), command: 'gate', reason: 'ticket' };
      // A company with no CEO, so that createInitialCeo is refused for the reason asked about and no other.
      const bare = await company();
      const call = (given: Record<string, unknown>) => {
        const who = { userId: target.userId, ...given };
        const ceoInput = { ...person(), ...given };
        return {
          createInitialCeo: (uow: any) => admin.createInitialCeo(uow, ceoInput as any),
          createRecoveryCeo: (uow: any) => admin.createRecoveryCeo(uow, ceoInput as any),
          correctInvitedAddress: (uow: any) => admin.correctInvitedAddress(uow, { ...who, email: person().email } as any),
          resendInvitation: (uow: any) => admin.resendInvitation(uow, who as any),
          clearSignInBlock: (uow: any) => admin.clearSignInBlock(uow, who as any),
          deactivateUserByOperator: (uow: any) => admin.deactivateUserByOperator(uow, who as any),
          resetTwoFactorByOperator: (uow: any) => admin.resetTwoFactorByOperator(uow, who as any),
        };
      };
      const reading = { listCeos: (uow: any) => admin.listCeos(uow), countTwoFactorKeys: (uow: any) => admin.countTwoFactorKeys(uow) };
      // The list is every function of the object: a new one must be added here.
      expect(Object.keys({ ...call({ platformAdmin }), ...reading }).sort()).toEqual(Object.keys(admin).sort());
      const contexts = {
        'a CEO': (companyId: string) => h.userContext({ role: 'ceo', companyId, userId: target.userId }),
        'an unbranded system': (companyId: string) => createSystemContext(companyId, 'identity-cli'),
      };
      const inCompany = (name: string) => (name === 'createInitialCeo' ? bare : target.companyId);
      await writesNothing(h, [target.companyId, bare], async () => {
        for (const [kind, contextFor] of Object.entries(contexts)) {
          for (const [name, work] of Object.entries({ ...call({ platformAdmin }), ...reading })) {
            await expect(runtime.runInTransactionAs('identity', contextFor(inCompany(name)), work as any), `${name} for ${kind}`)
              .rejects.toMatchObject({ name: 'ForbiddenError' });
          }
        }
        for (const [name, work] of Object.entries(call({}))) {
          await expect(runtime.runInTransactionAs('identity', runtime.createContext(inCompany(name), 'identity-cli'), work as any), `${name} with no platformAdmin`)
            .rejects.toMatchObject({ name: 'InvalidValueError', field: 'platformAdmin' });
        }
      });
      // Control: the same runtime lets the script's context with its record through.
      await expect(runtime.runInTransactionAs('identity', runtime.createContext(target.companyId, 'identity-cli'), reading.listCeos)).resolves.toHaveLength(1);
      await expect(runtime.runInTransactionAs('identity', runtime.createContext(bare, 'identity-cli'), call({ platformAdmin }).createInitialCeo as any))
        .resolves.toMatchObject({ userId: expect.any(String) });
      expect(typeof checkFirstCeoInput).toBe('function');
    } finally {
      await runtime.close();
    }
  });

  // ---- recovery --------------------------------------------------------------------------------------------------

  it('G2-115: create-recovery-ceo with an active CEO makes a second, invited one and leaves the first alone', async () => {
    const ceo = await made('ceo');
    await signInAs(h, ceo);
    const before = await userRow(h, ceo.userId);
    const { userId, ...rest } = await ok(identityArgs('create-recovery-ceo', { company: ceo.companyId, reason: 'ticket' }), ceoLines(person()));
    expect(rest).not.toHaveProperty('replacedUserId');
    expect(await userRow(h, userId as string)).toMatchObject({ role: 'ceo', status: 'invited' });
    expect(await userRow(h, ceo.userId)).toEqual(before);
    expect(await liveSessions(h, ceo.userId)).toHaveLength(1);
  });

  it('G2-116: deactivate-user archives the old CEO, who keeps the address; the new one reactivates them with another', async () => {
    const old = await made('ceo');
    await signInAs(h, old);
    const actor = await aCeo(h, old.companyId); // the second, `active`
    expect(await ok(identityArgs('deactivate-user', { company: old.companyId, user: old.userId, reason: 'ticket' }))).toMatchObject({ changed: true });
    expect(await userRow(h, old.userId)).toMatchObject({ status: 'deactivated', released: false, email: old.email });
    expect(await liveSessions(h, old.userId)).toEqual([]);
    const next = person();
    const res = await gate.post(`/users/${old.userId}/reactivate`, { role: 'ceo', email: next.email, ...again(gate) }, { token: actor.token });
    gate.clock.advanceSteps();
    expect([res.status, res.body.error]).toEqual([200, undefined]);
    expect(await userRow(h, old.userId)).toMatchObject({ status: 'invited', email: next.email });
    expect(await ok(identityArgs('deactivate-user', { company: old.companyId, user: old.userId, reason: 'ticket' }))).toMatchObject({ changed: true });
    expect(await ok(identityArgs('deactivate-user', { company: old.companyId, user: old.userId, reason: 'ticket' }))).toMatchObject({ changed: false });
  });

  const replace = (companyId: string, userId: string, who = person()) =>
    identity(identityArgs('create-recovery-ceo', { company: companyId, reason: 'ticket', replace: userId }), ceoLines(who));
  const replaced = async (companyId: string, userId: string, who = person()) => {
    const r = await replace(companyId, userId, who);
    expect([r.code, outcomeLines(r).at(-1)?.code]).toEqual([0, undefined]);
    return resultOf(r) as { userId: string; replacedUserId: string };
  };

  it('G2-196: --replace on the only active CEO archives them and invites the recovery CEO, who becomes active by the link', async () => {
    const old = await made('ceo');
    await signInAs(h, old);
    const who = person();
    const result = await replaced(old.companyId, old.userId, who);
    expect(result.replacedUserId).toBe(old.userId);
    expect(await userStatus(old.userId)).toBe('deactivated');
    expect(await userStatus(result.userId)).toBe('invited');
    expect(await liveSessions(h, old.userId)).toEqual([]);
    const entries = await auditOf(h, old.companyId);
    const created = entries.find((e) => e.entry_type === 'user_created')!;
    expect(created.metadata).toMatchObject({ replacedUserId: old.userId, platformAdmin: { command: 'create-recovery-ceo' } });
    expect(entries.find((e) => e.entry_type === 'user_deactivated')!.metadata).toMatchObject({ platformAdmin: { command: 'create-recovery-ceo' } });
    await deliver(h, worker, old.companyId);
    const set = await gate.post('/password-reset/confirm', { token: gate.email.linkToken(who.email), password: 'a new pass phrase 196' });
    expect([set.status, set.body.data?.next]).toEqual([200, 'two_factor_setup']);
    expect(await userStatus(result.userId)).toBe('active');
  });

  it('G2-196: an address in use, or an unknown target, changes nothing; an invited target and one of several CEOs work', async () => {
    const first = await made('ceo');
    const companyId = first.companyId;
    const taken = await made('pm');
    await writesNothing(h, [companyId], async () => {
      refused(await replace(companyId, first.userId, { name: 'Gate Refused', email: taken.email }), 'ADDRESS_IN_USE');
      refused(await replace(companyId, randomUUID()), 'NOT_FOUND', { message: 'The user was not found.' });
    });
    const invited = await made('ceo', { companyId, status: 'invited' });
    expect((await replaced(companyId, invited.userId)).replacedUserId).toBe(invited.userId);
    const second = await made('ceo', { companyId });
    expect((await replaced(companyId, second.userId)).replacedUserId).toBe(second.userId);
    expect(await userStatus(first.userId)).toBe('active');
  });

  it('G2-196: a second hostile CEO found afterwards: deactivate the unused recovery CEO, then replace again with its address', async () => {
    const first = await made('ceo');
    const second = await made('ceo', { companyId: first.companyId, status: 'invited' });
    const who = person();
    const unused = await replaced(first.companyId, first.userId, who);
    await h.ownerQuery(`UPDATE identity.users SET status = 'active', activated_at = now() WHERE user_id = $1`, [second.userId]);
    await ok(identityArgs('deactivate-user', { company: first.companyId, user: unused.userId, reason: 'ticket' }));
    const again2 = await replaced(first.companyId, second.userId, who);
    expect((await userRow(h, again2.userId)).email).toBe(who.email);
    expect(await userStatus(second.userId)).toBe('deactivated');
  });

  it('G2-196: a failed send leaves the commit, and resend-invitation sends a link', async () => {
    const old = await made('ceo');
    const who = person();
    await drainOutbox(h);
    const result = await replaced(old.companyId, old.userId, who);
    const failed = async () => (await h.ownerQuery(
      `SELECT 1 FROM intelligence.event_outbox WHERE company_id = $1 AND status = 'failed' AND last_error IS NOT NULL`, [old.companyId])).rowCount;
    gate.email.mode = 'fail';
    try {
      await putFirst(h, { companyId: old.companyId });
      for (let i = 0; i < 20 && (await failed()) === 0; i += 1) await worker.worker.runOnce();
    } finally {
      gate.email.mode = 'accept';
    }
    expect(await failed()).toBe(1);
    expect([await userStatus(old.userId), await userStatus(result.userId)]).toEqual(['deactivated', 'invited']);
    // The retry is let through first, so that the link after it is the resend's own.
    await h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = now() WHERE company_id = $1 AND status = 'failed'`, [old.companyId]);
    await deliver(h, worker, old.companyId);
    const retried = gate.email.linkToken(who.email);
    await unthrottle(who.email);
    await ok(identityArgs('resend-invitation', { company: old.companyId, user: result.userId }));
    await deliver(h, worker, old.companyId);
    expect(gate.email.linkToken(who.email)).not.toBe(retried);
  });

  // ---- 198: the replacement against the hostile CEO --------------------------------------------------------------

  // Both lock the hostile CEO's user row. By 4.3's table a creation (UC2-09) takes no company guard, so the row is what holds both.
  const LOCK_ACTOR = 'SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE';
  const hostileActs = [
    ['archiving a PM', async (companyId: string) => {
      const pm = await made('pm', { companyId });
      return { path: `/users/${pm.userId}/deactivate`, body: () => undefined, done: async () => (await userStatus(pm.userId)) === 'deactivated' };
    }],
    ['creating a CEO', async (_companyId: string) => {
      const who = person();
      return {
        path: '/users', body: () => ({ displayName: who.name, email: who.email, role: 'ceo', ...again(gate) }),
        done: async () => (await h.ownerQuery('SELECT 1 FROM identity.sign_in_addresses WHERE email = $1', [who.email])).rowCount === 1,
      };
    }],
  ] as const;

  describe.each(hostileActs)('G2-198: --replace against the hostile CEO %s', (_name, make) => {
    it.each(['their act', 'the script'] as const)('%s first', async (first) => {
      const hostile = await aCeo(h);
      const { companyId } = hostile;
      const act = await make(companyId);
      const theirs = () => start(gate.post(act.path, act.body(), { token: hostile.token }));
      const mine = () => replace(companyId, hostile.user.userId);
      const held = await holdRowLock(h, LOCK_ACTOR, [hostile.user.userId]);
      let request!: ReturnType<typeof theirs>;
      let script!: ReturnType<typeof mine>;
      try {
        if (first === 'their act') {
          request = theirs();
          await waitForLockWaiters(h, 1);
          script = mine();
        } else {
          script = mine();
          await waitForLockWaiters(h, 1);
          request = theirs();
        }
        await waitForLockWaiters(h, 2);
      } finally {
        await held.release();
      }
      const [res, ran] = await Promise.all([request, script]);
      gate.clock.advanceSteps();
      expect([ran.code, outcomeLines(ran).at(-1)?.code]).toEqual([0, undefined]);
      if (first === 'their act') {
        expect(res.status).toBeLessThan(300);
        expect(await act.done()).toBe(true);
      } else {
        expectError(res, 'FORBIDDEN');
        expect(await act.done()).toBe(false);
      }
      expect(await userStatus((resultOf(ran) as { userId: string }).userId)).toBe('invited');
      expect(await userStatus(hostile.user.userId)).toBe('deactivated');
      expect(h.logs.everything().filter((l) => l.includes('40P01'))).toHaveLength(0);
    });
  });
});

