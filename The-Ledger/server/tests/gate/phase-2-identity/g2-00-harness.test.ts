/** Controls on the helpers of the Phase 2 gate, so that a row cannot fail, or pass, because of them. */
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleDeps, ModuleRegistration } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { addressHash, ageEmailCodeSend, attemptRow, identityState, setAttemptRow } from '../../support/phase2/state.ts';
import { gateClock } from '../../support/phase2/clock.ts';
import { identityApp, identityModules } from '../../support/phase2/identity-app.ts';
import { IDENTITY_ROUTES_MERGED } from '../../support/phase2/routes-merged.ts';
import { USER_AUTHORITY_STUB_MODULE, withPlatformStubs } from '../../support/probe-modules.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { base32Decode, totpCode, totpStep, wrongCode } from '../../support/phase2/totp.ts';
import { apiEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH, fixtureTotpSecret, seedUser, signInAs } from '../../support/users.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('HARNESS(phase 2)', () => {
  // The stand-in answers "active, session live" for everyone: under it, G2-62, G2-63 and G2-67 would prove nothing.
  it.skipIf(!IDENTITY_ROUTES_MERGED)('HARNESS(authority): the gate app of Phase 2 runs with no authority stub', () => {
    const names = withPlatformStubs(identityModules()).map((m) => m.name);
    expect(names).toContain('identity');
    expect(names).not.toContain(USER_AUTHORITY_STUB_MODULE);
  });

  it('HARNESS(totp): the RFC 6238 Appendix B values for SHA-1, and base32', () => {
    const secret = Buffer.from('12345678901234567890');
    const values: Array<[number, string]> = [
      [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
      [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
    ];
    for (const [seconds, code] of values) expect(totpCode(secret, totpStep(new Date(seconds * 1000)), 8)).toBe(code);
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
  });

  it('HARNESS(totp): a wrong code is right for no step of the window', () => {
    const at = gateClock().now();
    const wrong = wrongCode(fixtureTotpSecret(), at);
    expect([-1, 0, 1].map((d) => totpCode(fixtureTotpSecret(), totpStep(at) + d))).not.toContain(wrong);
  });

  it('HARNESS(clock): it stands still until moved', () => {
    const clock = gateClock();
    const first = clock.now().getTime();
    expect(clock.now().getTime()).toBe(first);
    clock.advanceSteps();
    expect(totpStep(clock.now())).toBe(totpStep(new Date(first)) + 1);
  });

  it('HARNESS(users): the cached hash is bcrypt cost 12 of the fixture password', async () => {
    expect(FIXTURE_PASSWORD_HASH).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
    await expect(bcrypt.compare(FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH)).resolves.toBe(true);
  });

  it('HARNESS(engine): its hashes pass the column check and match only their password', async () => {
    const engine = passwordEngine();
    const hash = await engine.hash('gate engine password one');
    expect(hash).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
    await expect(engine.compare('gate engine password one', hash)).resolves.toBe(true);
    await expect(engine.compare('gate engine password two', hash)).resolves.toBe(false);
    await expect(engine.compare(FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH)).resolves.toBe(true);
    expect(engine.compared).toHaveLength(3);
    expect(engine.hashed()).toBe(1);
  });

  it('HARNESS(app): the app with the identity and tenant modules builds', async () => {
    const { app } = await identityApp(h);
    expect(app).toBeTypeOf('function');
  });

  // The real module declares no capability yet, so a stand-in shows that the seams reach one that does.
  const standIn = (seen: ModuleDeps[]): ModuleRegistration => ({
    name: 'identity',
    capabilities: ['auth', 'email'],
    apiRouters: { '/auth': (deps) => (seen.push(deps), Router()) },
    subscribers: (deps) => (seen.push(deps), []),
  });

  it('HARNESS(app): the engine, the transport and the keys reach a module that declares auth and email', async () => {
    const seen: ModuleDeps[] = [];
    const engine = passwordEngine();
    const email = recordingEmail();
    await h.buildApp({ env: apiEnv(), modules: [standIn(seen)], passwordEngine: engine, emailTransport: email.transport });
    const deps = seen[0]!;
    // no request here: the queue allows a caller that has none
    await expect(deps.auth!.passwords.withTurn(undefined, (turn) => turn.compare(FIXTURE_PASSWORD, FIXTURE_PASSWORD_HASH))).resolves.toBe(true);
    expect(engine.compared).toEqual([FIXTURE_PASSWORD_HASH]);
    const aad = Buffer.from('gate aad');
    expect(deps.auth!.open(deps.auth!.seal(Buffer.from('gate secret'), aad), aad).toString()).toBe('gate secret');
    expect(deps.email!.isConfigured()).toBe(true);
    await deps.email!.send({ kind: 'reset', to: 'seam@gate.example.invalid', token: 'gate-token' });
    expect(email.linkToken('seam@gate.example.invalid')).toBe('gate-token');
  });

  it('HARNESS(app): with no transport the provider is not configured, and the worker has email and no auth', async () => {
    const seen: ModuleDeps[] = [];
    await h.buildApp({ env: apiEnv(), modules: [standIn(seen)] });
    expect(seen[0]!.email!.isConfigured()).toBe(false);
    seen.length = 0;
    const email = recordingEmail();
    const worker = await h.createTestWorker({ modules: [standIn(seen)], emailTransport: email.transport });
    await worker.stop();
    expect([seen[0]!.auth, seen[0]!.email!.isConfigured()]).toEqual([undefined, true]);
  });

  it('HARNESS(state): the counter and ageing helpers write what they say', async () => {
    const address = 'counter.seam@gate.example.invalid';
    await setAttemptRow(h, address, 'sign_in', { count: 3, windowStartedSecondsAgo: 60 });
    expect(await attemptRow(h, address)).toMatchObject({ failure_count: 3, blocked_until: null });
    await setAttemptRow(h, address, 'sign_in', { count: 5, windowStartedSecondsAgo: 960, blockedForSeconds: 600 });
    const row = (await attemptRow(h, address))!;
    expect(row.failure_count).toBe(5);
    expect(row.blocked_until!.getTime() - row.window_started_at.getTime()).toBeGreaterThan(1_500_000);
    expect(addressHash(address)).toHaveLength(32);

    const companyId = await freshCompany(h, { users: false });
    const worker = await seedUser(h, { companyId, role: 'worker' });
    await h.ownerQuery('UPDATE identity.credentials SET email_code_last_send_at = now() WHERE user_id = $1', [worker.userId]);
    await ageEmailCodeSend(h, worker.userId);
    const aged = await h.ownerQuery<{ old: boolean }>("SELECT email_code_last_send_at < now() - interval '60 seconds' AS old FROM identity.credentials WHERE user_id = $1", [worker.userId]);
    expect(aged.rows).toEqual([{ old: true }]);
    const state = await identityState(h, companyId);
    expect([state.rows.users!.length, state.rows.credentials!.length, state.rows.sign_in_attempts!.length > 0]).toEqual([1, 1, true]);
  });

  it('HARNESS(users): a session made 16 minutes ago with the right to replace an authenticator (G2-184)', async () => {
    const companyId = await freshCompany(h, { users: false });
    const ceo = await seedUser(h, { companyId, role: 'ceo' });
    const { sessionId } = await signInAs(h, ceo, { ageSeconds: 960, mayReplaceAuthenticator: true, tokenExpiresInSeconds: 120, lifecycleVersion: 7 });
    const found = await h.ownerQuery(
      `SELECT s.may_replace_authenticator AS may, s.tenant_lifecycle_version AS version,
              round(extract(epoch FROM now() - s.created_at) / 60)::int AS age_minutes,
              round(extract(epoch FROM s.absolute_expires_at - s.created_at) / 86400)::int AS days,
              t.expires_at - now() < interval '121 seconds' AS short
         FROM identity.sessions s JOIN identity.refresh_tokens t USING (session_id) WHERE s.session_id = $1`,
      [sessionId],
    );
    expect(found.rows).toEqual([{ may: true, version: 7, age_minutes: 16, days: 30, short: true }]);
  });
});
