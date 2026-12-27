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
