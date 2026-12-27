/**
 * The limits on new shift records (D-22): G3-136, 137 and 165. Spec: docs/backend/phases/PHASE-3-operational.md 4.6,
 * 4.14, 6.4, 9.12. Earlier records are inserted by the owner with past receipt times.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_USER } from '../../support/phase2/seed.ts';
import { unchanged } from '../../support/phase3/api.ts';
import { addUser, data } from '../../support/phase3/api-2.ts';
import {
  bench33, close, completedBody, endBody, finished, hand, handBody, jobFor, refused33, seedAssignment, seedDecision, startBody, who, worker, type Who,
} from '../../support/phase3/shifts.ts';
import type { Harness } from '../../support/harness.ts';

const rows = bench33();

/**
 * Two requests of one account, both waiting on that account's own user row, which `lockAndConfirm` takes `NKU` and
 * which makes them run in turn (4.6): the second must count what the first stored.
 */
async function bothWaiting(h: Harness, userId: string, sends: Array<() => ReturnType<typeof worker.start>>): Promise<number[]> {
  const hold = await holdThenCommit(h, LOCK_USER, [userId]);
  let answers: Array<Promise<{ status: number }>> = [];
  try {
    answers = sends.map((one) => send(one()));
    await waitForLockWaiters(h, sends.length);
  } finally {
    await hold.release();
  }
  return (await Promise.all(answers)).map((r) => r.status).sort();
}
const HOUR = 3600;
const DAY = 86_400;

/** `n` records of one kind, received `age` seconds ago, typed by `by` (default the worker). */
async function many(h: Harness, kind: 'shifts' | 'held_shifts', at: Who, n: number, age: number, by: string = at.workerId): Promise<string[]> {
  const ids = Array.from({ length: n }, () => randomUUID());
  await h.ownerQuery('INSERT INTO operational.shift_keys (company_id, shift_id) SELECT $1, x FROM unnest($2::uuid[]) AS x', [at.companyId, ids]);
  const common = [at.companyId, ids, at.assignmentId, at.jobId, at.workerId, by, age];
  const received = `clock_timestamp() - make_interval(secs => $7)`;
  if (kind === 'shifts') {
    await h.ownerQuery(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, offline_queued,
         start_received_at, end_received_at, recorded_by)
       SELECT $1, x, $3, $4, $5, 'ended', ${received} - interval '1 hour', ${received}, false, ${received}, ${received}, $6 FROM unnest($2::uuid[]) AS x`,
      common,
    );
  } else {
    await h.ownerQuery(
      `INSERT INTO operational.held_shifts (company_id, shift_id, assignment_id, job_id, worker_id, started_at, ended_at, offline_queued,
         received_at, recorded_by, entry_reason)
       SELECT $1, x, $3, $4, $5, ${received} - interval '1 hour', ${received}, false, ${received}, $6, CASE WHEN $6::uuid <> $5::uuid THEN 'gate' END
         FROM unnest($2::uuid[]) AS x`,
      common,
    );
  }
  return ids;
}

/** `429 SHIFT_LIMIT` with equal header and detail, about `about` seconds. */
function limited(res: { status: number; body: any; headers: Record<string, string> }, about: number | 'minimum'): void {
  const details = refused33(res, 'SHIFT_LIMIT');
  expect(Object.keys(details)).toEqual(['retryAfterSeconds']);
  const header = Number(res.headers['retry-after']);
  expect(header).toBe(details.retryAfterSeconds);
  if (about === 'minimum') expect(header).toBe(60);
  else expect(Math.abs(header - about)).toBeLessThan(600);
}

async function scene() {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w);
  return { ...at, made, mine: who(at.w, made) };
}

describe('G3-136 a worker\'s own records', () => {
  it('G3-136: the 51st in 24 hours is 429 and writes nothing; with 49 before it the 50th is taken', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 49, HOUR);
    data(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 201);
    await unchanged(h, [w.companyId], async () => {
      for (const body of [await completedBody(h, made.jobId), await startBody(h, made.jobId), await completedBody(h, w.jobs.closed)]) {
        limited(await worker.start(g, w.tokens.worker1, body), DAY - HOUR);
      }
    });
  });

  it('G3-136: the 101st in 7 days is refused; records older than 7 days do not count', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 300, 7 * DAY + HOUR);
    await many(h, 'shifts', mine, 99, 3 * DAY);
    data(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 201);
    await unchanged(h, [w.companyId], async () => limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 4 * DAY));
  });

  it('G3-136: with both windows full the wait is for the later one', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 50, 5 * DAY);
    await many(h, 'shifts', mine, 50, HOUR);
    limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 2 * DAY);
  });

  it('G3-136: a window that frees in 30 seconds still says 60', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 50, DAY - 30);
    limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 'minimum');
  });

  it('G3-136: a replay, the end of an open shift and a PM\'s hand entry are never limited; a record typed by a PM is not the worker\'s', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 49, HOUR);
    await many(h, 'shifts', mine, 10, HOUR, w.pm1.userId);
    const open = await startBody(h, made.jobId);
    data(await worker.start(g, w.tokens.worker1, open), 201);
    await unchanged(h, [w.companyId], async () => data(await worker.start(g, w.tokens.worker1, open), 200));
    await unchanged(h, [w.companyId], async () =>
      refused33(await worker.start(g, w.tokens.worker1, await startBody(h, made.jobId)), 'SHIFT_ALREADY_OPEN'),
    );
    data(await worker.end(g, w.tokens.worker1, open.shiftId, await endBody(h)));
    await unchanged(h, [w.companyId], async () => limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), DAY - HOUR));
    data(await hand(g, w.tokens.pm1, made.jobId, await handBody(h, w.worker1.userId)), 201);
  });

  it('G3-136: at the limit a completed record sent again is answered, not limited', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 49, HOUR);
    const body = await completedBody(h, made.jobId);
    data(await worker.start(g, w.tokens.worker1, body), 201);
    await unchanged(h, [w.companyId], async () => data(await worker.start(g, w.tokens.worker1, body), 200));
    await unchanged(h, [w.companyId], async () => limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), DAY - HOUR));
  });

  it('G3-136: at the limit every other check still answers first', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 50, HOUR);
    const second = (await g.signIn(w.worker2)).accessToken;
    await unchanged(h, [w.companyId], async () => {
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId, { breakMinutes: 60 })), 'INVALID_INTERVAL');
      refused33(await worker.start(g, second, await completedBody(h, made.jobId)), 'NOT_FOUND');
      refused33(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId, { notes: 'a'.repeat(2001) })), 'VALIDATION_ERROR');
    });
  });

  it('G3-136: two completed records at once at 49: one is taken', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 49, HOUR);
    const bodies = [await completedBody(h, made.jobId), await completedBody(h, made.jobId)];
    expect(await bothWaiting(h, w.worker1.userId, bodies.map((body) => () => worker.start(g, w.tokens.worker1, body)))).toEqual([201, 429]);
  });

  it('G3-136: two refusals within a minute write one WARN line with the account id and the window, and no row', async () => {
    const { h, g, w, mine, made } = await scene();
    await many(h, 'shifts', mine, 50, HOUR);
    const lines = () => h.logs.atLevel('WARN').filter((l) => JSON.stringify(l).includes(w.worker1.userId));
    const before = lines().length;
    await unchanged(h, [w.companyId], async () => {
      for (let i = 0; i < 2; i += 1) limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), DAY - HOUR);
    });
    expect(lines().length - before).toBe(1);
    // The window, looked for outside the ids and times of the line.
    const said = JSON.stringify(lines().at(-1)).replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\d{4}-\d\d-\d\dT[\d:.]+Z|"(time|timestamp|pid|durationMs)":[^,}]+/g, '');
    expect(said).toMatch(/(?<!\d)24(?!\d)/);
  });

  it('G3-136: company A\'s records do not count in company B', async () => {
    const a = await scene();
    await many(a.h, 'shifts', a.mine, 50, HOUR);
    const b = await scene();
    data(await worker.start(b.g, b.w.tokens.worker1, await completedBody(b.h, b.made.jobId)), 201);
  });
});

describe('G3-137 hand entries, by whoever types them', () => {
  async function typed(role: 'pm' | 'ceo') {
    const s = await scene();
    const by = role === 'pm' ? s.w.pm1.userId : s.w.ceo.userId;
    const token = role === 'pm' ? s.w.tokens.pm1 : s.w.tokens.ceo;
    const second = { ...s.mine, workerId: s.w.worker2.userId, assignmentId: await seedAssignment(s.h, s.w.companyId, s.made.jobId, s.w.worker2.userId, s.w.ceo.userId) };
    const enter = async (workerId: string = s.w.worker1.userId) => hand(s.g, token, s.made.jobId, await handBody(s.h, workerId));
    return { ...s, by, token, second, enter };
  }

  it.each(['pm', 'ceo'] as const)('G3-137: a %s\'s 201st entry in 24 hours, over two workers, is 429; with 199 before it the 200th is taken', async (role) => {
    const s = await typed(role);
    await many(s.h, 'shifts', s.mine, 100, HOUR, s.by);
    await many(s.h, 'shifts', s.second, 99, HOUR, s.by);
    data(await s.enter(), 201);
    await unchanged(s.h, [s.w.companyId], async () => {
      limited(await s.enter(), DAY - HOUR);
      limited(await s.enter(s.w.worker2.userId), DAY - HOUR);
    });
  });

  it.each(['pm', 'ceo'] as const)('G3-137: a %s\'s 401st entry in 7 days is 429', async (role) => {
    const s = await typed(role);
    await many(s.h, 'shifts', s.mine, 200, 3 * DAY, s.by);
    await many(s.h, 'shifts', s.second, 199, 2 * DAY, s.by);
    data(await s.enter(), 201);
    await unchanged(s.h, [s.w.companyId], async () => limited(await s.enter(), 4 * DAY));
  });

  it('G3-137: at the limit a repeat, a PM close and the worker\'s own end succeed, and another manager\'s entry is taken', async () => {
    const s = await typed('pm');
    const entry = await handBody(s.h, s.w.worker1.userId);
    data(await hand(s.g, s.token, s.made.jobId, entry), 201);
    await many(s.h, 'shifts', s.mine, 199, HOUR, s.by);
    const open = await startBody(s.h, s.made.jobId);
    data(await worker.start(s.g, s.w.tokens.worker1, open), 201);
    await unchanged(s.h, [s.w.companyId], async () => data(await hand(s.g, s.token, s.made.jobId, entry), 200));
    data(await close(s.g, s.token, s.made.jobId, open.shiftId, { endedAt: (await endBody(s.h)).endedAt, breakMinutes: 0, reason: 'gate' }));
    data(await hand(s.g, s.w.tokens.ceo, s.made.jobId, await handBody(s.h, s.w.worker1.userId)), 201);
    const { token: other } = await addUser(s.h, s.g, s.w.companyId, 'ceo');
    data(await hand(s.g, other, s.made.jobId, await handBody(s.h, s.w.worker1.userId)), 201);
    await unchanged(s.h, [s.w.companyId], async () => limited(await s.enter(), DAY - HOUR));
  });

  it('G3-137: two entries for two workers at once at 199: one is taken', async () => {
    const s = await typed('pm');
    await many(s.h, 'shifts', s.mine, 199, HOUR, s.by);
    const bodies = [await handBody(s.h, s.w.worker1.userId), await handBody(s.h, s.w.worker2.userId)];
    expect(await bothWaiting(s.h, s.by, bodies.map((body) => () => hand(s.g, s.token, s.made.jobId, body)))).toEqual([201, 429]);
  });
});

describe('G3-165 held records count', () => {
  it('G3-165: 50 held records, or 25 held and 25 shifts, and one more is 429', async () => {
    for (const [held, shifts] of [[50, 0], [25, 25]]) {
      const { h, g, w, mine, made } = await scene();
      await many(h, 'held_shifts', finished(w), held!, HOUR);
      await many(h, 'shifts', mine, shifts!, HOUR);
      await unchanged(h, [w.companyId], async () => {
        limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), DAY - HOUR);
        limited(await worker.start(g, w.tokens.worker1, await completedBody(h, w.jobs.closed)), DAY - HOUR);
      });
    }
  });

  it('G3-165: an accepted record is counted once', async () => {
    const { h, g, w, made } = await scene();
    const [first] = await many(h, 'held_shifts', finished(w), 49, HOUR);
    await seedDecision(h, w.companyId, first!, 'accepted', w.ceo.userId);
    data(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), 201);
    await unchanged(h, [w.companyId], async () => limited(await worker.start(g, w.tokens.worker1, await completedBody(h, made.jobId)), DAY - HOUR));
  });

  it('G3-165: a PM\'s 200 held hand entries stop the next', async () => {
    const { h, g, w, made } = await scene();
    await many(h, 'held_shifts', finished(w), 200, HOUR, w.pm1.userId);
    await unchanged(h, [w.companyId], async () => {
      limited(await hand(g, w.tokens.pm1, made.jobId, await handBody(h, w.worker1.userId)), DAY - HOUR);
      limited(await hand(g, w.tokens.pm1, w.jobs.closed, await handBody(h, w.worker1.userId)), DAY - HOUR);
    });
  });
});
