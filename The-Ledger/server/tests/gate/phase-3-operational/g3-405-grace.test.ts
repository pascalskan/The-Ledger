/**
 * G3-180, 181 and 194: the grace period a removal gives (D-34). Spec: docs/backend/phases/PHASE-3-operational.md 3.7,
 * 3.10, 4.5, 6 and 9.12. Job A4.
 *
 * Red under: graceDays ignored, the clock read twice, days added as calendar days (180); the check or the set-once trigger missing, `items_until`
 * granted to INSERT (181); any removal taken and not the latest, a field added, a finished or draft job listed, another
 * order, another company's rows (194).
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { bench, data, gate32, job, refused, world32 } from '../../support/phase3/api-2.ts';
import { call, everyRow } from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { moveJob, removeAssignment, seedAssignment, type JobStatus } from '../../support/phase3/part-2.ts';
import { msIso } from '../../support/phase3/shifts.ts';

const rows = bench();
type At = Awaited<ReturnType<typeof rows.fresh>>;

const stored = async ({ h }: At, assignmentId: string) =>
  (await h.ownerQuery<{ removed_at: Date | null; items_until: Date | null; hours: number | null }>(
    `SELECT removed_at, items_until, (extract(epoch FROM items_until - removed_at) / 3600)::float8 AS hours
       FROM operational.job_assignments WHERE assignment_id = $1`,
    [assignmentId],
  )).rows[0]!;
const path = (jobId: string, assignmentId: string) => `/jobs/${jobId}/assignments/${assignmentId}/remove`;
/** A job holding both workers, so that the first can always be removed. */
const twoOn = (at: At, status: JobStatus) => job(at.h, at.w, { status, workers: [at.w.worker1.userId, at.w.worker2.userId] });

describe('G3-180 the grace a removal gives', () => {
  const GIVEN: Array<[string, unknown, number]> = [
    ['no body', undefined, 72], ['an empty body', {}, 72], ['graceDays 0', { graceDays: 0 }, 0], ['graceDays 3', { graceDays: 3 }, 72],
    ['graceDays 30', { graceDays: 30 }, 720],
  ];

  it.each(GIVEN)('G3-180: %s puts items_until that many hours after removed_at, exactly', async (_what, body, hours) => {
    const at = await rows.fresh();
    const { jobId, assignments } = await twoOn(at, 'active');
    data(await call(at.g, 'post', path(jobId, assignments[0]!), at.w.tokens.pm1, body));
    expect((await stored(at, assignments[0]!)).hours).toBe(hours);
  });

  /**
   * The zone is set session by session, the database left alone: while the row runs, each new pg connection of this
   * process sends it before it is handed over. The app is a harness of its own, so all of its connections are new.
   */
  it('G3-180: graceDays 30 is exactly 720 hours where the session\'s clocks change inside the period', async () => {
    const h = rows.harness();
    // A POSIX zone that springs forward three days from the database's today (the days of a year counted from 0).
    const { zone } = (await h.ownerQuery<{ zone: string }>(
      `SELECT format('GST0GDT,%s,%s', extract(doy FROM current_date + 3)::int - 1, extract(doy FROM current_date + 180)::int - 1) AS zone`,
    )).rows[0]!;
    type Done = (...args: unknown[]) => void;
    type Session = { query(sql: string): Promise<unknown> };
    const prototype = (pg as unknown as { Client: { prototype: { connect: (this: Session, done?: Done) => unknown } } }).Client.prototype;
    const connect = prototype.connect;
    let other: Harness | undefined;
    prototype.connect = function zoned(this: Session, done?: Done) {
      const set = () => this.query(`SET TimeZone TO '${zone}'`);
      if (done === undefined) return (connect.call(this) as Promise<unknown>).then(async (made) => (await set(), made));
      return connect.call(this, (error: unknown, ...rest: unknown[]) => {
        if (error) done(error, ...rest);
        else set().then(() => done(error, ...rest), done);
      });
    };
    try {
      other = await createHarness();
      // The control: the app's sessions took the zone, and calendar days there are an hour short.
      const seen = await other.pools.app.withClient(async (c) => (await c.query(
        `SELECT current_setting('TimeZone') AS zone,
                (extract(epoch FROM (now() + make_interval(days => 30)) - now()) / 3600)::float8 AS hours`,
      )).rows[0]);
      expect(seen).toEqual({ zone, hours: 719 });
      const g = await gate32(other);
      const at = { h, g, w: await world32(h, g) };
      const { jobId, assignments } = await twoOn(at, 'active');
      data(await call(g, 'post', path(jobId, assignments[0]!), at.w.tokens.pm1, { graceDays: 30 }));
      expect((await stored(at, assignments[0]!)).hours).toBe(720);
    } finally {
      try {
        await other?.close();
      } finally {
        prototype.connect = connect;
      }
    }
  }, 60_000);

  it('G3-180: -1, 31, a fraction, a text, null and an unknown key are refused and change nothing', async () => {
    const at = await rows.fresh();
    const { jobId, assignments } = await twoOn(at, 'active');
    for (const body of [{ graceDays: -1 }, { graceDays: 31 }, { graceDays: 1.5 }, { graceDays: '3' }, { graceDays: null }, { days: 3 }]) {
      refused(await call(at.g, 'post', path(jobId, assignments[0]!), at.w.tokens.pm1, body), 'VALIDATION_ERROR', JSON.stringify(body));
    }
    expect(await stored(at, assignments[0]!)).toEqual({ removed_at: null, items_until: null, hours: null });
  });

  it('G3-180: a repeat keeps the first grace; both views, the entry and the event say what was stored', async () => {
    const at = await rows.fresh();
    const { h, g, w } = at;
    const { jobId, assignments } = await twoOn(at, 'active');
    const [gone, stays] = assignments as [string, string];
    data(await call(g, 'post', path(jobId, gone), w.tokens.pm1, { graceDays: 5 }));
    const first = await stored(at, gone);
    data(await call(g, 'post', path(jobId, gone), w.tokens.ceo, { graceDays: 30 }));
    expect(await stored(at, gone)).toEqual(first);
    const until = first.items_until!.toISOString();
    for (const token of [w.tokens.ceo, w.tokens.pm1]) {
      const list = data(await call(g, 'get', `/jobs/${jobId}/assignments`, token)) as Array<{ assignmentId: string; itemsUntil: unknown }>;
      expect(Object.fromEntries(list.map((a) => [a.assignmentId, a.itemsUntil]))).toEqual({ [gone]: until, [stays]: null });
    }
    const said = { assignmentId: gone, workerId: w.worker1.userId };
    const entries = await auditEntries(h, w.companyId, { type: 'job_worker_removed', sourceObjectId: jobId });
    expect(entries.map((e) => [e.previous_value, e.new_value])).toEqual([[null, { ...said, itemsUntil: until }]]);
    const events = await recordedEvents(h, w.companyId, { sourceObjectId: jobId });
    expect(events.map((e) => [e.event_type, e.payload])).toEqual([['WorkerRemovedFromJob', { jobId, ...said }]]);
  });
});

describe('G3-181 the database holds items_until', () => {
  const where = (id: string) => `WHERE assignment_id = '${id}'`;
  const update = (set: string, id: string) => `UPDATE operational.job_assignments SET ${set} ${where(id)}`;
  const seen = (o: Outcome) => {
    const failed = o as { ok: boolean; code?: string; constraint?: string };
    return failed.ok ? 'ok' : `${failed.code} ${failed.constraint ?? ''}`.trim();
  };
  const both = async ({ h }: At, statement: string) => {
    const app = seen(await asRole(h, 'ledger_app', statement));
    const owner = await h.ownerTransaction(async (c) => {
      try {
        await c.query(statement);
        return 'ok';
      } catch (error) {
        const e = error as { code?: string; constraint?: string };
        return `${e.code} ${e.constraint ?? ''}`.trim();
      }
    });
    return [app, owner];
  };

  it('G3-181: a removal time and items_until come together, from removed_at to 720 hours after it', async () => {
    const at = await rows.fresh();
    const { assignments } = await twoOn(at, 'active');
    const id = assignments[0]!;
    const who = `removed_by = '${at.w.ceo.userId}'`;
    const check = '23514 job_assignments_items_until_check';
    const cases: Array<[string, string]> = [
      // Without items_until and without a person: this check answers before `_removed_check`.
      ['removed_at = now()', check],
      [`removed_at = now(), ${who}`, check],
      ['items_until = now()', check],
      [`removed_at = now(), items_until = now() - interval '1 second', ${who}`, check],
      [`removed_at = now(), items_until = now() + interval '720 hours 1 second', ${who}`, check],
      [`removed_at = now(), items_until = now() + interval '721 hours', ${who}`, check],
      [`removed_at = now(), items_until = now(), ${who}`, 'ok'],
      [`removed_at = now(), items_until = now() + interval '720 hours', ${who}`, 'ok'],
    ];
    for (const [set, expected] of cases) expect([set, ...(await both(at, update(set, id)))]).toEqual([set, expected, expected]);
  });

  it('G3-181: once set it is neither changed nor cleared, by app or owner', async () => {
    const at = await rows.fresh();
    const { assignments } = await twoOn(at, 'active');
    const id = assignments[0]!;
    await removeAssignment(at.h, at.w.companyId, id, at.w.ceo.userId);
    for (const set of ["items_until = items_until + interval '1 hour'", "items_until = items_until - interval '1 hour'", 'items_until = NULL']) {
      expect([set, ...(await both(at, update(set, id)))]).toEqual([set, '42501', '42501']);
    }
  });

  it('G3-181: ledger_app does not name items_until in an INSERT', async () => {
    const at = await rows.fresh();
    const made = await asRole(
      at.h, 'ledger_app',
      'INSERT INTO operational.job_assignments (company_id, assignment_id, items_until) VALUES ($1, $2, NULL)',
      [at.w.companyId, randomUUID()],
    );
    const failed = made as { ok: boolean; code?: string; message?: string };
    expect([failed.ok, failed.code, /permission denied/.test(failed.message ?? '')]).toEqual([false, '42501', true]);
  });
});

describe('G3-194 my grace jobs', () => {
  type Listed = { jobId: string; title: string; itemsUntil: string };
  const LIST = '/workers/me/grace-jobs';
  const listed = async (at: At) => (await everyRow(at.g, LIST, at.w.tokens.worker1, 100)) as unknown as Listed[];
  const remove = async (at: At, jobId: string, assignmentId: string, graceDays?: number) =>
    data(await call(at.g, 'post', path(jobId, assignmentId), at.w.tokens.ceo, graceDays === undefined ? {} : { graceDays }));
  /** A job of this status from which worker1 has been removed. */
  const left = async (at: At, status: JobStatus, graceDays?: number) => {
    const made = await twoOn(at, status);
    await remove(at, made.jobId, made.assignments[0]!, graceDays);
    return made;
  };

  it('G3-194: an open job whose latest removal still has grace is listed, with its id, title and end alone', async () => {
    const at = await rows.fresh();
    const { h, w } = at;
    const scheduled = await left(at, 'scheduled');
    const active = await left(at, 'active');
    const pending = await left(at, 'active');
    await moveJob(h, w.companyId, pending.jobId, 'pending_closure', w.ceo.userId);
    await left(at, 'active', 0);
    await left(at, 'draft');
    for (const to of ['closed', 'cancelled'] as const) {
      const gone = await left(at, to === 'closed' ? 'active' : 'scheduled');
      if (to === 'closed') await moveJob(h, w.companyId, gone.jobId, 'pending_closure', w.ceo.userId);
      await moveJob(h, w.companyId, gone.jobId, to, w.ceo.userId);
    }
    // Past its end: removed 100 hours ago with 72 hours.
    const old = await job(h, w, { status: 'active', workers: [w.worker2.userId] });
    const oldOne = await seedAssignment(h, w.companyId, old.jobId, w.worker1.userId, w.ceo.userId, { assignedAt: await msIso(h, -500_000) });
    await h.ownerQuery(
      `UPDATE operational.job_assignments SET removed_at = now() - interval '100 hours', items_until = now() - interval '28 hours', removed_by = $2 WHERE assignment_id = $1`,
      [oldOne, w.ceo.userId],
    );
    // Assigned again: no longer a grace job.
    const back = await left(at, 'active');
    await seedAssignment(h, w.companyId, back.jobId, w.worker1.userId, w.ceo.userId);
    // The latest removal counts, not the longest.
    const cut = await left(at, 'active', 30);
    await remove(at, cut.jobId, await seedAssignment(h, w.companyId, cut.jobId, w.worker1.userId, w.ceo.userId), 0);
    const renewed = await left(at, 'active', 0);
    const again = await seedAssignment(h, w.companyId, renewed.jobId, w.worker1.userId, w.ceo.userId);
    await remove(at, renewed.jobId, again, 1);
    // Another worker's removal.
    const theirs = await twoOn(at, 'active');
    await remove(at, theirs.jobId, theirs.assignments[1]!);

    const found = await listed(at);
    expect(found.map((r) => r.jobId).sort()).toEqual([scheduled, active, pending, renewed].map((j) => j.jobId).sort());
    for (const row of found) {
      expect(Object.keys(row).sort()).toEqual(['itemsUntil', 'jobId', 'title']);
      const truth = (await h.ownerQuery<{ title: string; items_until: Date }>(
        `SELECT j.title, a.items_until FROM operational.jobs j JOIN operational.job_assignments a USING (company_id, job_id)
          WHERE j.job_id = $1 AND a.worker_id = $2 ORDER BY a.removed_at DESC LIMIT 1`,
        [row.jobId, w.worker1.userId],
      )).rows[0]!;
      expect(row).toEqual({ jobId: row.jobId, title: truth.title, itemsUntil: truth.items_until.toISOString() });
    }
  });

  it('G3-194: company B\'s removed worker sees their own grace job and none of A\'s, and A\'s none of B\'s', async () => {
    const a = await rows.fresh();
    const b = await rows.fresh();
    const inA = await left(a, 'active');
    const inB = await left(b, 'active');
    expect((await listed(a)).map((r) => r.jobId)).toEqual([inA.jobId]);
    expect((await listed(b)).map((r) => r.jobId)).toEqual([inB.jobId]);
  });

  it('G3-194: earliest end first, page by page; a manager is refused', async () => {
    const at = await rows.fresh();
    const made: string[] = [];
    for (const days of [9, 1, 5]) made.push((await left(at, 'active', days)).jobId);
    const order = [made[1], made[2], made[0]];
    for (const limit of [1, 2, 100]) {
      expect((await everyRow(at.g, LIST, at.w.tokens.worker1, limit)).map((r) => r.jobId)).toEqual(order);
    }
    for (const token of [at.w.tokens.pm1, at.w.tokens.ceo]) refused(await call(at.g, 'get', LIST, token), 'FORBIDDEN');
  });
});
