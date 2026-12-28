/** G2-192, G2-193: links and set-up tokens superseded, or sent, while another step waits. Spec: 4.13, 5.4, 5.6, 9.11. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { drainOutbox, putFirst } from '../../support/outbox-helpers.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import { identityWorker } from '../../support/phase2/identity-app.ts';
import { authenticatorRow, holdThenCommit, LOCK_USER, newUser, seedLinkToken, sessionsOf } from '../../support/phase2/seed.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { addressHash, setAttemptRow } from '../../support/phase2/state.ts';
import { deliver, tokensOf, userRow } from '../../support/phase2/users-api.ts';
import { FIXTURE_PASSWORD, type SeededUser } from '../../support/users.ts';

const NEW_PASSWORD = 'a password chosen by the link';

describe('link races', () => {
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
  beforeEach(async () => {
    await drainOutbox(h);
    gate.email.clear();
    gate.engine.clear();
    gate.clock.advance(120_000);
  });

  const setPassword = (token: string, password = NEW_PASSWORD) => gate.post('/password-reset/confirm', { token, password });
  const setup = (setupToken: string, password = NEW_PASSWORD) => gate.post('/two-factor/setup', { setupToken, password });
  const unset = () => newUser(h, 'pm', { authenticator: false });
  const deliveries = async (user: SeededUser) =>
    (await h.ownerQuery<{ status: string }>('SELECT status FROM intelligence.event_outbox WHERE company_id = $1', [user.companyId])).rows.map((r) => r.status);

  /** A password link used while the send of `make` is held; the set-up token of the answer. */
  const usedWhileSending = async (user: SeededUser, make: () => Promise<void>): Promise<string> => {
    const earlier = await seedLinkToken(h, user, { purpose: 'reset' });
    await make();
    const latch = gate.email.hold();
    await putFirst(h, { companyId: user.companyId });
    const run = worker.worker.runOnce();
    let setupToken: string;
    try {
      await bounded(latch.reached);
      const res = await setPassword(earlier);
      expect([res.status, res.body.data?.next]).toEqual([200, 'two_factor_setup']);
      setupToken = res.body.data.setupToken as string;
    } finally {
      latch.release();
      await run;
    }
    await deliver(h, worker, user.companyId);
    expect((await deliveries(user)).filter((s) => s !== 'delivered')).toEqual([]);
    return setupToken;
  };

  it('G2-192: a set-up token from set-password works although a reset send was held and another request delivered', async () => {
    const user = await unset();
    const token = await usedWhileSending(user, async () => void (await gate.post('/password-reset', { email: user.email })));
    await h.ownerQuery(`UPDATE identity.sign_in_attempts SET blocked_until = clock_timestamp() - interval '1 second' WHERE purpose = 'reset'`);
    expect((await gate.post('/password-reset', { email: user.email })).status).toBe(202);
    await deliver(h, worker, user.companyId);
    expect((await setup(token)).status).toBe(200);
  });

  it('G2-192: with a set-up send held, set-password returns its token and both commit', async () => {
    const user = await unset();
    const token = await usedWhileSending(user, async () => {
      expect((await gate.login(user.email)).body.data.next).toBe('set_up_by_email');
    });
    expect((await setup(token)).status).toBe(200);
  });

  it.each(['worker', 'ceo'] as const)('G2-193: a %s\'s link superseded between the read and the lock is INVALID_LINK and nothing changes', async (role) => {
    const user = await newUser(h, role, { authenticator: false });
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    const before = { user: await userRow(h, user.userId), sessions: await sessionsOf(h, user.userId) };
    const latch = gate.engine.hold();
    const answer = start(setPassword(token));
    try {
      await bounded(latch.reached);
      await h.ownerQuery('UPDATE identity.password_tokens SET superseded_at = now() WHERE user_id = $1', [user.userId]);
      await seedLinkToken(h, user, { purpose: 'reset' });
    } finally {
      latch.release();
    }
    expectError(await answer, 'INVALID_LINK');
    expect({ user: await userRow(h, user.userId), sessions: await sessionsOf(h, user.userId) }).toEqual(before);
  });

  it('G2-193: a set-up confirm whose token set-password supersedes while it waits confirms nothing', async () => {
    const user = await unset();
    const setupToken = await seedLinkToken(h, user);
    const begun = await setup(setupToken, FIXTURE_PASSWORD);
    expect(begun.status).toBe(200);
    const secret = base32Decode(begun.body.data.secret as string);
    const reset = await seedLinkToken(h, user, { purpose: 'reset' });
    const lock = await holdRowLock(h, LOCK_USER, [user.userId]);
    let first: ReturnType<typeof start>;
    let second: ReturnType<typeof start>;
    try {
      first = start(setPassword(reset));
      await waitForLockWaiters(h, 1);
      second = start(gate.post('/two-factor/setup/confirm', { setupToken, password: FIXTURE_PASSWORD, code: gate.code(secret) }));
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    expect((await first).status).toBe(200);
    expectError(await second, 'INVALID_LINK');
    expect((await authenticatorRow(h, user.userId))!.confirmed).toBe(false);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });

  it('an invitation delivered while the first one sets the password is left live, and is INVALID_LINK', async () => {
    const user = await newUser(h, 'worker', { status: 'invited' });
    const first = await seedLinkToken(h, user, { purpose: 'invitation' });
    expect((await gate.post('/password-reset', { email: user.email })).status).toBe(202);
    await setAttemptRow(h, user.email, 'sign_in', { count: 1, windowStartedSecondsAgo: 10 });
    // Set-password stops at this row with its link marked used and nothing committed. The delivery then reads
    // `invited`, sends, and waits for the used link's row before it writes its own.
    const lock = await holdRowLock(h, "SELECT 1 FROM identity.sign_in_attempts WHERE address_hash = $1 AND purpose = 'sign_in' FOR UPDATE", [addressHash(user.email)]);
    let setting: ReturnType<typeof start>;
    let delivering: Promise<unknown>;
    try {
      setting = start(setPassword(first));
      await waitForLockWaiters(h, 1);
      await putFirst(h, { companyId: user.companyId });
      delivering = worker.worker.runOnce();
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    expect((await setting).status).toBe(204);
    await delivering;
    expect((await tokensOf(h, user.userId)).map((t) => [t.purpose, t.used, t.superseded])).toEqual([['invitation', true, false], ['invitation', false, false]]);
    const hash = (await userRow(h, user.userId)).password_hash;
    expectError(await setPassword(gate.email.linkToken(user.email), 'a third long password'), 'INVALID_LINK');
    expect((await userRow(h, user.userId)).password_hash).toBe(hash);
  });

  // 5.4: what was read before the lock is read again. The owner archives the account and nothing else: the route would
  // also end the link, and hide a status that is not read again.
  const ARCHIVE = "UPDATE identity.users SET status = 'deactivated', deactivated_at = clock_timestamp() WHERE user_id = $1";

  it.each(['worker', 'pm'] as const)('G2-193: a %s archived between the read and the lock of set-password is INVALID_LINK and keeps the hash', async (role) => {
    const user = await newUser(h, role, { authenticator: false });
    const token = await seedLinkToken(h, user, { purpose: 'reset' });
    const before = (await userRow(h, user.userId)).password_hash;
    const latch = gate.engine.hold();
    const answer = start(setPassword(token));
    try {
      await bounded(latch.reached);
      await h.ownerQuery(ARCHIVE, [user.userId]);
    } finally {
      latch.release();
    }
    expectError(await answer, 'INVALID_LINK');
    expect((await userRow(h, user.userId)).password_hash).toBe(before);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });

  it('G2-193: a set-up confirm whose user is archived while it waits confirms nothing', async () => {
    const user = await unset();
    const setupToken = await seedLinkToken(h, user);
    const begun = await setup(setupToken, FIXTURE_PASSWORD);
    expect(begun.status).toBe(200);
    const secret = base32Decode(begun.body.data.secret as string);
    const lock = await holdThenCommit(h, LOCK_USER, [user.userId]);
    let answer: ReturnType<typeof start>;
    try {
      answer = start(gate.post('/two-factor/setup/confirm', { setupToken, password: FIXTURE_PASSWORD, code: gate.code(secret) }));
      await waitForLockWaiters(h, 1);
      await lock.commit([ARCHIVE, [user.userId]]);
    } finally {
      await lock.release();
    }
    expectError(await answer, 'INVALID_LINK');
    expect((await authenticatorRow(h, user.userId))!.confirmed).toBe(false);
    expect(await sessionsOf(h, user.userId)).toEqual([]);
  });
});
