/**
 * G2-25 to G2-27, G2-29, G2-30, G2-32, G2-33, G2-35 to G2-37, G2-226, G2-227: the throttle and the password queue.
 * Spec: docs/backend/phases/PHASE-2-identity.md 4.5, 5.3, 5.6, 9.3.
 */
import type { Express, Request, Response as ExpressResponse } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { BLOCKED_SIGN_IN, client, expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import { identityApp } from '../../support/phase2/identity-app.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { LOCK_USER, newUser } from '../../support/phase2/seed.ts';
import { addressHash, attemptRow, setAttemptRow } from '../../support/phase2/state.ts';
import { signInAs } from '../../support/users.ts';

describe('the throttle and the queue', () => {
  let h: Harness;
  let gate: Gate;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
    await gate.challenge(await newUser(h, 'ceo'));
  });
  afterAll(async () => {
    await h?.close();
  });

  const WRONG = 'not the fixture password';
  let addresses = 0;
  const nobody = () => `nobody.${(addresses += 1)}.throttle@gate.example.invalid`;
  const guesses = async (email: string, times: number) => {
    for (let i = 0; i < times; i += 1) expectError(await gate.login(email, WRONG), 'INVALID_CREDENTIALS');
  };
  const blocked = (res: Response) => {
    expectError(res, 'TOO_MANY_ATTEMPTS', BLOCKED_SIGN_IN);
    expect(res.headers['retry-after']).toBe('900');
  };

  it('G2-25: after five wrong attempts the right password is refused unseen, and so is an unknown address', async () => {
    const ceo = await newUser(h, 'ceo');
    for (const email of [ceo.email, nobody()]) {
      gate.engine.clear();
      await guesses(email, 5);
      const before = await attemptRow(h, email);
      blocked(await gate.login(email));
      expect(gate.engine.compared).toHaveLength(5);
      expect(await attemptRow(h, email)).toEqual(before);
    }
    await gate.challenge(await newUser(h, 'ceo')); // twin: another address
  });

  it('G2-26: a right fifth attempt succeeds and leaves four; one more wrong one is compared and blocks', async () => {
    const ceo = await newUser(h, 'ceo');
    await guesses(ceo.email, 4);
    await gate.challenge(ceo);
    expect(await attemptRow(h, ceo.email)).toMatchObject({ failure_count: 4, blocked_until: null });
    gate.engine.clear();
    await guesses(ceo.email, 1);
    expect(gate.engine.compared).toHaveLength(1);
    blocked(await gate.login(ceo.email));
  });

  it.each([
    ['a window 15 minutes old', { count: 4, windowStartedSecondsAgo: 900 }],
    ['an ended block', { count: 5, windowStartedSecondsAgo: 60, blockedForSeconds: -1 }],
  ])('G2-27: %s starts the count again', async (_name, row) => {
    const email = nobody();
    await setAttemptRow(h, email, 'sign_in', row);
    await guesses(email, 1);
    expect(await attemptRow(h, email)).toMatchObject({ failure_count: 1, blocked_until: null });
  });

  it('G2-27: 30 seconds short of 15 minutes is the same window', async () => {
    const email = nobody();
    await setAttemptRow(h, email, 'sign_in', { count: 3, windowStartedSecondsAgo: 870 });
    await guesses(email, 1);
    expect(await attemptRow(h, email)).toMatchObject({ failure_count: 4 });
  });

  it('G2-27: a block outlasts its window, and nothing is counted under it', async () => {
    const email = nobody();
    await setAttemptRow(h, email, 'sign_in', { count: 5, windowStartedSecondsAgo: 960, blockedForSeconds: 780 });
    const before = await attemptRow(h, email);
    expectError(await gate.login(email, WRONG), 'TOO_MANY_ATTEMPTS', BLOCKED_SIGN_IN);
    expect(await attemptRow(h, email)).toEqual(before);
  });

  it('G2-29: 20 wrong guesses at once give at most five comparisons', async () => {
    const email = nobody();
    gate.engine.clear();
    const answers = await Promise.all(Array.from({ length: 20 }, () => gate.login(email, WRONG)));
    expect(gate.engine.compared).toHaveLength(5);
    expect(answers.filter((r) => r.status === 401)).toHaveLength(5);
    expect(answers.filter((r) => ![401, 429, 503].includes(r.status))).toEqual([]);
    expect((await attemptRow(h, email))!.failure_count).toBe(5);
  });

  it.each([
    ['leaves the two guesses and no block', false, 2],
    ['takes nothing back from a window that has changed', true, 3],
  ])('G2-30: a success held on its user row, with two guesses meanwhile, %s', async (_name, moveWindow, left) => {
    const ceo = await newUser(h, 'ceo');
    const lock = await holdRowLock(h, LOCK_USER, [ceo.userId]);
    let answer: Promise<Response>;
    try {
      answer = start(gate.login(ceo.email));
      await waitForLockWaiters(h, 1);
      await guesses(ceo.email, 2);
      expect((await attemptRow(h, ceo.email))!.failure_count).toBe(3);
      if (moveWindow) {
        await h.ownerQuery("UPDATE identity.sign_in_attempts SET window_started_at = window_started_at - interval '1 minute' WHERE address_hash = $1", [addressHash(ceo.email)]);
      }
    } finally {
      await lock.release();
    }
    expect((await answer).body.data.next).toBe('code');
    expect(await attemptRow(h, ceo.email)).toMatchObject({ failure_count: left, blocked_until: null });
  });

  it('G2-30: a sign-in held on the hasher while clear-block runs leaves the count at zero', async () => {
    const ceo = await newUser(h, 'ceo');
    const engine = passwordEngine();
    const app = await gateApp(h, { engine });
    await app.challenge(await newUser(h, 'ceo'));
    engine.clear();
    const latch = engine.hold();
    let answer: Promise<Response>;
    try {
      answer = start(app.login(ceo.email));
      await pollUntil(async () => engine.compared.length === 1, { timeoutMs: 5000, intervalMs: 20 });
      expect((await attemptRow(h, ceo.email))!.failure_count).toBe(1); // counted before the comparison
      await ok(identityArgs('clear-block', { company: ceo.companyId, user: ceo.userId }));
      expect((await attemptRow(h, ceo.email))!.failure_count).toBe(0);
    } finally {
      latch.release();
    }
    expect((await answer).body.data.next).toBe('code');
    expect(await attemptRow(h, ceo.email)).toMatchObject({ failure_count: 0, blocked_until: null });
  });

  /** An app whose queue has one thread and 40 places, with every place taken; `refused` is the one that did not fit. */
  async function full() {
    const engine = passwordEngine({ threads: 1, hashMs: 200 });
    const app = await gateApp(h, { engine });
    await app.challenge(await newUser(h, 'ceo'));
    engine.clear();
    const latch = engine.hold();
    const emails = Array.from({ length: 42 }, nobody);
    const requests = emails.map((email) => start(app.login(email, WRONG)));
    // one runs, 40 wait, and the first answer is the one that was refused
    const refused = await bounded(Promise.race(requests.map(async (r, i) => ({ res: await r, i }))));
    return { app, engine, latch, emails, requests, refused };
  }

  it('G2-32: while the queue is full, health and a signed-in GET answer, and a sign-in is refused and not counted', async () => {
    const pm = await newUser(h, 'pm');
    const session = await signInAs(h, pm);
    // The line is written at most once a minute, and `full()` already causes a refusal: counted over the whole row.
    h.logs.clear();
    const { app, latch, requests } = await full();
    try {
      await expect(bounded(start(app.me(session.accessToken)), 1000, 'GET /me')).resolves.toMatchObject({ status: 200 });
      const health = await bounded(start((await import('supertest')).default(app.app).get('/health')), 1000, 'GET /health');
      expect(health.status).toBe(200);
      const res = await app.login(pm.email);
      expectError(res, 'SERVICE_BUSY');
      expect(res.headers['retry-after']).toBe('5');
      expect(await attemptRow(h, pm.email)).toBeUndefined();
      // G2-36
      expect(h.logs.atLevel('WARN').filter((l) => l.message === 'password_queue_full')).toHaveLength(1);
    } finally {
      latch.release();
    }
    await bounded(Promise.all(requests), 20_000);
    await app.challenge(pm);
  }, 60_000);

  /**
   * A `503 SERVICE_BUSY` of the password queue and one of a full connection pool (Phase 0 change-log row 34) look alike to
   * the client. Only the log line of the request tells them apart, by the name of its error. These rows are about the
   * queue: a pool's 503 among their answers is red.
   */
  const poolsOwn = (answers: ReadonlyArray<{ status: number; headers: Record<string, string> }>) => {
    const busy = new Set(h.logs.atLevel('ERROR').filter((l) => JSON.stringify(l).includes('PoolBusyError')).map((l) => (l as { requestId?: string }).requestId));
    return answers.filter((r) => r.status === 503 && busy.has(r.headers['x-request-id'])).length;
  };

  it('G2-33: one more than the queue holds is refused at once', async () => {
    const began = Date.now();
    const { latch, requests, refused } = await full();
    const statuses: number[] = [];
    for (const request of requests) void request.then((res) => statuses.push(res.status), () => undefined);
    try {
      expectError(refused.res, 'SERVICE_BUSY');
      // at once: before any waiter can have reached the queue's 10 s
      expect(Date.now() - began).toBeLessThan(9000);
      // one place too many and no more: nothing else is answered while the turn is held
      const then = Date.now();
      await pollUntil(async () => Date.now() - then >= 500, { timeoutMs: 5000, intervalMs: 50 });
      expect(statuses).toEqual([503]);
    } finally {
      latch.release();
    }
    // The waiters take their turns one at a time, database work and all: on a slow machine the last of them reaches
    // the 10 s wait and is refused too (the row below), so no count of 503 is asked for here.
    const answers = await bounded(Promise.all(requests), 20_000);
    expect(answers.filter((r) => r.status !== 401 && r.status !== 503)).toEqual([]);
    expect(poolsOwn([refused.res, ...answers])).toBe(0);
  }, 60_000);

  it('G2-33: one that waits over 10 seconds is refused and not counted', async () => {
    const { latch, engine, emails, requests } = await full();
    const began = Date.now();
    // held past the queue's limit, and well inside the 30 s ceiling of a turn
    await pollUntil(async () => Date.now() - began > 12_000, { timeoutMs: 15_000, intervalMs: 100 });
    latch.release();
    const answers = await bounded(Promise.all(requests), 20_000);
    const ran = answers.filter((r) => r.status === 401);
    expect(ran).toHaveLength(1);
    expect(engine.compared).toHaveLength(1);
    for (const [i, res] of answers.entries()) {
      if (res.status !== 401) expect([res.status, await attemptRow(h, emails[i]!)]).toEqual([503, undefined]);
    }
    expect(poolsOwn(answers)).toBe(0);
  }, 60_000);

  it('G2-35: 30 reset requests are accepted, the 31st is refused without a counter, and one more after 2 seconds', async () => {
    const app = await gateApp(h);
    const ask = (email: string) => app.post('/password-reset', { email });
    const answers = await Promise.all(Array.from({ length: 30 }, () => ask(nobody())));
    expect(answers.map((r) => r.status)).toEqual(Array(30).fill(202));
    const over = nobody();
    const res = await ask(over);
    expectError(res, 'SERVICE_BUSY');
    expect(res.headers['retry-after']).toBe('5');
    expect(await attemptRow(h, over, 'reset')).toBeUndefined();
    app.clock.advance(2000);
    expect((await ask(over)).status).toBe(202);
    // G2-36: the line for the empty bucket
    expect(h.logs.atLevel('WARN').filter((l) => l.message === 'reset_rate_exhausted').length).toBeGreaterThanOrEqual(1);
  });

  const warnings = (message: string) => h.logs.atLevel('WARN').filter((l) => l.message === message);
  const nameless = (email: string) => expect(h.logs.leaks([email, addressHash(email).toString('hex'), addressHash(email).toString('base64')])).toEqual([]);

  it('G2-36: sign_in_blocked is written once per block, without the address or its hash', async () => {
    const email = nobody();
    h.logs.clear();
    await guesses(email, 5);
    await gate.login(email, WRONG);
    expect(warnings('sign_in_blocked')).toHaveLength(1);
    nameless(email);
  });

  it('G2-36: link_limit_reached is written once a minute, without the address or its hash', async () => {
    const app = await gateApp(h);
    const email = nobody();
    await setAttemptRow(h, email, 'reset', { count: 5, windowStartedSecondsAgo: 60 });
    h.logs.clear();
    for (let i = 0; i < 2; i += 1) expect((await app.post('/password-reset', { email })).status).toBe(202);
    expect(warnings('link_limit_reached')).toHaveLength(1);
    nameless(email);
  });

  it('G2-37: capitals and surrounding spaces raise the one counter of the plain address', async () => {
    const email = nobody();
    await guesses(email, 1);
    expectError(await gate.login(`  ${email.toUpperCase()} `, WRONG), 'INVALID_CREDENTIALS');
    expect((await attemptRow(h, email))!.failure_count).toBe(2);
    const other = nobody();
    await guesses(other, 1);
    expect((await attemptRow(h, other))!.failure_count).toBe(1);
  });

  it('G2-226: a lock timeout on the count releases the turn each time', async () => {
    const engine = passwordEngine({ threads: 1 });
    const app = await gateApp(h, { engine });
    for (let i = 0; i < 2; i += 1) {
      const email = nobody();
      await setAttemptRow(h, email, 'sign_in', { count: 1, windowStartedSecondsAgo: 1 });
      const lock = await holdRowLock(h, 'SELECT 1 FROM identity.sign_in_attempts WHERE address_hash = $1 FOR UPDATE', [addressHash(email)]);
      try {
        expectError(await app.login(email, WRONG), 'SERVICE_BUSY');
      } finally {
        await lock.release();
      }
    }
    await app.challenge(await newUser(h, 'ceo'));
  }, 45_000);

  it('G2-226: a database fault at the read releases the turn each time', async () => {
    const engine = passwordEngine({ threads: 1 });
    const app = await gateApp(h, { engine });
    await h.ownerQuery('REVOKE SELECT ON identity.credentials FROM ledger_app');
    try {
      for (let i = 0; i < 2; i += 1) expect((await app.login((await newUser(h, 'ceo')).email)).status).toBe(500);
    } finally {
      await h.ownerQuery('GRANT SELECT ON identity.credentials TO ledger_app');
    }
    await app.challenge(await newUser(h, 'ceo'));
  });

  /** An app that counts the requests it has received, and those whose connection has closed. */
  async function counted(engine = passwordEngine({ threads: 1 })) {
    const built = await identityApp(h, { engine });
    const seen = { arrived: 0, closed: 0 };
    const wrapper = (req: Request, res: ExpressResponse) => {
      seen.arrived += 1;
      res.on('close', () => (seen.closed += 1));
      built.app(req, res);
    };
    return { app: client({ ...built, app: wrapper as unknown as Express }), engine, seen };
  }

  const abandoned = async (app: Gate, email: string) => {
    const test = app.login(email, WRONG);
    const answer = start(test);
    return { abort: () => test.abort(), done: answer.catch(() => undefined) };
  };

  it('G2-226: a client that goes after the turn is taken releases it each time', async () => {
    const { app, engine, seen } = await counted();
    await app.challenge(await newUser(h, 'ceo')); // the decoy hash is made before anything is held
    engine.clear();
    for (let i = 0; i < 2; i += 1) {
      const latch = engine.hold();
      const gone = await abandoned(app, nobody());
      await bounded(latch.reached);
      const closed = seen.closed;
      gone.abort();
      await pollUntil(async () => seen.closed > closed);
      latch.release();
      await gone.done;
    }
    await app.challenge(await newUser(h, 'ceo'));
  });

  it('G2-227: a waiting sign-in whose client goes is not counted, does no password work, logs no error and frees its place', async () => {
    const { app, engine, seen } = await counted(passwordEngine({ threads: 1, hashMs: 200 }));
    await app.challenge(await newUser(h, 'ceo'));
    engine.clear();
    const latch = engine.hold();
    // One runs, 40 wait, and one more is refused: that refusal shows that all the others have joined, with no wait.
    const base = seen.closed; // connections are counted from here, so that a late close cannot be taken for another's
    const sent = Array.from({ length: 42 }, () => {
      const email = nobody();
      const test = app.login(email, WRONG);
      const entry = { email, abort: () => test.abort(), status: 0, done: Promise.resolve() };
      entry.done = start(test).then((res) => void (entry.status = res.status), () => undefined);
      return entry;
    });
    let gone: (typeof sent)[number];
    let newcomers: Array<Promise<number>>;
    try {
      await bounded(Promise.race(sent.map((s) => s.done)));
      await bounded(latch.reached); // the one that runs has been counted
      expect(sent.map((s) => s.status).filter((status) => status !== 0)).toEqual([503]);
      // the waiting ones: not refused, and not the one that is running, which alone has been counted
      const waiting: typeof sent = [];
      for (const s of sent) if (s.status === 0 && (await attemptRow(h, s.email)) === undefined) waiting.push(s);
      expect(waiting).toHaveLength(40);
      gone = waiting[0]!;
      h.logs.clear();
      gone.abort();
      await pollUntil(async () => seen.closed >= base + 2); // the refused one and this one
      // Its place is free: of two newcomers one is taken and one is refused, the queue being full again.
      newcomers = [0, 1].map(() => start(app.login(nobody(), WRONG)).then((res) => res.status));
      await expect(bounded(Promise.race(newcomers), 5000, 'the refused newcomer')).resolves.toBe(503);
      // The other waiting ones go too, so that nothing is left to run out of the queue's 10 s wait.
      for (const s of waiting.slice(1)) s.abort();
      await pollUntil(async () => seen.closed >= base + 42); // those two, the refused newcomer and the other 39
    } finally {
      latch.release();
    }
    const others = await bounded(Promise.all(newcomers), 20_000);
    await bounded(Promise.all(sent.map((s) => s.done)), 20_000);
    expect(others.sort()).toEqual([401, 503]);
    expect(engine.compared).toHaveLength(2); // the one that ran and the admitted newcomer
    expect(await attemptRow(h, gone.email)).toBeUndefined();
    // the one line is the refused newcomer's own 503; those that went logged nothing
    expect(h.logs.atLevel('ERROR')).toMatchObject([{ err: { code: 'SERVICE_BUSY' } }]);
  }, 60_000);

});
