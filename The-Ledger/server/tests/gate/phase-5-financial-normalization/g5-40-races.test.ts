/**
 * Phase 5 gate, part 5.4: two at once, a write that fails, authority that changes under a command, and requests that
 * wait when a job closes (spec 9.5: G5-40, 41, 62, 77; 4.3, 4.13, 4.16). Races are held on a lock, never left to
 * chance.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { cancel, close, itemsOf, refusedWith, sorted } from '../../support/phase4/closure.ts';
import { realModules } from '../../support/phase4/intake.ts';
import type { Bench } from '../../support/phase4/review.ts';
import { company5, failingInsert, gate5, type Gate5 } from '../../support/phase5/app.ts';
import { approve, approvedRequest, ask, askBody, asked, reject } from '../../support/phase5/corrections.ts';
import { approvedCost } from '../../support/phase5/figures.ts';
import { untouched5, written } from '../../support/phase5/g4.ts';
import type { World } from '../../support/phase5/world.ts';

let h: Harness;
let g: Gate5;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

const app = () => g as unknown as Bench;
const costOn = async (w: World, token: string, amount: string, jobId?: string) => (await approvedCost(h, g, w, token, { amount, jobId })).entry;
const count = async (table: 'correction_requests' | 'correction_records', companyId: string) =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM financial.${table} WHERE company_id = $1`, [companyId])).rows[0]!.n;

/**
 * Both requests, of two different people (one person's would queue on the user's row and never reach the record),
 * sent and seen waiting for the record's row, one after the other, then let go. The row is held `FOR NO KEY UPDATE`:
 * a command that does not take it goes past (a foreign key's lock does), and the wait is never seen. Of a decision,
 * `requestId` is given: the record is locked before the request (4.13, 9a before 9b), so while the first waits the
 * request's row is still free.
 */
async function behindRecord(recordId: string, first: () => any, second: () => any, requestId?: string): Promise<[any, any]> {
  const held = await holdRowLock(h, 'SELECT 1 FROM financial.records WHERE record_id = $1 FOR NO KEY UPDATE', [recordId]);
  try {
    const one = start(first());
    await waitForLockWaiters(h, 1);
    if (requestId !== undefined) {
      await h.ownerQuery('SELECT 1 FROM financial.correction_requests WHERE request_id = $1 FOR UPDATE NOWAIT', [requestId]);
    }
    const two = start(second());
    await waitForLockWaiters(h, 2);
    await held.release();
    return (await Promise.all([one, two])) as [any, any];
  } finally {
    await held.release();
  }
}

describe('G5-40 two at once on one record', () => {
  it('G5-40: two requests: one waits, the other is CORRECTION_PENDING', async () => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '40.00');
    const [a, b] = [await askBody(g, t.c1, id, { amount: '30.00' }), await askBody(g, t.p1, id, 'void')];
    const [first, second] = await behindRecord(id, () => ask(g, t.c1, id, a), () => ask(g, t.p1, id, b));
    expect([first.status, second.status, second.body.error?.code]).toEqual([201, 409, 'CORRECTION_PENDING']);
    expect(await count('correction_requests', w.companyId)).toBe(1);
  });

  it('G5-40: approve against approve: one correction, the other the stored answer (4.14)', async () => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '40.00');
    const { requestId } = await asked(g, t.p1, id, { amount: '30.00' });
    const [first, second] = await behindRecord(id, () => approve(g, t.c1, requestId), () => approve(g, t.c2, requestId), requestId);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body.data.correction).toEqual(first.body.data.correction);
    expect(await count('correction_records', w.companyId)).toBe(1);
  });

  it.each(['approve', 'reject'] as const)('G5-40: approve against reject, %s first: the other is ALREADY_DECIDED', async (one) => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '40.00');
    const { requestId } = await asked(g, t.p1, id, { amount: '30.00' });
    const acts = { approve: () => approve(g, t.c1, requestId), reject: () => reject(g, t.c2, requestId) };
    const [first, second] = await behindRecord(id, acts[one], acts[one === 'approve' ? 'reject' : 'approve'], requestId);
    expect([first.status, second.status, second.body.error?.code]).toEqual([200, 409, 'ALREADY_DECIDED']);
    expect(await count('correction_records', w.companyId)).toBe(one === 'approve' ? 1 : 0);
  });
});

describe('G5-41 a write that fails changes nothing', () => {
  it.each(['audit.audit_entries', 'intelligence.event_outbox', 'financial.correction_records'])(
    'G5-41: %s refuses the insert: 500, nothing changed, the request still waits', async (table) => {
      const { w, t } = await company5(h);
      const id = await costOn(w, t.c1, '40.00');
      const { requestId } = await asked(g, t.p1, id, { amount: '30.00' });
      await untouched5(h, w.companyId, async () => {
        const restore = await failingInsert(h, table);
        try {
          expect((await approve(g, t.c1, requestId)).status).toBe(500);
        } finally {
          await restore();
        }
      });
      await approvedRequest(g, t.c1, requestId);
    });

  it.each(['audit.audit_entries', 'intelligence.event_outbox'])('G5-41: %s refuses the insert of a request and of a rejection: nothing changed', async (table) => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '40.00');
    const body = await askBody(g, t.p1, id, 'void');
    const failing = async (act: () => any) =>
      untouched5(h, w.companyId, async () => {
        const restore = await failingInsert(h, table);
        try {
          expect((await act()).status).toBe(500);
        } finally {
          await restore();
        }
      });
    await failing(() => ask(g, t.p1, id, body));
    const { requestId } = await asked(g, t.p1, id, 'void');
    // A rejection records no event of its own only if the table says so (7): it must either fail whole or succeed whole.
    await failing(() => reject(g, t.c1, requestId));
  });
});

describe('G5-62 authority taken away while the command waits for the user', () => {
  const user = (userId: string) => ({
    demote: (role: string): [string, unknown[]] => ['UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [userId, role]],
    deactivate: (): [string, unknown[]] => [`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [userId]],
  });
  /** Sends `act`, held behind the actor's row, changes the actor, and lets it go on: 403 with nothing written. */
  async function taken(companyId: string, userId: string, change: [string, unknown[]], act: () => any) {
    const before = await written(h, companyId);
    const held = await holdThenCommit(h, LOCK_GUARD_AND_USER, [userId]);
    let res: any;
    try {
      const sent = start(act());
      await waitForLockWaiters(h, 1);
      await held.commit(change);
      res = await sent;
    } finally {
      await held.release();
    }
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    const after = (await written(h, companyId)) as Record<string, unknown>;
    const same = before as Record<string, unknown>;
    for (const part of ['requests', 'corrections', 'status', 'audit', 'events']) expect([part, after[part]]).toEqual([part, same[part]]);
  }

  it.each(['approve', 'reject'] as const)('G5-62: %s by a CEO demoted to manager, and by one deactivated', async (act) => {
    for (const how of ['demote', 'deactivate'] as const) {
      const { w, t } = await company5(h);
      const id = await costOn(w, t.c2, '40.00');
      const { requestId } = await asked(g, t.p1, id, { amount: '30.00' });
      const change = how === 'demote' ? user(w.ceo.userId).demote('pm') : user(w.ceo.userId).deactivate();
      await taken(w.companyId, w.ceo.userId, change, () => (act === 'approve' ? approve(g, t.c1, requestId) : reject(g, t.c1, requestId)));
    }
  });

  it('G5-62: a request by a manager demoted to worker, and by one deactivated', async () => {
    for (const how of ['demote', 'deactivate'] as const) {
      const { w, t } = await company5(h);
      const id = await costOn(w, t.c1, '40.00');
      const body = await askBody(g, t.p1, id, 'void');
      const change = how === 'demote' ? user(w.pm1.userId).demote('worker') : user(w.pm1.userId).deactivate();
      await taken(w.companyId, w.pm1.userId, change, () => ask(g, t.p1, id, body));
    }
  });
});

// ---------------------------------------------------------------------------
// G5-77
// ---------------------------------------------------------------------------

const waitingOn = async (w: World, jobId: string) => {
  await moveJob(h, w.companyId, jobId, 'pending_closure', w.ceo.userId);
};
const jobStatus = async (jobId: string) =>
  (await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status;

describe('G5-77 requests that wait when a job closes (D-39)', () => {
  it('G5-77: exactly this job’s waiting requests block it; named they do not, stay waiting and are decided on the closed job', async () => {
    const { w, t } = await company5(h);
    const other = await company5(h);
    const r1 = await asked(g, t.p1, await costOn(w, t.c1, '11.00'), 'void');
    const r2 = await asked(g, t.c1, await costOn(w, t.c1, '12.00'), 'void');
    const done = await asked(g, t.p1, await costOn(w, t.c1, '13.00'), 'void');
    await approvedRequest(g, t.c1, done.requestId);
    await asked(g, t.p2, await costOn(w, t.c1, '14.00', w.j2), 'void');
    await asked(g, other.t.p1, await costOn(other.w, other.t.c1, '15.00'), 'void');
    await waitingOn(w, w.j1);
    const blocked = async (acknowledged: ReturnType<typeof itemsOf>, ids: string[]) => {
      let details: any;
      await untouched5(h, w.companyId, async () => {
        details = refusedWith(await close(app(), t.c1, w.j1, { acknowledged }), 'UNFINISHED_ITEMS');
      });
      expect(sorted(details.unfinished ?? details.items)).toEqual(sorted(itemsOf('correction_request', ...ids)));
    };
    await blocked([], [r1.requestId, r2.requestId]);
    await blocked(itemsOf('correction_request', r1.requestId), [r1.requestId, r2.requestId]);
    expect((await reject(g, t.c2, r2.requestId)).status).toBe(200);
    const res = await close(app(), t.c1, w.j1, { acknowledged: itemsOf('correction_request', r1.requestId, r2.requestId) });
    expect([res.status, res.body.data]).toEqual([200, { outcome: 'closed' }]);
    const closed = (await h.ownerQuery<{ v: string }>(
      `SELECT concat(new_value::text, metadata::text) AS v FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'job_closed'`, [w.companyId])).rows;
    expect([closed.length, closed[0]!.v.includes(r1.requestId)]).toEqual([1, true]);
    await approvedRequest(g, t.c2, r1.requestId);
  });

  it('G5-77: cancelling asks nothing of a waiting request', async () => {
    const { w, t } = await company5(h);
    const { requestId } = await asked(g, t.p1, await costOn(w, t.c1, '11.00'), 'void');
    const res = await cancel(app(), t.c1, w.j1);
    expect([res.status, res.body.error?.code]).toEqual([200, undefined]);
    expect(await jobStatus(w.j1)).toBe('cancelled');
    await approvedRequest(g, t.c1, requestId);
  });

  it('G5-77: a request held before its commit: the closing waits and lists it', async () => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '11.00');
    await waitingOn(w, w.j1);
    const body = await askBody(g, t.p1, id, 'void');
    const held = await holdRowLock(h, 'SELECT 1 FROM financial.records WHERE record_id = $1 FOR UPDATE', [id]);
    let answers: [any, any];
    try {
      const request = start(ask(g, t.p1, id, body));
      await waitForLockWaiters(h, 1);
      const closing = start(close(app(), t.c1, w.j1, { acknowledged: [] }));
      await waitForLockWaiters(h, 2);
      await held.release();
      answers = (await Promise.all([request, closing])) as [any, any];
    } finally {
      await held.release();
    }
    expect(answers[0].status).toBe(201);
    const details = refusedWith(answers[1], 'UNFINISHED_ITEMS');
    expect(sorted(details.unfinished ?? details.items)).toEqual(sorted(itemsOf('correction_request', body.requestId as string)));
  });

  it('G5-77: a request sent while the closing is held: accepted after it, on the closed job', async () => {
    const { w, t } = await company5(h);
    const id = await costOn(w, t.c1, '11.00');
    await waitingOn(w, w.j1);
    const body = await askBody(g, t.p1, id, 'void');
    // Held at its audit, after it has taken the job: the request waits for the job.
    const held = await holdRowLock(h, 'LOCK TABLE audit.audit_entries IN EXCLUSIVE MODE');
    let answers: [any, any];
    try {
      const closing = start(close(app(), t.c1, w.j1, { acknowledged: [] }));
      await waitForLockWaiters(h, 1);
      const request = start(ask(g, t.p1, id, body));
      await waitForLockWaiters(h, 2);
      // Stopped at the job, not further on at its audit: it has not reached the record.
      await h.ownerQuery('SELECT 1 FROM financial.records WHERE record_id = $1 FOR NO KEY UPDATE NOWAIT', [id]);
      await held.release();
      answers = (await Promise.all([closing, request])) as [any, any];
    } finally {
      await held.release();
    }
    expect([answers[0].status, answers[0].body.data, answers[1].status]).toEqual([200, { outcome: 'closed' }, 201]);
  });

  it('G5-77: start-up, asked to require the port with no module providing it, names it', async () => {
    const modules = await realModules({ requireUnfinishedCorrections: true, requireApprovalEffects: false });
    await expect(h.buildApp({ modules: modules })).rejects.toThrow(/review_centre\.unfinishedCorrections/);
  });
});
