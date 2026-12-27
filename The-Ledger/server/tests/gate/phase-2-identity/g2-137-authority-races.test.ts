/**
 * G2-137, G2-139, G2-140: CEOs acting on each other while their own requests wait. Spec: 4.3, 4.9, 5.4, 9.11.
 * An order is forced with an owner-held row lock, as in g2-130.
 */
import { randomUUID } from 'node:crypto';
import request, { type Response, type Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { holdRowLock, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { expectError, gateApp, start, type Gate } from '../../support/phase2/http.ts';
import { LOCK_USER } from '../../support/phase2/seed.ts';
import { aCeo, again, userRow, type Ceo } from '../../support/phase2/users-api.ts';

describe('authority races', () => {
  let h: Harness;
  let gate: Gate;

  beforeAll(async () => {
    h = await createHarness();
    await h.fixtures();
    gate = await gateApp(h);
  });
  afterAll(async () => {
    await h?.close();
  });

  type Act = () => Test;

  /** Both queued on the row, the first first. */
  const queued = async (lockSql: string, id: string, first: Act, second: Act): Promise<[Response, Response]> => {
    const lock = await holdRowLock(h, lockSql, [id]);
    const sent: Array<Promise<Response>> = [];
    try {
      sent.push(start(first()));
      await waitForLockWaiters(h, 1);
      sent.push(start(second()));
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    return (await Promise.all(sent)) as [Response, Response];
  };

  const LOCK_GUARD = 'SELECT 1 FROM identity.company_guards WHERE company_id = $1 FOR NO KEY UPDATE';

  const pair = async (): Promise<[Ceo, Ceo]> => {
    const one = await aCeo(h);
    return [one, await aCeo(h, one.companyId)];
  };
  const activeCeos = async (companyId: string): Promise<number> =>
    (await h.ownerQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM identity.users u JOIN identity.user_roles r USING (user_id)
        WHERE u.company_id = $1 AND u.status = 'active' AND r.role = 'ceo'`,
      [companyId],
    )).rows[0]!.n;

  const demote = (actor: Ceo, target: Ceo): Act => () =>
    gate.post(`/users/${target.user.userId}/role`, { role: 'pm', ...again(gate) }, { token: actor.token });
  const archive = (actor: Ceo, target: Ceo): Act => () =>
    gate.post(`/users/${target.user.userId}/deactivate`, again(gate), { token: actor.token });

  describe.each([['archive', archive], ['demote', demote]] as const)('G2-137: two CEOs %s each other', (_name, act) => {
    it.each(['the first first', 'the second first'])('held after authentication, %s: one 200, one 403, one active CEO', async (order) => {
      const [one, two] = await pair();
      const both: [Act, Act] = [act(one, two), act(two, one)];
      if (order === 'the second first') both.reverse();
      const [first, second] = await queued(LOCK_GUARD, one.companyId, ...both);
      expect(first.status).toBe(200);
      expectError(second, 'FORBIDDEN');
      expect(await activeCeos(one.companyId)).toBe(1);
      gate.clock.advanceSteps();
    });

    it('in 20 seeded interleavings: one succeeds, and no deadlock', async () => {
      await seededRuns('G2-137', 20, async (prng) => {
        const [one, two] = await pair();
        const both = [act(one, two), act(two, one)];
        if (prng.next() < 0.5) both.reverse();
        const answers = await Promise.all(both.map((send) => start(send())));
        const statuses = answers.map((r) => r.status).sort();
        expect(statuses[0]).toBe(200);
        // without a hold, the later one may also be refused at authentication
        expect([401, 403]).toContain(statuses[1]);
        expect(await activeCeos(one.companyId)).toBe(1);
        gate.clock.advanceSteps();
      });
    }, 120_000);
  });

  const phone = '0117 000 0000';
  const WORK: Array<[string, string, (actor: Ceo) => Act, number, (actor: Ceo) => Promise<boolean>]> = [
    [
      'G2-139', 'a configuration change',
      (a) => () => request(gate.app).patch('/api/v1/tenant/configuration').set('Authorization', `Bearer ${a.token}`).send({ contactPhone: phone }),
      200,
      async (a) => (await h.ownerQuery('SELECT 1 FROM tenant.configurations WHERE company_id = $1 AND contact_phone = $2', [a.companyId, phone])).rowCount === 1,
    ],
    [
      'G2-140', 'a creation of a user',
      (a) => () => gate.post('/users', { displayName: 'Gate Race', email: `race.${randomUUID()}@gate.example.invalid`, role: 'worker' }, { token: a.token }),
      201,
      async (a) => (await h.ownerQuery(`SELECT 1 FROM identity.users WHERE company_id = $1 AND display_name = 'Gate Race'`, [a.companyId])).rowCount === 1,
    ],
  ];

  it.each(WORK)('%s: %s locks first: it succeeds, then the demotion', async (_id, _what, work, ok, done) => {
    const [actor, second] = await pair();
    const [worked, demoted] = await queued(LOCK_USER, actor.user.userId, work(actor), demote(second, actor));
    expect([worked.status, demoted.status]).toEqual([ok, 200]);
    expect([(await userRow(h, actor.user.userId)).role, await done(actor)]).toEqual(['pm', true]);
    gate.clock.advanceSteps();
  });

  it.each(WORK)('%s: the demotion commits first: %s is 403 and nothing is done', async (_id, _what, work, _ok, done) => {
    const [actor, second] = await pair();
    const [demoted, worked] = await queued(LOCK_USER, actor.user.userId, demote(second, actor), work(actor));
    expect(demoted.status).toBe(200);
    expectError(worked, 'FORBIDDEN');
    expect([(await userRow(h, actor.user.userId)).role, await done(actor)]).toEqual(['pm', false]);
    gate.clock.advanceSteps();
  });

  it('G2-139: the archive of the same CEO commits first: a configuration change is 403 and nothing is done', async () => {
    const [, , work, , done] = WORK[0]!;
    const [actor, second] = await pair();
    const [archived, worked] = await queued(LOCK_USER, actor.user.userId, archive(second, actor), work(actor));
    expect(archived.status).toBe(200);
    expectError(worked, 'FORBIDDEN');
    expect([(await userRow(h, actor.user.userId)).status, await done(actor)]).toEqual(['deactivated', false]);
    gate.clock.advanceSteps();
  });

  it.each(WORK)('%s: %s against the demotion in 20 seeded interleavings: no deadlock', async (id, _what, work, ok, done) => {
    await seededRuns(id, 20, async (prng) => {
      const [actor, second] = await pair();
      const sends = [work(actor), demote(second, actor)];
      const swapped = prng.next() < 0.5;
      if (swapped) sends.reverse();
      const answers = await Promise.all(sends.map((send) => start(send())));
      const [worked, demoted] = swapped ? [answers[1]!, answers[0]!] : [answers[0]!, answers[1]!];
      expect(demoted.status).toBe(200);
      // refused inside the unit, or at authentication when the demotion had already committed
      expect([ok, 401, 403]).toContain(worked.status);
      expect(await done(actor)).toBe(worked.status === ok);
      gate.clock.advanceSteps();
    });
  }, 120_000);
});
