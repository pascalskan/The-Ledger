/**
 * Archived people and changed roles, with shifts (D-23): G3-127 to 131, 134, 138 and 139. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.6, 4.11, 4.12, 9.1, 9.12, 11.3.
 */
import { describe, expect, it } from 'vitest';
import type { Harness } from '../../support/harness.ts';
import { FIXTURE_PASSWORD, type SeededUser } from '../../support/users.ts';
import { base32Decode } from '../../support/phase2/totp.ts';
import { again } from '../../support/phase2/users-api.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addUser, addWorker, closer, data } from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';
import { operationalState, seedSite } from '../../support/phase3/part-1.ts';
import { day } from '../../support/phase3/part-2.ts';
import {
  bench33, close, completedBody, endBody, gate33, hand, handBody, job, msIso, refused33, seedShift, startBody, stored, worker, type Gate33,
} from '../../support/phase3/shifts.ts';

const rows = bench33(async (h) => {
  const review = await closer();
  return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

/** A company of its own, with no other company's events waiting: the outbox of earlier rows would not be worked off in time. */
async function freshCompany() {
  const at = await rows.fresh();
  await at.h.ownerQuery(
    `UPDATE intelligence.event_outbox SET status = 'delivered', delivered_at = now() WHERE status = 'pending' AND company_id <> $1`,
    [at.w.companyId],
  );
  return at;
}

async function crewed(at: Awaited<ReturnType<typeof freshCompany>>, rate = '8877.77') {
  const person = await addWorker(at.h, at.w, rate);
  const made = await job(at.h, at.w, { from: day(0), status: 'active', workers: [person.userId] });
  const token = (await at.g.signIn(person)).accessToken;
  at.g.clock.advanceSteps();
  return { person, token, jobId: made.jobId, assignmentId: made.assignments[0]! };
}

const userStatus = async (at: Awaited<ReturnType<typeof freshCompany>>, userId: string) =>
  (await at.h.ownerQuery<{ status: string }>('SELECT status FROM identity.users WHERE user_id = $1', [userId])).rows[0]!.status;

/** UC2-12 by the CEO. */
async function changeRole(g: Gate33, ceoToken: string, userId: string, role: 'pm' | 'worker'): Promise<void> {
  const res = await call(g, 'post', `/auth/users/${userId}/role`, ceoToken, { role, ...again(g) });
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  g.clock.advanceSteps();
}

/** A promoted worker's sign-in sends a link for the second factor; with it the factor is set up and a session made. */
async function setUpByLink(h: Harness, g: Gate33, companyId: string, ceoToken: string, user: SeededUser): Promise<string> {
  const first = await g.login(user.email);
  expect([first.status, first.body.data?.next]).toEqual([200, 'set_up_by_email']);
  await lifecycle(h, g, companyId, ceoToken).runOutbox();
  const setupToken = g.email.linkToken(user.email);
  const begun = await g.post('/two-factor/setup', { setupToken, password: FIXTURE_PASSWORD });
  expect([begun.status, begun.body.error]).toEqual([200, undefined]);
  const secret = base32Decode(begun.body.data.secret as string);
  const done = await g.post('/two-factor/setup/confirm', { setupToken, password: FIXTURE_PASSWORD, code: g.code(secret) });
  expect([done.status, done.body.error]).toEqual([200, undefined]);
  g.clock.advanceSteps();
  // The confirmation comes with the session; a sign-in at once would be refused.
  return done.body.data.accessToken as string;
}

describe('G3-127 a record made before the archive', () => {
  it('G3-127: sent after reactivation it is refused with the old token and stored under the same id with a new one', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const body = await completedBody(h, c.jobId);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(c.person.userId);
    await life.reactivate(c.person.userId, 'worker');
    await unchanged(h, [w.companyId], async () => expect((await worker.start(g, c.token, body)).status).toBe(401));
    const token = await life.comeBack(c.person, 'worker');
    data(await worker.start(g, token, body), 201);
    expect((await stored(h, 'shifts', w.companyId, body.shiftId))!.worker_id).toBe(c.person.userId);
  });
});

describe('G3-128 the reactivation prompt with a shift open', () => {
  it('G3-128: `openShift` is its id and start, `null` once it has ended, and no rate is there', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const body = await startBody(h, c.jobId);
    data(await worker.start(g, c.token, body), 201);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(c.person.userId);
    const prompt = async () => data(await call(g, 'get', `/auth/users/${c.person.userId}/reactivation`, w.tokens.ceo)).work;
    const got = (await prompt()).openShift;
    expect(Object.keys(got).sort()).toEqual(['shiftId', 'startedAt']);
    expect([got.shiftId, new Date(got.startedAt).getTime()]).toEqual([body.shiftId, new Date(body.startedAt).getTime()]);
    data(await close(g, w.tokens.pm1, c.jobId, body.shiftId, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }));
    expect((await prompt()).openShift).toBeNull();
  });
});

describe('G3-129 a former user with a past assignment and an open shift', () => {
  it('G3-129: lists show the label, and PM close and hand entry work', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const shiftId = await seedShift(h, { companyId: w.companyId, jobId: c.jobId, workerId: c.person.userId, assignmentId: c.assignmentId, endedAt: null });
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now(), display_name = 'Former user' WHERE user_id = $1`, [c.person.userId]);
    const shifts = async () => data(await call(g, 'get', `/jobs/${c.jobId}/shifts`, w.tokens.pm1)) as any[];
    expect((await shifts())[0].worker).toMatchObject({ userId: c.person.userId, displayName: 'Former user', archived: true });
    const view = data(await close(g, w.tokens.pm1, c.jobId, shiftId, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }));
    expect([view.status, view.pmClosed]).toEqual(['ended', true]);
    data(await hand(g, w.tokens.pm1, c.jobId, await handBody(h, c.person.userId)), 201);
    expect((await shifts()).length).toBe(2);
  });
});

describe('G3-130 archiving a person with a shift open changes nothing here', () => {
  it('G3-130: no operational row changes on archive, delivery or reactivation', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    data(await worker.start(g, c.token, await startBody(h, c.jobId)), 201);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.runOutbox();
    const before = (await operationalState(h, w.companyId)).rows;
    for (const userId of [c.person.userId, w.pm1.userId]) await life.archive(userId);
    await life.runOutbox();
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    await life.reactivate(c.person.userId, 'worker');
    await life.reactivate(w.pm1.userId, 'pm');
    await life.runOutbox();
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    expect([await userStatus(at, c.person.userId), await userStatus(at, w.pm1.userId)]).toEqual(['invited', 'invited']);
  });
});

describe('G3-131 the job\'s PM is archived', () => {
  it('G3-131: the CEO closes a shift and types hours; P2 is 403 until named', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const shiftId = await seedShift(h, { companyId: w.companyId, jobId: c.jobId, workerId: c.person.userId, assignmentId: c.assignmentId, endedAt: null });
    const manager = (await h.ownerQuery<{ pm: string }>('SELECT assigned_pm_id AS pm FROM operational.jobs WHERE job_id = $1', [c.jobId])).rows[0]!.pm;
    expect(manager).toBe(w.pm1.userId);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(w.pm1.userId);
    const closeBody = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
    const entry = await handBody(h, c.person.userId);
    await unchanged(h, [w.companyId], async () => {
      refused33(await close(g, w.tokens.pm2, c.jobId, shiftId, closeBody), 'FORBIDDEN');
      refused33(await hand(g, w.tokens.pm2, c.jobId, entry), 'FORBIDDEN');
    });
    data(await close(g, w.tokens.ceo, c.jobId, shiftId, closeBody));
    data(await hand(g, w.tokens.ceo, c.jobId, entry), 201);
    data(await call(g, 'post', `/jobs/${c.jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }));
    data(await hand(g, w.tokens.pm2, c.jobId, await handBody(h, c.person.userId)), 201);
  });
});

describe('G3-134 a clock-in on an overdue job', () => {
  it('G3-134: a worker who returns starts on an active job past its end date', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const overdue = await job(h, w, { from: day(-10), status: 'active', workers: [c.person.userId] });
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(c.person.userId);
    await life.reactivate(c.person.userId, 'worker');
    const token = await life.comeBack(c.person, 'worker');
    data(await worker.start(g, token, await startBody(h, overdue.jobId)), 201);
  });
});

describe('G3-138 a worker promoted to PM with a shift open', () => {
  it('G3-138: they cannot end it, the CEO closes it, demoted their queued end is SHIFT_ALREADY_ENDED and a queued record is stored; no row changes at a role change', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const open = await startBody(h, c.jobId);
    data(await worker.start(g, c.token, open), 201);
    const queuedEnd = await endBody(h);
    const queuedRecord = await completedBody(h, c.jobId, { startedAt: await msIso(h, -20_000), endedAt: await msIso(h, -18_000) });
    const rowsNow = async () => (await operationalState(h, w.companyId)).rows;
    let before = await rowsNow();
    await changeRole(g, w.tokens.ceo, c.person.userId, 'pm');
    expect(await rowsNow()).toEqual(before);
    await unchanged(h, [w.companyId], async () => expect((await worker.end(g, c.token, open.shiftId, queuedEnd)).status).toBe(401));
    const asPm = await setUpByLink(h, g, w.companyId, w.tokens.ceo, c.person);
    await unchanged(h, [w.companyId], async () => refused33(await worker.end(g, asPm, open.shiftId, queuedEnd), 'FORBIDDEN'));
    data(await close(g, w.tokens.ceo, c.jobId, open.shiftId, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' }));
    before = await rowsNow();
    await changeRole(g, w.tokens.ceo, c.person.userId, 'worker');
    expect(await rowsNow()).toEqual(before);
    // Only so many links and codes go to one address in a while, by the database's clock: as if it had passed.
    await h.ownerQuery(`UPDATE identity.credentials SET email_code_sends = '{}', email_code_last_send_at = NULL WHERE user_id = $1`, [c.person.userId]);
    const back = (await g.signIn(c.person)).accessToken;
    await unchanged(h, [w.companyId], async () => refused33(await worker.end(g, back, open.shiftId, queuedEnd), 'SHIFT_ALREADY_ENDED'));
    data(await worker.start(g, back, queuedRecord), 201);
  });

  it('G3-138: a PM with a job and a site is demoted: their old token is 401 and both are listed as unmanaged', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const pm = await addUser(h, g, w.companyId, 'pm');
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: pm.user.userId });
    const { jobId } = await job(h, w, { siteId, assignedPmId: pm.user.userId, status: 'active' });
    const before = (await operationalState(h, w.companyId)).rows;
    await changeRole(g, w.tokens.ceo, pm.user.userId, 'worker');
    expect((await operationalState(h, w.companyId)).rows).toEqual(before);
    expect((await call(g, 'get', `/jobs/${jobId}`, pm.token)).status).toBe(401);
    const listed = async (path: string) => (data(await call(g, 'get', `${path}?managerUnavailable=true&limit=100`, w.tokens.ceo)) as any[]).map((r) => r.jobId ?? r.siteId);
    expect(await listed('/jobs')).toContain(jobId);
    expect(await listed('/sites')).toContain(siteId);
  });
});

describe('G3-139 end to end', () => {
  it('G3-139: archived with a shift open, closed by the PM, the job closed, and the phone\'s own end refused after the return', async () => {
    const at = await freshCompany();
    const { h, g, w } = at;
    const c = await crewed(at);
    const open = await startBody(h, c.jobId);
    data(await worker.start(g, c.token, open), 201);
    const queuedEnd = await endBody(h);
    const life = lifecycle(h, g, w.companyId, w.tokens.ceo);
    await life.archive(c.person.userId);
    data(await close(g, w.tokens.pm1, c.jobId, open.shiftId, { endedAt: queuedEnd.endedAt, breakMinutes: 0, reason: 'gate' }));
    data(await call(g, 'post', `/jobs/${c.jobId}/pending-closure`, w.tokens.pm1, {}));
    data(await call(g, 'post', `/__close/${c.jobId}`, w.tokens.ceo, {}));
    const shifts = data(await call(g, 'get', `/jobs/${c.jobId}/shifts`, w.tokens.ceo)) as any[];
    expect(shifts.map((s) => [s.shiftId, s.worker.userId, s.worker.archived])).toEqual([[open.shiftId, c.person.userId, true]]);
    await life.reactivate(c.person.userId, 'worker');
    expect((await worker.end(g, c.token, open.shiftId, queuedEnd)).status).toBe(401);
    const token = await life.comeBack(c.person, 'worker');
    await unchanged(h, [w.companyId], async () => refused33(await worker.end(g, token, open.shiftId, queuedEnd), 'SHIFT_ALREADY_ENDED'));
    for (const range of [`from=${day(0)}&to=${day(0)}`, `from=${day(-30)}&to=${day(30)}`]) {
      const mine = data(await call(g, 'get', `/workers/me/jobs?${range}&limit=100`, token)) as any[];
      expect(mine.map((j) => j.jobId)).not.toContain(c.jobId);
    }
    expect((await call(g, 'get', `/workers/me/jobs/${c.jobId}`, token)).status).toBe(404);
  });
});
