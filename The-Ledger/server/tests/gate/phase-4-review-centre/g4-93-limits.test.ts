/**
 * G4-93 to 95, 98, 100, 107 and 133: the submission limits (D-22, D-41). Spec:
 * docs/backend/phases/PHASE-4-review-centre.md 3.9a, 4.15 and 9.4. Job M2b; G4-133 also needs Phase 3's job A6.
 *
 * The module is built with no limits, so every figure here is 4.15's table: the owner seeds an account to it in one
 * statement, and one request is then taken or refused. Each row has an account of its own.
 *
 * Red under: a window or a kind not counted (107); a count before the user lock (94); replays counted (95); a notice per
 * refusal (93, 94); shift-end timesheets counted (93); a lift not read, or read by the warnings' count too (133).
 */
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { pollUntil } from '../../support/latch.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { start } from '../../support/phase2/http.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { seedAssignment } from '../../support/phase3/part-2.ts';
import { at, seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  bulkExpenses, bulkFiles, bulkIssues, expense, file, intakeGate, issue, newHand, post, refusal, sent, still, tokenFor,
  type Body, type Hand, type IntakeGate,
} from '../../support/phase4/intake.ts';
import { committed, endedShift, insertTimesheet } from '../../support/phase4/seeds.ts';
import { FIXTURE_PASSWORD } from '../../support/users.ts';

const DAY = 86_400;
const WEEK = 7 * DAY;
const MAX = 10_485_760;
const GIB = 1_073_741_824;
/** The bytes a probe of the two byte limits declares. */
const PROBE = 1000;

let h: Harness;
let app: IntakeGate;
let s: Scene;
let ceo: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  app = await intakeGate(h);
  ceo = await tokenFor(h, s.ceo);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const send = (hand: { token: string }, path: string, body: Body) => post(app.gate, hand.token, path, body);
const notices = async (accountId: string) =>
  (await h.ownerQuery<{ limit_code: string; job_id: string }>(
    'SELECT limit_code, job_id FROM review.submission_limit_notices WHERE account_id = $1 ORDER BY limit_code, job_id', [accountId],
  )).rows;
const entries = async (accountId: string) =>
  (await auditEntries(h, s.companyId, { type: 'submission_limit_reached' })).filter((e) => e.actor_id === accountId).length;

/** A 429 of 4.15: the header and `details` agree, and nothing of the item is stored. Answers the codes. */
async function limited(res: () => Promise<Response>, about?: number): Promise<string[]> {
  const stored = async () =>
    (await h.ownerQuery(
      `SELECT (SELECT count(*) FROM review.submissions WHERE company_id = $1) AS s, (SELECT count(*) FROM review.issue_logs WHERE company_id = $1) AS i,
              (SELECT count(*) FROM review.files WHERE company_id = $1) AS f`, [s.companyId],
    )).rows[0];
  const before = await stored();
  const answer = await res();
  const details = refusal(answer, 'SUBMISSION_LIMIT_REACHED');
  expect(Number(answer.headers['retry-after'])).toBe(details.retryAfterSeconds);
  expect(details.retryAfterSeconds).toBeGreaterThanOrEqual(60);
  if (about !== undefined) expect(Math.abs(details.retryAfterSeconds - about)).toBeLessThan(600);
  expect(await stored()).toEqual(before);
  expect(details.jobId === undefined).toBe(!details.limits.some((c: string) => c.startsWith('job_')));
  return [...details.limits].sort();
}

interface Kind {
  readonly code: string;
  readonly limit: number;
  readonly window: number;
  /** What the probe adds. */
  readonly step: number;
  /** Seeds `used` units of the account, `age` seconds old. */
  fill(hand: Hand, used: number, age: number): Promise<unknown>;
  probe(hand: Hand): Promise<Response>;
}
const items = (h1: number) => async (hand: Hand, used: number, age: number) => {
  const on1 = Math.min(used, h1);
  // Both tables count: an expense is an item as an issue is.
  await bulkExpenses(h, s, { jobId: s.j1, by: hand.user.userId, n: Math.min(on1, 5), age });
  await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: on1 - Math.min(on1, 5), age });
  await bulkIssues(h, s, { jobId: s.j2, by: hand.user.userId, n: used - on1, age });
};
const oneItem = (hand: Hand) => send(hand, '/me/issues', issue(s.j1));
const files = async (hand: Hand, used: number, age: number) => bulkFiles(h, s, { jobId: s.j1, by: hand.user.userId, n: used, age, byteSize: 1000 });
const oneFile = (hand: Hand) => send(hand, '/me/issues', issue(s.j1, { photos: [file()] }));
const bytes = async (hand: Hand, used: number, age: number) =>
  bulkFiles(h, s, { jobId: s.j1, by: hand.user.userId, n: Math.floor(used / MAX), age, byteSize: MAX, last: used % MAX });
const someBytes = (hand: Hand) => send(hand, '/me/issues', issue(s.j1, { photos: [file(PROBE)] }));

const KINDS: readonly Kind[] = [
  { code: 'items_day', limit: 100, window: DAY, step: 1, fill: items(60), probe: oneItem },
  { code: 'items_week', limit: 200, window: WEEK, step: 1, fill: items(120), probe: oneItem },
  { code: 'job_items_day', limit: 80, window: DAY, step: 1, fill: items(1000), probe: oneItem },
  { code: 'job_items_week', limit: 150, window: WEEK, step: 1, fill: items(1000), probe: oneItem },
  { code: 'files_day', limit: 300, window: DAY, step: 1, fill: files, probe: oneFile },
  { code: 'files_week', limit: 600, window: WEEK, step: 1, fill: files, probe: oneFile },
  { code: 'bytes_day', limit: 2 * GIB, window: DAY, step: PROBE, fill: bytes, probe: someBytes },
  { code: 'bytes_week', limit: 4 * GIB, window: WEEK, step: PROBE, fill: bytes, probe: someBytes },
];

describe('G4-93, 107 each limit of 4.15, with no options', () => {
  it.each(KINDS)('G4-107, 93: $code: the one that reaches the figure is taken, the next is 429 with its code', async (kind) => {
    const hand = await newHand(h, s);
    // A day limit is filled now; a week limit with rows older than a day, which only the week counts.
    const age = kind.window === DAY ? 60 : 3 * DAY;
    await kind.fill(hand, kind.limit - kind.step, age);
    sent(await kind.probe(hand));
    expect(await limited(() => kind.probe(hand), kind.window - age)).toEqual([kind.code]);
    expect(await notices(hand.user.userId)).toEqual([{ limit_code: kind.code, job_id: s.j1 }]);
    expect(await entries(hand.user.userId)).toBe(1);
    expect(await limited(() => kind.probe(hand))).toEqual([kind.code]);
    expect([(await notices(hand.user.userId)).length, await entries(hand.user.userId)]).toEqual([1, 1]);
    // The job limit is one job's: the second job takes the next item.
    if (kind.code.startsWith('job_')) sent(await send(hand, '/me/issues', issue(s.j2)));
  });

  it('G4-93: a PM and the CEO are limited as a worker is', async () => {
    for (const user of [s.pm2, s.ceo]) {
      await seedWorkerProfile(h, s.companyId, user.userId, s.ceo.userId);
      await seedAssignment(h, s.companyId, s.j1, user.userId, s.ceo.userId, { assignedAt: at(s, -DAY) });
      const who = { token: await tokenFor(h, user) };
      await bulkIssues(h, s, { jobId: s.j1, by: user.userId, n: 79 });
      sent(await send(who, '/me/expenses', expense(s.j1)));
      expect(await limited(() => send(who, '/me/expenses', expense(s.j1)))).toEqual(['job_items_day']);
    }
  });

  it('G4-93: timesheets made at shift end are not counted', async () => {
    await bulkIssues(h, s, { jobId: s.j1, by: s.worker1.userId, n: 79 });
    for (let i = 0; i < 3; i += 1) {
      const shift = await endedShift(h, s);
      await committed(h, (client) => insertTimesheet(client, s, shift));
    }
    sent(await send({ token: await tokenFor(h, s.worker1) }, '/me/issues', issue(s.j1)));
  });
});

describe('G4-94, 95, 98 at once, again, and after a restart', () => {
  it('G4-94: of 20 requests at once with room for 5, 5 are stored; one notice a job refused, one entry a request that made one', async () => {
    const hand = await newHand(h, s);
    await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: 50 });
    await bulkIssues(h, s, { jobId: s.j2, by: hand.user.userId, n: 45 });
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => start(send(hand, '/me/issues', issue(i % 2 === 0 ? s.j1 : s.j2)))));
    expect(got.map((r) => r.status).sort()).toEqual([...Array(5).fill(201), ...Array(15).fill(429)]);
    const stored = await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM review.issue_logs WHERE reported_by = $1', [hand.user.userId]);
    expect(stored.rows[0]!.n).toBe(100);
    const made = await notices(hand.user.userId);
    expect(made.map((n) => n.limit_code)).toEqual(made.map(() => 'items_day'));
    expect(new Set(made.map((n) => n.job_id)).size).toBe(made.length);
    expect(await entries(hand.user.userId)).toBe(made.length);
  });

  it('G4-94: a request over two limits makes two notices and one entry, and a second one neither', async () => {
    const hand = await newHand(h, s);
    await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: 80 });
    await bulkIssues(h, s, { jobId: s.j2, by: hand.user.userId, n: 20 });
    for (let i = 0; i < 2; i += 1) expect(await limited(() => oneItem(hand))).toEqual(['items_day', 'job_items_day']);
    expect((await notices(hand.user.userId)).map((n) => n.limit_code)).toEqual(['items_day', 'job_items_day']);
    expect(await entries(hand.user.userId)).toBe(1);
  });

  it('G4-95: replays are not counted and pass at the limit; another content is 409; a restart clears nothing', async () => {
    const hand = await newHand(h, s);
    await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: 60 });
    await bulkIssues(h, s, { jobId: s.j2, by: hand.user.userId, n: 38 });
    const body = issue(s.j1);
    sent(await send(hand, '/me/issues', body));
    for (let i = 0; i < 5; i += 1) sent(await send(hand, '/me/issues', body), 200);
    sent(await oneItem(hand));
    await limited(() => oneItem(hand));
    for (let i = 0; i < 3; i += 1) sent(await send(hand, '/me/issues', body), 200);
    refusal(await send(hand, '/me/issues', { ...body, title: 'Gate other' }), 'SUBMISSION_KEY_REUSED');
    const restarted = await intakeGate(h, { store: app });
    await limited(() => post(restarted.gate, hand.token, '/me/issues', issue(s.j1)));
  });

  it('G4-98: two requests at once with room for one file: one is taken', async () => {
    const hand = await newHand(h, s);
    await files(hand, 299, 60);
    const got = await Promise.all([start(oneFile(hand)), start(oneFile(hand))]);
    expect(got.map((r) => r.status).sort()).toEqual([201, 429]);
  });
});

describe('G4-100 the window moves', () => {
  it('G4-100: at the limit with rows about to leave the window: 429, and taken once they have left; a notice is never changed', async () => {
    const hand = await newHand(h, s);
    // `Retry-After` is never under 60 s, so instead of waiting it out the rows are seeded 8 s short of a day old.
    await bulkIssues(h, s, { jobId: s.j1, by: hand.user.userId, n: 80, age: DAY - 8 });
    expect(await limited(() => oneItem(hand))).toEqual(['job_items_day']);
    const where = `WHERE account_id = '${hand.user.userId}'`;
    for (const sql of [`UPDATE review.submission_limit_notices SET notice_date = notice_date ${where}`, `DELETE FROM review.submission_limit_notices ${where}`]) {
      expect([sql, await asRole(h, 'ledger_app', sql)]).toEqual([sql, expect.objectContaining({ ok: false, code: '42501' })]);
      expect([sql, await asOwner(h, sql)]).toEqual([sql, expect.objectContaining({ ok: false, code: '42501' })]);
    }
    await pollUntil(async () =>
      (await h.ownerQuery<{ gone: boolean }>(
        `SELECT clock_timestamp() - max(created_at) > interval '24 hours' AS gone FROM review.issue_logs WHERE reported_by = $1`, [hand.user.userId],
      )).rows[0]!.gone, { timeoutMs: 20_000, intervalMs: 500, label: 'the rows leaving the window' });
    sent(await oneItem(hand));
  });
});

describe('G4-133 the CEO lifts an account\'s limits', () => {
  async function lift(userId: string): Promise<void> {
    const res = await call(app.gate, 'post', '/limit-lifts', ceo, {
      liftId: randomUUID(), userId, currentPassword: FIXTURE_PASSWORD, code: app.gate.code(),
    });
    app.gate.clock.advanceSteps();
    sent(res);
  }

  it.each(KINDS.filter((k) => k.window === DAY))('G4-133: $code: lifted, taken, up to the figure again; no second notice or entry that day', async (kind) => {
    const hand = await newHand(h, s);
    await kind.fill(hand, kind.limit, 60);
    expect(await limited(() => kind.probe(hand))).toEqual([kind.code]);
    await lift(hand.user.userId);
    sent(await kind.probe(hand));
    await kind.fill(hand, kind.limit - 2 * kind.step, 0);
    sent(await kind.probe(hand));
    expect(await limited(() => kind.probe(hand))).toEqual([kind.code]);
    expect([(await notices(hand.user.userId)).length, await entries(hand.user.userId)]).toEqual([1, 1]);
  });

  it.each(KINDS.filter((k) => k.window === WEEK))('G4-133: $code: lifted and taken; the week is counted from the lift', async (kind) => {
    const hand = await newHand(h, s);
    await kind.fill(hand, kind.limit, 3 * DAY);
    expect(await limited(() => kind.probe(hand))).toEqual([kind.code]);
    await lift(hand.user.userId);
    sent(await kind.probe(hand));
    // Rows stored after the lift are stored now, so the week's figure is met together with the day's.
    await kind.fill(hand, kind.limit - kind.step, 0);
    const day = kind.code.replace('_week', '_day');
    expect(await limited(() => kind.probe(hand))).toEqual(expect.arrayContaining([day, kind.code]));
    expect((await notices(hand.user.userId)).filter((n) => n.limit_code === kind.code)).toHaveLength(1);
  });
});
