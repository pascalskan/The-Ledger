/**
 * The growing rows of the earlier parts over the ten routes of part 3.3: G3-10 to 13, 15 to 19, 22, 26, 97 and 100.
 * Spec: docs/backend/phases/PHASE-3-operational.md 4.3, 4.10, 6, 6.3, 6.5, 9.3, 9.4, 9.9.
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';
import { recordStatements } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, LOCK_USER } from '../../support/phase2/seed.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addUser, data } from '../../support/phase3/api-2.ts';
import { MARKERS, seedOperational } from '../../support/phase3/part-1.ts';
import { seedJobRate } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, decide, endBody, finished, gate33, hand, handBody, job, keys33, mark, profile, refused33, ROUTES_33, seedHeld, seedShift,
  startBody, who, worker,
} from '../../support/phase3/shifts.ts';
import { seedUser } from '../../support/users.ts';

let statements: ReturnType<typeof recordStatements>;
const rows = bench33(async (h) => {
  statements = recordStatements(h.pools.app);
  return gate33(h, { db: statements.pool });
});

async function scene() {
  const at = await rows.fresh();
  const { h, w } = at;
  const active = { companyId: w.companyId, jobId: w.jobs.active, workerId: w.worker1.userId, assignmentId: w.assignments.active };
  const open = await seedShift(h, { ...active, endedAt: null, deviceId: 'gate-open-device', notes: 'Gate open notes' });
  const ended = await seedShift(h, { ...active, deviceId: 'gate-ended-device' });
  const held = await seedHeld(h, finished(w));
  await seedJobRate(h, w.companyId, w.jobs.active, w.worker1.userId, w.ceo.userId, MARKERS.secondRate);
  return { ...at, active, open, ended, held };
}
type Scene = Awaited<ReturnType<typeof scene>>;

/** A call of each route of part 3.3 that succeeds, and for a write changes something. */
async function calls(s: Scene): Promise<Record<string, { path: string; body?: unknown }>> {
  const { h, w, open, held } = s;
  const end = await endBody(h);
  const jobId = w.jobs.active;
  return {
    'get /jobs/:jobId/shifts': { path: `/jobs/${jobId}/shifts` },
    'post /jobs/:jobId/shifts': { path: `/jobs/${jobId}/shifts`, body: await handBody(h, w.worker1.userId) },
    'post /jobs/:jobId/shifts/:shiftId/close': {
      path: `/jobs/${jobId}/shifts/${open}/close`, body: { endedAt: end.endedAt, breakMinutes: 0, reason: 'gate' },
    },
    'get /held-hours': { path: '/held-hours' },
    'get /held-hours/:shiftId': { path: `/held-hours/${held}` },
    'post /held-hours/:shiftId/accept': { path: `/held-hours/${held}/accept`, body: { reason: 'gate' } },
    'post /held-hours/:shiftId/decline': { path: `/held-hours/${held}/decline`, body: { reason: 'gate' } },
    'get /workers/me/shifts': { path: '/workers/me/shifts' },
    'post /workers/me/shifts': { path: '/workers/me/shifts', body: await completedBody(h, jobId) },
    'post /workers/me/shifts/:shiftId/end': { path: `/workers/me/shifts/${open}/end`, body: end },
  };
}
const nameOf = (r: (typeof ROUTES_33)[number]) => `${r.method} ${r.path}`;
const management = ROUTES_33.filter((r) => !r.roles.includes('worker'));
const writes = ROUTES_33.filter((r) => r.method === 'post');
/** 201 where the route makes a shift, 200 everywhere else. */
const okStatus = (r: (typeof ROUTES_33)[number]) =>
  r.method === 'post' && (r.path === '/workers/me/shifts' || r.path === '/jobs/:jobId/shifts') ? 201 : 200;
const MONEY = /7391\.17|6283\.29|"rate|"classification|"paymentTerms|"value"/;
const sends = (s: Scene, r: (typeof ROUTES_33)[number], c: { path: string; body?: unknown }, token: string) =>
  call(s.g, r.method as 'get' | 'post', c.path, token, c.body);

describe('G3-10, 11, 13 a worker and the money', () => {
  it('G3-10: every route of part 3.3, with good and bad input, shows a worker no rate, classification or amount', async () => {
    const s = await scene();
    const { w } = s;
    const c = await calls(s);
    const answers: string[] = [];
    for (const r of ROUTES_33) {
      const one = c[nameOf(r)]!;
      for (const [i, [path, body]] of [
        [one.path, one.body], [`${one.path}?include=rate`, one.body], [one.path.replace(/[0-9a-f-]{36}/, randomUUID()), one.body],
        [one.path, { ...(one.body as object), rate: '1.00' }],
      ].entries() as Iterable<[number, readonly [string, unknown]]>) {
        const res = await sends(s, r, { path, body: r.method === 'get' ? undefined : body }, w.tokens.worker1);
        // The good call does what it is for, so that its answer is one worth looking at.
        if (i === 0) expect([nameOf(r), res.status]).toEqual([nameOf(r), r.roles.includes('worker') ? okStatus(r) : 403]);
        answers.push(`${res.status} ${JSON.stringify(res.body)} ${JSON.stringify(res.headers)}`);
      }
    }
    expect(answers.filter((a) => MONEY.test(a))).toEqual([]);
  });

  it('G3-11: a shift end that fails, one that succeeds, a hand entry, a close and a decline leave no rate in logs, events or audit', async () => {
    const s = await scene();
    const { h, g, w, open, held } = s;
    const trail = await mark(h, w.companyId);
    h.logs.clear();
    g.ender.failure = new Error(`gate: port failed`);
    try {
      expect((await worker.end(g, w.tokens.worker1, open, await endBody(h))).status).toBe(500);
    } finally {
      g.ender.failure = undefined;
    }
    data(await worker.end(g, w.tokens.worker1, open, await endBody(h)));
    data(await hand(g, w.tokens.pm1, w.jobs.active, await handBody(h, w.worker1.userId)), 201);
    data(await decide(g, w.tokens.ceo, held, 'decline'));
    // A start, a completed record that is held, and its acceptance.
    data(await worker.start(g, w.tokens.worker1, await startBody(h, w.jobs.active)), 201);
    const late = await completedBody(h, w.jobs.closed);
    data(await worker.start(g, w.tokens.worker1, late), 201);
    data(await decide(g, w.tokens.ceo, late.shiftId, 'accept'));
    const written = [...(await trail.audit()), ...(await trail.events())];
    expect(written.length).toBeGreaterThan(3);
    expect(h.logs.lines().filter((l) => MONEY.test(JSON.stringify(l)))).toEqual([]);
    expect(written.filter((row) => /7391\.17|6283\.29|gate-open-device|gate-ended-device|Gate open notes/.test(JSON.stringify(row)))).toEqual([]);
  });

  it('G3-12: every management route of part 3.3 is 403 for a worker, their own job included, and no statement names the operational schema', async () => {
    const s = await scene();
    const { g, w, h } = s;
    const c = await calls(s);
    await unchanged(h, [w.companyId], async () => {
      for (const r of management) {
        statements.clear();
        refused33(await sends(s, r, c[nameOf(r)]!, w.tokens.worker1), 'FORBIDDEN', r.path);
        expect([r.path, statements.statements.filter((x) => /operational\s*\.|"operational"/i.test(x))]).toEqual([r.path, []]);
      }
    });
    statements.clear();
    data(await worker.list(g, w.tokens.worker1));
    expect(statements.statements.some((x) => /operational/i.test(x))).toBe(true);
  });

  it('G3-12: a PM and the CEO are 403 on the worker routes, their own profile included', async () => {
    const s = await scene();
    const { w, h } = s;
    await profile(h, w.companyId, w.pm1.userId, w.ceo.userId);
    await profile(h, w.companyId, w.ceo.userId, w.ceo.userId);
    const c = await calls(s);
    await unchanged(h, [w.companyId], async () => {
      for (const r of ROUTES_33.filter((x) => x.roles.includes('worker'))) {
        for (const token of [w.tokens.pm1, w.tokens.pm2, w.tokens.ceo]) refused33(await sends(s, r, c[nameOf(r)]!, token), 'FORBIDDEN', r.path);
      }
      for (const r of ROUTES_33.filter((x) => !x.roles.includes('pm') && x.roles.includes('ceo'))) {
        refused33(await sends(s, r, c[nameOf(r)]!, w.tokens.pm1), 'FORBIDDEN', r.path);
      }
    });
  });

  it('G3-13: every WorkerShift response has exactly the keys of 6.3', async () => {
    const s = await scene();
    const { h, g, w, open } = s;
    const body = await startBody(h, w.jobs.active);
    keys33(data(await worker.end(g, w.tokens.worker1, open, await endBody(h))), 'workerShift');
    keys33(data(await worker.start(g, w.tokens.worker1, body), 201), 'workerShift');
    keys33(data(await worker.start(g, w.tokens.worker1, body), 200), 'workerShift');
    keys33(data(await worker.start(g, w.tokens.worker1, await completedBody(h, w.jobs.closed)), 201), 'workerShift');
    const list = data(await worker.list(g, w.tokens.worker1));
    expect(list.length).toBeGreaterThan(3);
    for (const one of list) keys33(one, 'workerShift');
  });
});

describe('G3-15, 16, 17 what a PM sees and may do on another manager\'s job', () => {
  it('G3-15, 16: PM2 reads PM1\'s shifts and held records with no rate, and every write is 403 and writes nothing', async () => {
    const s = await scene();
    const { g, w, h } = s;
    const c = await calls(s);
    for (const r of ROUTES_33.filter((x) => x.method === 'get' && x.roles.includes('pm'))) {
      const res = await sends(s, r, c[nameOf(r)]!, w.tokens.pm2);
      data(res, 200, r.path);
      expect([r.path, MONEY.test(JSON.stringify(res.body))]).toEqual([r.path, false]);
    }
    const shifts = data(await call(g, 'get', `/jobs/${w.jobs.active}/shifts`, w.tokens.pm2));
    expect(shifts.map((x: any) => x.shiftId).sort()).toEqual([s.open, s.ended].sort());
    for (const one of shifts) keys33(one, 'shift');
    await unchanged(h, [w.companyId], async () => {
      for (const r of writes.filter((x) => x.roles.includes('pm'))) refused33(await sends(s, r, c[nameOf(r)]!, w.tokens.pm2), 'FORBIDDEN', r.path);
    });
  });

  it('G3-18: a shift of another manager\'s job under the sender\'s own job id is 404', async () => {
    const s = await scene();
    const { g, w, h } = s;
    const mine = await job(h, w, { status: 'active', workers: [w.worker1.userId], assignedPmId: w.pm2.userId });
    await unchanged(h, [w.companyId], async () =>
      refused33(await close(g, w.tokens.pm2, mine.jobId, s.open, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }), 'NOT_FOUND'),
    );
  });

  it('G3-97: PM2 typing hours on, or closing a shift of, PM1\'s job changes nothing; a reused id of theirs is SHIFT_KEY_REUSED', async () => {
    const s = await scene();
    const { g, w, h } = s;
    const own = await job(h, w, { status: 'active', workers: [w.worker1.userId], assignedPmId: w.pm2.userId });
    const theirs = await handBody(h, w.worker1.userId);
    data(await hand(g, w.tokens.pm1, w.jobs.active, theirs), 201);
    await unchanged(h, [w.companyId], async () => {
      refused33(await hand(g, w.tokens.pm2, w.jobs.active, theirs), 'FORBIDDEN');
      refused33(await hand(g, w.tokens.pm2, own.jobId, theirs), 'SHIFT_KEY_REUSED');
      refused33(await close(g, w.tokens.pm2, w.jobs.active, s.open, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }), 'FORBIDDEN');
    });
  });
});

describe('G3-19 and 26 company B with company A\'s ids', () => {
  it('G3-19: B\'s CEO, PM and worker get 404 on every route that names a row of A', async () => {
    const a = await scene();
    const companyId = (await seedOperational(a.h)).companyId;
    const ceo = await addUser(a.h, a.g, companyId, 'ceo');
    const pm = await addUser(a.h, a.g, companyId, 'pm');
    const b = await rows.fresh();
    const c = await calls(a);
    await unchanged(a.h, [a.w.companyId, companyId, b.w.companyId], async () => {
      for (const r of management.filter((x) => x.path.includes(':'))) {
        const token = r.roles.includes('pm') ? pm.token : ceo.token;
        refused33(await sends(a, r, c[nameOf(r)]!, token), 'NOT_FOUND', r.path);
        // And the CEO of the other company, who passes every role check there.
        refused33(await sends({ ...a, g: b.g }, r, c[nameOf(r)]!, b.w.tokens.ceo), 'NOT_FOUND', `B CEO ${r.path}`);
      }
      refused33(await worker.end(b.g, b.w.tokens.worker1, a.open, await endBody(a.h)), 'NOT_FOUND', 'end');
      refused33(await worker.start(b.g, b.w.tokens.worker1, await completedBody(a.h, a.w.jobs.active)), 'NOT_FOUND', 'start on A\'s job');
      // A held list filtered by A's job is B's own empty list, never A's.
      expect(data(await call(b.g, 'get', `/held-hours?jobId=${a.w.jobs.closed}`, b.w.tokens.ceo))).toEqual([]);
      expect(data(await call(b.g, 'get', '/held-hours', b.w.tokens.ceo))).toEqual([]);
    });
  });

  it('G3-19: A\'s worker id and A\'s shift id under B\'s own job are 404', async () => {
    const a = await scene();
    const b = await rows.fresh();
    const jobId = b.w.jobs.active;
    await unchanged(a.h, [a.w.companyId, b.w.companyId], async () => {
      for (const token of [b.w.tokens.ceo, b.w.tokens.pm1]) {
        refused33(await hand(b.g, token, jobId, await handBody(b.h, a.w.worker1.userId)), 'NOT_FOUND', 'worker');
        refused33(await close(b.g, token, jobId, a.open, { endedAt: (await endBody(b.h)).endedAt, breakMinutes: 0, reason: 'gate' }), 'NOT_FOUND', 'shift');
      }
    });
  });

  it('G3-19: A\'s shift id in B\'s `confirmedOverlaps` is as a made-up one', async () => {
    const a = await scene();
    const b = await scene();
    data(await decide(b.g, b.w.tokens.ceo, b.held, 'accept', { reason: 'gate', confirmedOverlaps: [a.ended] }));
    expect([...b.g.ender.calls.at(-1)!.input.lateAcceptance.confirmedOverlaps]).toEqual([a.ended]);
  });

  it('G3-19: a shift id of A used by B is B\'s own', async () => {
    const a = await scene();
    const b = await rows.fresh();
    const body = await completedBody(b.h, b.w.jobs.active, { shiftId: a.ended });
    data(await worker.start(b.g, b.w.tokens.worker1, body), 201);
    const list = data(await worker.list(a.g, a.w.tokens.worker1));
    expect(list.filter((x: any) => x.shiftId === a.ended).map((x: any) => x.jobId)).toEqual([a.w.jobs.active]);
  });
});

describe('G3-22 the actor changes while a write of part 3.3 is under way', () => {
  async function held(r: (typeof ROUTES_33)[number]) {
    const s = await scene();
    const { h, g, w } = s;
    const c = await calls(s);
    let userId: string;
    let token: string;
    let lock = LOCK_USER;
    let newRole: string;
    if (r.roles.includes('worker')) {
      [userId, token, newRole] = [w.worker1.userId, w.tokens.worker1, 'pm'];
    } else if (r.roles.includes('pm')) {
      [userId, token, newRole] = [w.pm1.userId, w.tokens.pm1, 'worker'];
    } else {
      const second = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
      [userId, token, newRole, lock] = [second.userId, (await g.signIn(second)).accessToken, 'pm', LOCK_GUARD_AND_USER];
    }
    const hold = await holdThenCommit(h, lock, [userId]);
    return { s, userId, newRole, hold, request: () => send(sends(s, r, c[nameOf(r)]!, token)) };
  }

  it.each(writes.map((r) => [nameOf(r), r] as const))('G3-22: control, %s held and released succeeds', async (_name, r) => {
    const { s, hold, request } = await held(r);
    let answer: Promise<Response>;
    try {
      answer = request();
      await waitForLockWaiters(s.h, 1);
    } finally {
      await hold.release();
    }
    expect((await answer).status).toBe(okStatus(r));
  });

  describe.each(['demoted', 'deactivated'])('the actor is %s', (change) => {
    it.each(writes.map((r) => [nameOf(r), r] as const))('G3-22: %s is 403 and writes nothing', async (_name, r) => {
      const { s, userId, newRole, hold, request } = await held(r);
      await unchanged(s.h, [s.w.companyId], async () => {
        let answer: Promise<Response>;
        try {
          answer = request();
          await waitForLockWaiters(s.h, 1);
          await hold.commit(
            change === 'demoted'
              ? ['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [userId, newRole]]
              : ['UPDATE identity.users SET status = \'deactivated\', deactivated_at = now() WHERE user_id = $1', [userId]],
          );
        } catch (error) {
          await hold.release();
          throw error;
        }
        const res = await answer;
        expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
      });
    });
  });
});

describe('G3-100 nobody records or closes their own hours as a manager', () => {
  it.each(['ceo', 'pm'] as const)('G3-100: a %s closing their own shift, or typing hours for themselves, is OWN_PAY, repeats included', async (role) => {
    const { h, g, w } = await rows.fresh();
    const userId = role === 'ceo' ? w.ceo.userId : w.pm1.userId;
    const token = role === 'ceo' ? w.tokens.ceo : w.tokens.pm1;
    await profile(h, w.companyId, userId, w.ceo.userId);
    const made = await job(h, w, { status: 'active', workers: [userId], assignedPmId: w.pm1.userId });
    const shiftId = await seedShift(h, { ...who(w, made), workerId: userId, endedAt: null });
    const own = await handBody(h, userId);
    await unchanged(h, [w.companyId], async () => {
      refused33(await close(g, token, made.jobId, shiftId, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }), 'OWN_PAY');
      refused33(await hand(g, token, made.jobId, own), 'OWN_PAY');
    });
    // The same id as a row that exists already: still their own pay.
    await seedShift(h, { ...who(w, made), workerId: userId, shiftId: own.shiftId, startedAt: own.startedAt, endedAt: own.endedAt, recordedBy: userId });
    await unchanged(h, [w.companyId], async () => refused33(await hand(g, token, made.jobId, own), 'OWN_PAY'));
  });
});
