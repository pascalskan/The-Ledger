/**
 * Who may read and write milestones and deliverables, ids that are not theirs, and what changes while a command waits.
 * Spec: docs/backend/phases/PHASE-3-operational.md 4.3, 4.10, 4.11, 5 (common rules), 5.6, G3-12, 16, 19, 22, 26.
 * Every race waits on a count of lock waiters, never on time.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, LOCK_USER } from '../../support/phase2/seed.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { seedClient, seedSite } from '../../support/phase3/part-1.ts';
import { seedJob } from '../../support/phase3/part-2.ts';
import { seedUser } from '../../support/users.ts';
import { tokenOf } from '../../support/phase3/api.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import { addUser, data, refused } from '../../support/phase3/api-2.ts';
import { bench34, BOTH, callRoute, itemBody, itemRow, items, ROUTES_34, seedItem, type ItemList } from '../../support/phase3/items.ts';
import { jobFor, mark } from '../../support/phase3/shifts.ts';

const rows = bench34();

/** Every item row of the job, whole. */
const rowsOfJob = async (at: { h: Awaited<ReturnType<typeof rows.fresh>>['h'] }, list: ItemList, jobId: string) =>
  (await at.h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM operational.${list.table} t WHERE job_id = $1 ORDER BY 1`, [jobId])).rows.map((r) => r.row);
const WRITES = ROUTES_34.filter((r) => r.kind !== 'list').map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const);
const HOLD_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';
const holdItem = (list: ItemList) => `SELECT 1 FROM operational.${list.table} WHERE ${list.column} = $1 FOR NO KEY UPDATE`;

async function scene(status: 'scheduled' | 'active' | 'pending_closure' = 'active') {
  const at = await rows.fresh();
  const { jobId } = await jobFor(at.h, at.w, { status });
  return { ...at, jobId };
}

/** An item of each list on the job. */
async function itemOn(at: Awaited<ReturnType<typeof scene>>, list: ItemList, jobId = at.jobId, removedBy?: string) {
  return seedItem(at.h, list, at.w.companyId, jobId, at.w.pm1.userId, removedBy ? { removedBy } : {});
}

describe('G3-12, 16 who may read and write', () => {
  it('G3-12: without a session every item route is 401', async () => {
    const at = await scene();
    for (const r of ROUTES_34) {
      const path = r.path.replace(':jobId', at.jobId).replace(':itemId', randomUUID());
      expect([r.path, (await call(at.g, r.method, path, undefined, r.method === 'get' ? undefined : {})).status]).toEqual([r.path, 401]);
    }
  });

  it.each(BOTH)('G3-16: P2 reads the %ss of P1’s job and is 403 on every write, no-ops and removed ones included', async (_name, list) => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const id = await itemOn(at, list);
    const gone = await itemOn(at, list, jobId, w.pm1.userId);
    expect(data(await items.list(g, w.tokens.pm2, list, jobId)).map((r: any) => r[list.idField])).toEqual([id, gone].sort());
    await unchanged(h, [w.companyId], async () => {
      refused(await items.create(g, w.tokens.pm2, list, jobId, itemBody(list)), 'FORBIDDEN');
      for (const [item, body] of [[id, { title: 'Gate other' }], [id, {}], [id, { title: 'Gate seeded item' }], [gone, { title: 'Gate other' }], [gone, {}]] as const) {
        refused(await items.update(g, w.tokens.pm2, list, jobId, item, body), 'FORBIDDEN', JSON.stringify(body));
      }
      refused(await items.remove(g, w.tokens.pm2, list, jobId, id), 'FORBIDDEN');
      refused(await items.remove(g, w.tokens.pm2, list, jobId, gone), 'FORBIDDEN', 'already removed');
      // The right is told before the child: an id that is not there.
      refused(await items.update(g, w.tokens.pm2, list, jobId, randomUUID(), { title: 'x' }), 'FORBIDDEN', 'unknown child');
    });
  });

  it.each(BOTH)('G3-12: the %s right is the job’s manager, not the site’s; the new manager has it and the old one does not', async (_name, list) => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const id = await itemOn(at, list);
    // PM1 keeps the site.
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.pm2.userId]);
    await unchanged(h, [w.companyId], async () => {
      refused(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list)), 'FORBIDDEN');
      refused(await items.update(g, w.tokens.pm1, list, jobId, id, { title: 'x' }), 'FORBIDDEN');
      refused(await items.remove(g, w.tokens.pm1, list, jobId, id), 'FORBIDDEN');
    });
    data(await items.create(g, w.tokens.pm2, list, jobId, itemBody(list)), 201);
    data(await items.update(g, w.tokens.pm2, list, jobId, id, { title: 'Gate new manager' }));
    data(await items.remove(g, w.tokens.pm2, list, jobId, id));
  });
});

describe('G3-12 a worker on the job', () => {
  it('G3-12: a worker assigned to the job is 403 on all eight routes with real ids, writes nothing, and no statement names `operational`', async () => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const assigned = await h.ownerQuery('SELECT 1 FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2 AND removed_at IS NULL', [jobId, w.worker1.userId]);
    expect(assigned.rows).toHaveLength(1);
    const ids = new Map<string, string>();
    for (const r of ROUTES_34) ids.set(r.path, await itemOn(at, r.list));
    const named = /\boperational"?\s*\./i;
    await unchanged(h, [w.companyId], async () => {
      const spy = spyOnStatements();
      let answers;
      try {
        answers = [];
        for (const r of ROUTES_34) answers.push(await callRoute(g, w.tokens.worker1, r, jobId, ids.get(r.path)!));
        expect(spy.statements.length).toBeGreaterThan(0);
        expect(spy.statements.filter((s) => named.test(s.text)).map((s) => s.text)).toEqual([]);
        // Control: the spy sees the schema named when a CEO reads.
        data(await items.list(g, w.tokens.ceo, ROUTES_34[0]!.list, jobId));
        expect(spy.statements.some((s) => named.test(s.text))).toBe(true);
      } finally {
        spy.restore();
      }
      expect(answers).toHaveLength(8);
      for (const answer of answers) refused(answer, 'FORBIDDEN');
    });
  });
});

describe('G3-12 the role is judged before what was sent', () => {
  it('G3-12: a worker is 403, never 400, with a bad query, body or id on any of the eight routes', async () => {
    const at = await scene();
    const { g, w, jobId } = at;
    const answers: unknown[] = [];
    for (const r of ROUTES_34) {
      const good = r.path.replace(':jobId', jobId).replace(':itemId', randomUUID());
      const bad = r.path.replace(':jobId', 'gate').replace(':itemId', 'gate');
      for (const path of [`${good}?x=1`, good, bad]) {
        const res = await call(g, r.method, path, w.tokens.worker1, r.method === 'get' ? undefined : { gate: 1 });
        answers.push([r.method, r.path, res.status]);
      }
    }
    expect(answers).toHaveLength(24);
    expect(answers.filter((a) => (a as unknown[])[2] !== 403)).toEqual([]);
  });
});

describe('G3-19, 26 ids that are not under this job or not in this company', () => {
  it.each(BOTH)('G3-19: a %s of another job, an unknown one, or one of the other list is 404 under this job and writes nothing', async (_name, list) => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const other = await jobFor(h, w);
    const second = BOTH.find(([, l]) => l !== list)![1];
    const theirs = await itemOn(at, list, other.jobId);
    const gone = await itemOn(at, list, other.jobId, w.pm1.userId);
    const ofOther = await itemOn(at, second);
    await unchanged(h, [w.companyId], async () => {
      for (const id of [theirs, gone, ofOther, randomUUID()]) {
        for (const token of [w.tokens.pm1, w.tokens.ceo]) {
          refused(await items.update(g, token, list, jobId, id, { title: 'x' }), 'NOT_FOUND');
          refused(await items.update(g, token, list, jobId, id, {}), 'NOT_FOUND');
          refused(await items.remove(g, token, list, jobId, id), 'NOT_FOUND');
        }
      }
      refused(await items.create(g, w.tokens.ceo, list, randomUUID(), itemBody(list)), 'NOT_FOUND');
      refused(await items.update(g, w.tokens.ceo, list, randomUUID(), theirs, { title: 'x' }), 'NOT_FOUND');
      refused(await items.remove(g, w.tokens.ceo, list, randomUUID(), theirs), 'NOT_FOUND');
    });
    expect(data(await items.list(g, w.tokens.pm1, list, jobId))).toEqual([]);
  });

  it.each(BOTH)('G3-26: another company’s job or %s is 404 on every route, and its row is untouched', async (_name, list) => {
    const a = await scene();
    const b = await scene();
    const id = await itemOn(a, list);
    const own = await itemOn(b, list);
    await unchanged(a.h, [a.w.companyId, b.w.companyId], async () => {
      for (const token of [b.w.tokens.ceo, b.w.tokens.pm1]) {
        refused(await items.list(b.g, token, list, a.jobId), 'NOT_FOUND');
        refused(await items.create(b.g, token, list, a.jobId, itemBody(list)), 'NOT_FOUND');
        refused(await items.update(b.g, token, list, a.jobId, id, { title: 'x' }), 'NOT_FOUND');
        refused(await items.remove(b.g, token, list, a.jobId, id), 'NOT_FOUND');
        refused(await items.update(b.g, token, list, b.jobId, id, { title: 'x' }), 'NOT_FOUND');
        refused(await items.remove(b.g, token, list, b.jobId, id), 'NOT_FOUND');
      }
    });
    expect(data(await items.list(b.g, b.w.tokens.pm1, list, b.jobId)).map((r: any) => r[list.idField])).toEqual([own]);
  });
});

describe('G3-26 the demo company and a real one', () => {
  it.each(BOTH)('G3-26: neither reads nor writes the other’s %ss', async (_name, list) => {
    const real = await scene();
    const { h, g, w } = real;
    const companyId = h.ids.companyD;
    const ceo = await seedUser(h, { companyId, role: 'ceo' });
    const pm = await seedUser(h, { companyId, role: 'pm' });
    const clientId = await seedClient(h, companyId, ceo.userId);
    const siteId = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm.userId });
    const jobId = await seedJob(h, companyId, { siteId, clientId, createdBy: ceo.userId, assignedPmId: pm.userId, status: 'active' });
    const theirs = await seedItem(h, list, companyId, jobId, ceo.userId);
    const demo = await tokenOf(g, ceo);
    const ours = await itemOn(real, list);
    await unchanged(h, [w.companyId, companyId], async () => {
      for (const [token, job, id] of [[demo, real.jobId, ours], [w.tokens.ceo, jobId, theirs]] as const) {
        refused(await items.list(g, token, list, job), 'NOT_FOUND');
        refused(await items.create(g, token, list, job, itemBody(list)), 'NOT_FOUND');
        refused(await items.update(g, token, list, job, id, { title: 'x' }), 'NOT_FOUND');
        refused(await items.remove(g, token, list, job, id), 'NOT_FOUND');
      }
    });
    expect(data(await items.list(g, demo, list, jobId)).map((r: any) => r[list.idField])).toContain(theirs);
  });
});

describe('G3-83 an item write and the job’s lock', () => {
  it.each(WRITES)('G3-83: %s does not wait for another holder of the job’s SHARE lock', async (_name, r) => {
    const at = await scene();
    const id = await itemOn(at, r.list);
    const hold = await holdThenCommit(at.h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR SHARE', [at.jobId]);
    let status: number | undefined;
    let waited = false;
    let answer;
    try {
      answer = send(callRoute(at.g, at.w.tokens.pm1, r, at.jobId, id));
      void answer.then((res) => { status = res.status; });
      // Ends at the answer or at the first lock waiter, whichever comes: nothing is timed.
      while (status === undefined && !waited) {
        const found = await at.h.ownerQuery<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        waited = found.rows[0]!.n > 0;
      }
    } finally {
      await hold.release();
    }
    await answer;
    expect([waited, status]).toEqual([false, r.kind === 'create' ? 201 : 200]);
  });
});

describe('G3-22 what changes while a write waits', () => {
  /** P1's write on an item of an active job, ready to be sent. */
  async function ready(name: string) {
    const [, r] = WRITES.find(([n]) => n === name)!;
    const at = await scene();
    const id = await itemOn(at, r.list);
    return { ...at, r, id, send: () => send(callRoute(at.g, at.w.tokens.pm1, r, at.jobId, id)) };
  }

  it.each(WRITES)('G3-22: %s: the job given to another manager while it waits for the job is 403 and writes nothing', async (name) => {
    const at = await ready(name);
    const trail = await mark(at.h, at.w.companyId);
    const before = await rowsOfJob(at, at.r.list, at.jobId);
    const hold = await holdThenCommit(at.h, HOLD_JOB, [at.jobId]);
    let answer;
    try {
      answer = at.send();
      await waitForLockWaiters(at.h, 1);
      await hold.commit(['UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [at.jobId, at.w.pm2.userId]]);
    } finally {
      await hold.release();
    }
    refused(await answer, 'FORBIDDEN', name);
    expect(await trail.audit()).toEqual([]);
    expect(await rowsOfJob(at, at.r.list, at.jobId)).toEqual(before);
  });

  describe.each(['demoted', 'deactivated'])('the actor is %s while it waits for the actor’s row', (change) => {
    it.each(WRITES)('G3-22: %s is 403 and writes nothing', async (name) => {
      const at = await ready(name);
      const hold = await holdThenCommit(at.h, LOCK_USER, [at.w.pm1.userId]);
      await unchanged(at.h, [at.w.companyId], async () => {
        let answer;
        try {
          answer = at.send();
          await waitForLockWaiters(at.h, 1);
          await hold.commit(
            change === 'demoted'
              ? ['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [at.w.pm1.userId, 'worker']]
              : [`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [at.w.pm1.userId]],
          );
        } finally {
          await hold.release();
        }
        refused(await answer, 'FORBIDDEN', name);
      });
    });
  });

  it.each(BOTH)('G3-22: a %s changed by another while the edit waits: the entry holds the value the edit found', async (_name, list) => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const id = await itemOn(at, list);
    const trail = await mark(h, w.companyId);
    const hold = await holdThenCommit(h, holdItem(list), [id]);
    let answer;
    try {
      answer = send(items.update(g, w.tokens.pm1, list, jobId, id, { status: list.statuses.at(-1) }));
      await waitForLockWaiters(h, 1);
      await hold.commit([`UPDATE operational.${list.table} SET status = $2 WHERE ${list.column} = $1`, [id, list.statuses[1]]]);
    } finally {
      await hold.release();
    }
    data(await answer);
    expect((await trail.audit()).map((e) => e.previous_value)).toEqual([{ status: list.statuses[1] }]);
  });

  it.each(BOTH)('G3-22: a %s removed while its edit waits is not edited; while its removal waits it is not removed twice', async (_name, list) => {
    for (const kind of ['edit', 'remove'] as const) {
      const at = await scene();
      const { h, g, w, jobId } = at;
      const id = await itemOn(at, list);
      const trail = await mark(h, w.companyId);
      const hold = await holdThenCommit(h, holdItem(list), [id]);
      let answer;
      try {
        answer = send(kind === 'edit' ? items.update(g, w.tokens.pm1, list, jobId, id, { title: 'Gate late' }) : items.remove(g, w.tokens.pm1, list, jobId, id));
        await waitForLockWaiters(h, 1);
        await hold.commit([`UPDATE operational.${list.table} SET removed_at = now(), removed_by = $2 WHERE ${list.column} = $1`, [id, w.ceo.userId]]);
      } finally {
        await hold.release();
      }
      if (kind === 'edit') refused(await answer, 'INVALID_TRANSITION');
      else data(await answer);
      const row = (await itemRow(h, list, w.companyId, id))!;
      expect([row.title, row.removed_by]).toEqual(['Gate seeded item', w.ceo.userId]);
      expect(await trail.audit()).toEqual([]);
    }
  });

  it.each(BOTH)('G3-22: two people remove one %s at once: both answer 200, one entry, the first remover kept', async (_name, list) => {
    const at = await scene();
    const { h, g, w, jobId } = at;
    const id = await itemOn(at, list);
    const trail = await mark(h, w.companyId);
    const hold = await holdThenCommit(h, holdItem(list), [id]);
    let both;
    try {
      const first = send(items.remove(g, w.tokens.pm1, list, jobId, id));
      await waitForLockWaiters(h, 1);
      const second = send(items.remove(g, w.tokens.ceo, list, jobId, id));
      both = Promise.all([first, second]);
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const views = (await both).map((r) => data(r));
    expect(views[0]).toEqual(views[1]);
    expect((await itemRow(h, list, w.companyId, id))!.removed_by).toBe(w.pm1.userId);
    expect((await trail.audit()).map((e) => e.actor_id)).toEqual([w.pm1.userId]);
  });
});

describe('G3-22 a CEO who manages the job is made a PM while a write waits', () => {
  // The right of a PM would still pass, so only the changed role can refuse them (5, step 3).
  it.each(WRITES)('G3-22: %s by that CEO is 403 and writes nothing', async (_name, r) => {
    const at = await scene();
    const { user, token } = await addUser(at.h, at.g, at.w.companyId, 'ceo');
    const id = await itemOn(at, r.list);
    await at.h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [at.jobId, user.userId]);
    const hold = await holdThenCommit(at.h, LOCK_GUARD_AND_USER, [user.userId]);
    await unchanged(at.h, [at.w.companyId], async () => {
      let answer;
      try {
        answer = send(callRoute(at.g, token, r, at.jobId, id));
        await waitForLockWaiters(at.h, 1);
        await hold.commit(['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [user.userId, 'pm']]);
      } finally {
        await hold.release();
      }
      refused(await answer, 'FORBIDDEN', r.path);
    });
  });
});

describe('G3-22 against a cancel and a closure, two different people', () => {
  const ENDS = [
    { name: 'a cancel', status: 'scheduled', ends: 'cancelled', path: (id: string) => `/jobs/${id}/cancel`, body: { reason: 'Gate' } },
    { name: 'a closure', status: 'pending_closure', ends: 'closed', path: (id: string) => `/__close/${id}`, body: {} },
  ] as const;

  describe.each(ENDS)('$name', (end) => {
    it.each(WRITES)('G3-22: first, then %s is JOB_NOT_OPEN and writes nothing', async (_name, r) => {
      const at = await scene(end.status);
      const id = await itemOn(at, r.list);
      const before = await rowsOfJob(at, r.list, at.jobId);
      const trail = await mark(at.h, at.w.companyId);
      const hold = await holdThenCommit(at.h, HOLD_JOB, [at.jobId]);
      let both;
      try {
        const first = send(call(at.g, 'post', end.path(at.jobId), at.w.tokens.ceo, end.body));
        await waitForLockWaiters(at.h, 1);
        const second = send(callRoute(at.g, at.w.tokens.pm1, r, at.jobId, id));
        both = Promise.all([first, second]);
        await waitForLockWaiters(at.h, 2);
      } finally {
        await hold.release();
      }
      const [ended, written] = await both;
      expect(ended.status).toBe(200);
      refused(written, 'JOB_NOT_OPEN');
      expect(await rowsOfJob(at, r.list, at.jobId)).toEqual(before);
      expect((await trail.audit()).map((e) => e.entry_type)).not.toContain(r.list.type);
    });

    it.each(WRITES)('G3-22: after %s, which is kept, and it goes through', async (_name, r) => {
      const at = await scene(end.status);
      const id = await itemOn(at, r.list);
      const trail = await mark(at.h, at.w.companyId);
      const hold = await holdThenCommit(at.h, HOLD_JOB, [at.jobId]);
      let both;
      try {
        const first = send(callRoute(at.g, at.w.tokens.pm1, r, at.jobId, id));
        await waitForLockWaiters(at.h, 1);
        const second = send(call(at.g, 'post', end.path(at.jobId), at.w.tokens.ceo, end.body));
        both = Promise.all([first, second]);
        await waitForLockWaiters(at.h, 2);
      } finally {
        await hold.release();
      }
      const [written, ended] = await both;
      expect([written.status, ended.status]).toEqual([r.kind === 'create' ? 201 : 200, 200]);
      const job = await at.h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [at.jobId]);
      expect(job.rows[0]!.status).toBe(end.ends);
      expect((await trail.audit()).filter((e) => e.entry_type === r.list.type)).toHaveLength(1);
      expect(await rowsOfJob(at, r.list, at.jobId)).toHaveLength(r.kind === 'create' ? 2 : 1);
      const row = (await itemRow(at.h, r.list, at.w.companyId, id))!;
      expect([row.title, row.removed_by]).toEqual([r.kind === 'update' ? 'Gate changed title' : 'Gate seeded item', r.kind === 'remove' ? at.w.pm1.userId : null]);
    });
  });
});
