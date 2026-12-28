/**
 * A PM's requests to the CEO: G3-147 to 154, 175, 176. Spec: docs/backend/phases/PHASE-3-operational.md 4.11, 4.13,
 * 5.8, 6, 9.9, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, addWorker, bench, data, job, keys, loss, newCancellation, refused, type Gate32, type World32,
} from '../../support/phase3/api-2.ts';
import type { Harness } from '../../support/harness.ts';
import { auditEntries, operationalState, seedWorkerProfile, seedWorkerRate } from '../../support/phase3/part-1.ts';
import {
  moveJob, removeAssignment, seedCancellationRequest, seedJobRate, seedRateRequest, type JobStatus,
} from '../../support/phase3/part-2.ts';

const rows = bench();
type Kind = 'normal' | 'special';

/** A PM of their own, a job of theirs with a new worker on it: no pending request of any other row is near. */
async function scene(status: JobStatus = 'scheduled') {
  const { h, g, w } = await rows.open();
  const pm = await addUser(h, g, w.companyId, 'pm');
  const worker = await addWorker(h, w, '8811.11');
  const rateId = (await h.ownerQuery<{ rate_id: string }>('SELECT rate_id FROM operational.worker_rates WHERE worker_id = $1', [worker.userId])).rows[0]!.rate_id;
  const made = await job(h, w, { assignedPmId: pm.user.userId, status, workers: [worker.userId] });
  return { h, g, w, pm, worker, rateId, jobId: made.jobId, assignmentId: made.assignments[0]! };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const ask = (s: Scene, more: Record<string, unknown> = {}) => ({
  requestId: randomUUID(), kind: 'normal', jobId: s.jobId, workerId: s.worker.userId, amount: '8822.22', ...more,
});
const askRate = (s: Scene, body: unknown, token = s.pm.token) => call(s.g, 'post', '/rate-requests', token, body);
const askCancel = (s: Scene, body: unknown, token = s.pm.token) => call(s.g, 'post', '/cancellation-requests', token, body);
const decide = (g: Gate32, token: string, table: 'rate-requests' | 'cancellation-requests', id: string, verb: string, body: unknown = {}) =>
  call(g, 'post', `/${table}/${id}/${verb}`, token, body);
const read = async (g: Gate32, token: string, table: 'rate-requests' | 'cancellation-requests', id: string) =>
  data(await call(g, 'get', `/${table}/${id}`, token));
/** Everything but the request tables. */
const others = async (h: Harness, w: World32) => {
  const state = await operationalState(h, w.companyId);
  const { rate_requests: _r, cancellation_requests: _c, ...rest } = state.rows;
  return rest;
};
const newest = async (table: 'worker_rates' | 'job_worker_rates', workerId: string) =>
  (await rows.harness().ownerQuery<Record<string, any>>(`SELECT * FROM operational.${table} WHERE worker_id = $1 ORDER BY seq DESC`, [workerId])).rows;

describe('G3-147 asking for a rate', () => {
  it('G3-147: a PM asks for a normal and a special rate, repeats, reuses and repeats a target; nothing else changes', async () => {
    const s = await scene();
    const before = await others(s.h, s.w);
    const normal = ask(s);
    const special = ask(s, { kind: 'special' });
    for (const body of [normal, special]) {
      const view = data(await askRate(s, body), 201);
      keys(view, 'rateRequest');
      expect(view).toMatchObject({ requestId: body.requestId, kind: body.kind, status: 'pending', amount: '8822.22', currency: 'GBP', blocker: null });
    }
    await unchanged(s.h, [s.w.companyId], async () => {
      expect(data(await askRate(s, normal)).requestId).toBe(normal.requestId);
      refused(await askRate(s, { ...normal, workerId: s.w.worker1.userId }), 'ID_IN_USE');
      refused(await askRate(s, ask(s)), 'REQUEST_PENDING');
      refused(await askRate(s, ask(s, { kind: 'special' })), 'REQUEST_PENDING');
    });
    expect(await others(s.h, s.w)).toEqual(before);
    expect((await auditEntries(s.h, s.w.companyId, { type: 'rate_requested', sourceObjectId: normal.requestId })).length).toBe(1);
  });

  it('G3-147: another PM\'s job 403, a closed job, an unassigned worker, one\'s own pay; a worker calls no request route', async () => {
    const s = await scene();
    const closed = await scene('closed');
    const bare = await addUser(s.h, s.g, s.w.companyId, 'pm');
    const empty = await job(s.h, s.w, { assignedPmId: bare.user.userId });
    await unchanged(s.h, [s.w.companyId], async () => {
      refused(await askRate(s, ask(s, { jobId: s.w.jobs.scheduled, workerId: s.w.worker1.userId })), 'FORBIDDEN');
      refused(await askRate(closed, ask(closed)), 'JOB_NOT_OPEN');
      refused(await askRate(s, ask(s, { workerId: s.w.worker2.userId })), 'NOT_ASSIGNED');
      refused(await askRate(s, ask(s, { workerId: randomUUID() })), 'NOT_FOUND');
      // Neither a profile nor an assignment: own pay is decided before either is looked at.
      refused(await askRate(s, ask(s, { jobId: empty.jobId, workerId: bare.user.userId }), bare.token), 'OWN_PAY');
      const id = s.w.rateRequestId;
      const cancellation = s.w.cancellationRequestId;
      for (const [method, path, body] of [
        ['get', '/rate-requests', undefined], ['get', `/rate-requests/${id}`, undefined], ['post', '/rate-requests', ask(s)],
        ['post', `/rate-requests/${id}/approve`, { normalRateId: s.w.rateId }], ['post', `/rate-requests/${id}/decline`, {}],
        ['post', `/rate-requests/${id}/withdraw`, {}], ['get', '/cancellation-requests', undefined],
        ['get', `/cancellation-requests/${cancellation}`, undefined], ['post', '/cancellation-requests', newCancellation(s.jobId)],
        ['post', `/cancellation-requests/${cancellation}/approve`, {}], ['post', `/cancellation-requests/${cancellation}/decline`, {}],
        ['post', `/cancellation-requests/${cancellation}/withdraw`, {}],
      ] as const) {
        refused(await call(s.g, method, path, s.w.tokens.worker1, body), 'FORBIDDEN', path);
      }
    });
  });
});

describe('G3-148 an answer to a PM tells nothing about a rate', () => {
  it.each<Kind>(['normal', 'special'])('G3-148: a %s rate asked at the figure in force and at another reads the same', async (kind) => {
    const seen: string[][] = [];
    for (const amount of [kind === 'normal' ? '8811.11' : '8833.33', '8844.44']) {
      const s = await scene();
      if (kind === 'special') await seedJobRate(s.h, s.w.companyId, s.jobId, s.worker.userId, s.w.ceo.userId, '8833.33');
      const body = ask(s, { kind, amount });
      const answers: unknown[] = [data(await askRate(s, body), 201), await read(s.g, s.pm.token, 'rate-requests', body.requestId)];
      data(
        await decide(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId, 'approve', {
          normalRateId: s.rateId,
          ...(kind === 'special'
            ? { specialRateRowId: (await newest('job_worker_rates', s.worker.userId))[0]!.job_rate_id }
            : {}),
        }),
      );
      answers.push(await read(s.g, s.pm.token, 'rate-requests', body.requestId));
      answers.push(data(await call(s.g, 'get', '/rate-requests', s.pm.token)));
      const text = JSON.stringify(answers);
      expect(text).not.toMatch(/normalRate|specialRate|"current"/);
      seen.push(
        [text.replaceAll(amount, 'ASKED').replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\d{4}-\d\d-\d\dT[\d:.]+Z|Gate \w+ [0-9a-f]{8}|MARKER-JOB-\w+/g, 'X')],
      );
    }
    expect(seen[0]).toEqual(seen[1]);
  });

  it('G3-148: another PM does not see the request; each lists their own and the CEO all, with what is in force', async () => {
    const s = await scene();
    const body = ask(s);
    data(await askRate(s, body), 201);
    refused(await call(s.g, 'get', `/rate-requests/${body.requestId}`, s.w.tokens.pm2), 'NOT_FOUND');
    const ids = async (token: string) => (data(await call(s.g, 'get', '/rate-requests?limit=100', token)) as any[]).map((r) => r.requestId);
    expect(await ids(s.pm.token)).toEqual([body.requestId]);
    expect(await ids(s.w.tokens.pm2)).not.toContain(body.requestId);
    expect(await ids(s.w.tokens.ceo)).toEqual(expect.arrayContaining([body.requestId, s.w.rateRequestId]));
    const view = await read(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId);
    keys(view, 'rateRequest', ['current']);
    expect(view.current).toEqual({ normalRateId: s.rateId, normalRate: '8811.11', specialRateRowId: null, specialRate: null });
  });
});

describe('G3-149 approving a rate', () => {
  const approve = async (kind: Kind, amount: string) => {
    const s = await scene();
    const body = ask(s, { kind, amount });
    data(await askRate(s, body), 201);
    const began = (await s.h.ownerQuery<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0]!.at;
    const view = data(
      await decide(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId, 'approve', {
        normalRateId: s.rateId,
        ...(kind === 'special' ? { specialRateRowId: null } : {}),
      }),
    );
    expect(view).toMatchObject({ status: 'approved', decidedBy: { userId: s.w.ceo.userId } });
    const link = (await s.h.ownerQuery<Record<string, any>>('SELECT rate_id, job_rate_id FROM operational.rate_requests WHERE request_id = $1', [body.requestId])).rows[0]!;
    const [approval] = await auditEntries(s.h, s.w.companyId, { type: 'rate_request_approved', sourceObjectId: body.requestId });
    return { s, body, began, link, approval: approval! };
  };

  it.each<Kind>(['normal', 'special'])('G3-149: a %s approval writes the rate as the CEO, then, and ties the two entries', async (kind) => {
    const { s, body, began, link, approval } = await approve(kind, '8822.22');
    const table = kind === 'normal' ? 'worker_rates' : 'job_worker_rates';
    const [row] = await newest(table, s.worker.userId);
    expect([row!.rate, row!.set_by]).toEqual(['8822.22', s.w.ceo.userId]);
    expect(row!.set_at.getTime()).toBeGreaterThanOrEqual(began.getTime());
    const rowId = kind === 'normal' ? row!.rate_id : row!.job_rate_id;
    expect(kind === 'normal' ? link.rate_id : link.job_rate_id).toBe(rowId);
    expect(approval.metadata[kind === 'normal' ? 'rateId' : 'jobRateId']).toBe(rowId);
    const type = kind === 'normal' ? 'worker_rate_changed' : 'job_assignment_rate_changed';
    const entries = (await auditEntries(s.h, s.w.companyId, { type })).filter((e) => e.metadata.rateRequestId === body.requestId);
    expect(entries.length).toBe(1);
    if (kind === 'special') expect((entries[0]!.new_value as Record<string, unknown>).workerId).toBe(s.worker.userId);
  });

  it('G3-149: an amount already in force writes no rate and links the row found', async () => {
    const { s, link } = await approve('normal', '8811.11');
    expect((await newest('worker_rates', s.worker.userId)).length).toBe(1);
    expect(link.rate_id).toBe(s.rateId);
  });

  it('G3-149: a special rate equal to the normal one still writes a special row', async () => {
    const { s } = await approve('special', '8811.11');
    expect((await newest('job_worker_rates', s.worker.userId)).map((r) => r.rate)).toEqual(['8811.11']);
  });
});

describe('G3-149 and 154 a change the CEO makes directly names no request', () => {
  it('G3-149: a rate, a special rate and a cancellation of the CEO\'s own, with requests pending, carry neither key', async () => {
    const s = await scene('active');
    const body = newCancellation(s.jobId);
    data(await askCancel(s, body), 201);
    data(await askRate(s, ask(s)), 201);
    data(await askRate(s, ask(s, { kind: 'special' })), 201);
    const t = s.w.tokens.ceo;
    // The amounts asked, so that only the path differs from an approval.
    data(await call(s.g, 'post', `/workers/${s.worker.userId}/rate`, t, { rate: '8822.22' }));
    data(await call(s.g, 'post', `/jobs/${s.jobId}/assignments/${s.assignmentId}/rate`, t, { rate: '8822.22' }));
    data(await call(s.g, 'post', `/jobs/${s.jobId}/cancel`, t, { reason: 'Gate own reason' }));
    const all = await auditEntries(s.h, s.w.companyId);
    const direct = [
      all.filter((e) => e.entry_type === 'worker_rate_changed' && e.source_object_id === s.worker.userId).at(-1),
      all.filter((e) => e.entry_type === 'job_assignment_rate_changed' && e.job_id === s.jobId).at(-1),
      all.filter((e) => e.entry_type === 'job_cancelled' && e.job_id === s.jobId).at(-1),
    ];
    for (const entry of direct) {
      expect(entry?.actor_id).toBe(s.w.ceo.userId);
      expect(Object.keys(entry!.metadata).filter((k) => k === 'rateRequestId' || k === 'cancellationRequestId')).toEqual([]);
    }
  });
});

describe('G3-149 and 154 what each request entry held before (8)', () => {
  it.each([['approve', 'approved'], ['decline', 'declined'], ['withdraw', 'withdrawn']] as const)(
    "G3-149: after %s the decision entries of both kinds held `pending` before, and the asking entries nothing",
    async (verb, done) => {
      const s = await scene('active');
      const rate = ask(s);
      const cancel = newCancellation(s.jobId);
      data(await askRate(s, rate), 201);
      data(await askCancel(s, cancel), 201);
      const token = verb === 'withdraw' ? s.pm.token : s.w.tokens.ceo;
      const seen = verb === 'approve' ? { normalRateId: s.rateId } : {};
      data(await decide(s.g, token, 'rate-requests', rate.requestId, verb, seen));
      data(await decide(s.g, token, 'cancellation-requests', cancel.requestId, verb));
      for (const [id, asked, decided] of [
        [rate.requestId, 'rate_requested', `rate_request_${done}`],
        [cancel.requestId, 'job_cancellation_requested', `job_cancellation_${done}`],
      ] as const) {
        const entries = await auditEntries(s.h, s.w.companyId, { sourceObjectId: id });
        expect(entries.map((e) => [e.entry_type, e.previous_value])).toEqual([[asked, null], [decided, { status: 'pending' }]]);
      }
    },
  );
});

describe('G3-150 what the CEO was shown', () => {
  it.each(['the normal rate changed', 'a special rate was set', 'the special rate was removed'] as const)('G3-150: %s: 409, still pending', async (what) => {
    const s = await scene();
    const kind: Kind = what === 'the normal rate changed' ? 'normal' : 'special';
    if (what === 'the special rate was removed') await seedJobRate(s.h, s.w.companyId, s.jobId, s.worker.userId, s.w.ceo.userId, '8833.33');
    const body = ask(s, { kind });
    data(await askRate(s, body), 201);
    const shown = (await read(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId)).current;
    if (what === 'the normal rate changed') data(await call(s.g, 'post', `/workers/${s.worker.userId}/rate`, s.w.tokens.ceo, { rate: '8855.55' }));
    else {
      const rate = what === 'a special rate was set' ? '8866.66' : null;
      data(await call(s.g, 'post', `/jobs/${s.jobId}/assignments/${s.assignmentId}/rate`, s.w.tokens.ceo, { rate }));
    }
    const sent = { normalRateId: shown.normalRateId, ...(kind === 'special' ? { specialRateRowId: shown.specialRateRowId } : {}) };
    await unchanged(s.h, [s.w.companyId], async () => {
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId, 'approve', sent), 'RATE_CHANGED');
    });
    expect((await read(s.g, s.w.tokens.ceo, 'rate-requests', body.requestId)).status).toBe('pending');
  });

  it('G3-150: a CEO who is the worker neither approves nor declines', async () => {
    const s = await scene();
    await seedWorkerProfile(s.h, s.w.companyId, s.w.ceo.userId, s.w.ceo.userId);
    const rateId = await seedWorkerRate(s.h, s.w.companyId, s.w.ceo.userId, s.w.ceo.userId, { rate: '11.00' });
    await s.h.ownerQuery(
      `INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by) VALUES ($1, $2, $3, $4, $4)`,
      [s.w.companyId, randomUUID(), s.jobId, s.w.ceo.userId],
    );
    const requestId = await seedRateRequest(s.h, s.w.companyId, { jobId: s.jobId, workerId: s.w.ceo.userId, requestedBy: s.pm.user.userId });
    await unchanged(s.h, [s.w.companyId], async () => {
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', requestId, 'approve', { normalRateId: rateId }), 'OWN_PAY');
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', requestId, 'decline'), 'OWN_PAY');
    });
  });
});

describe('G3-151 a decision is made once', () => {
  const pending = async () => {
    const s = await scene();
    const body = ask(s);
    data(await askRate(s, body), 201);
    return { s, id: body.requestId, stale: { normalRateId: s.rateId } };
  };

  it('G3-151: a repeat of the approval answers 200 and writes nothing, though the rate it names is no longer in force', async () => {
    const { s, id, stale } = await pending();
    data(await decide(s.g, s.w.tokens.ceo, 'rate-requests', id, 'approve', stale));
    const second = await addUser(s.h, s.g, s.w.companyId, 'ceo');
    await unchanged(s.h, [s.w.companyId], async () => {
      expect(data(await decide(s.g, s.w.tokens.ceo, 'rate-requests', id, 'approve', stale)).status).toBe('approved');
      refused(await decide(s.g, second.token, 'rate-requests', id, 'approve', stale), 'REQUEST_NOT_PENDING', 'another CEO');
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', id, 'decline'), 'REQUEST_NOT_PENDING');
      refused(await decide(s.g, s.pm.token, 'rate-requests', id, 'withdraw'), 'REQUEST_NOT_PENDING');
    });
  });

  it.each([['decline', 'declined'], ['withdraw', 'withdrawn']] as const)('G3-151: %s twice is 200 once written; then no approval', async (verb, status) => {
    const { s, id, stale } = await pending();
    const by = verb === 'decline' ? s.w.tokens.ceo : s.pm.token;
    expect(data(await decide(s.g, by, 'rate-requests', id, verb)).status).toBe(status);
    await unchanged(s.h, [s.w.companyId], async () => {
      expect(data(await decide(s.g, by, 'rate-requests', id, verb)).status).toBe(status);
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', id, 'approve', stale), 'REQUEST_NOT_PENDING');
    });
    expect((await auditEntries(s.h, s.w.companyId, { type: `rate_request_${status}`, sourceObjectId: id })).length).toBe(1);
  });

  it('G3-151: a PM approves nothing, another PM does not see it, the CEO withdraws nothing', async () => {
    const { s, id, stale } = await pending();
    await unchanged(s.h, [s.w.companyId], async () => {
      refused(await decide(s.g, s.pm.token, 'rate-requests', id, 'approve', stale), 'FORBIDDEN');
      refused(await decide(s.g, s.w.tokens.pm2, 'rate-requests', id, 'withdraw'), 'NOT_FOUND');
      refused(await decide(s.g, s.w.tokens.ceo, 'rate-requests', id, 'withdraw'), 'FORBIDDEN');
    });
  });
});

describe('G3-152 a blocked request is shown, refused and can be declined', () => {
  type Blocker =
    | 'job_closed' | 'job_cancelled' | 'job_pending_closure' | 'requester_inactive' | 'requester_not_manager' | 'worker_removed' | 'worker_archived';
  const CAUSE: Record<Blocker, (s: Scene) => Promise<unknown>> = {
    job_closed: async (s) => {
      for (const to of ['pending_closure', 'closed'] as const) await moveJob(s.h, s.w.companyId, s.jobId, to, s.w.ceo.userId);
    },
    job_cancelled: (s) => moveJob(s.h, s.w.companyId, s.jobId, 'cancelled', s.w.ceo.userId),
    job_pending_closure: (s) => moveJob(s.h, s.w.companyId, s.jobId, 'pending_closure', s.w.ceo.userId),
    requester_inactive: (s) =>
      s.h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [s.pm.user.userId]),
    requester_not_manager: (s) => s.h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [s.jobId, s.w.pm2.userId]),
    worker_removed: (s) => removeAssignment(s.h, s.w.companyId, s.assignmentId, s.w.ceo.userId),
    worker_archived: (s) =>
      s.h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [s.worker.userId]),
  };
  const both: Blocker[] = ['job_closed', 'job_cancelled', 'requester_inactive', 'requester_not_manager'];
  const CASES = [
    ...both.flatMap((b) => (['rate', 'cancellation'] as const).map((k) => [b, k] as const)),
    ['job_pending_closure', 'cancellation'] as const,
    ['worker_removed', 'rate'] as const,
    ['worker_archived', 'rate'] as const,
  ];

  it.each(CASES)('G3-152: %s on a %s request', async (blocker, kind) => {
    const s = await scene('active');
    const table = kind === 'rate' ? 'rate-requests' : 'cancellation-requests';
    const id =
      kind === 'rate'
        ? await seedRateRequest(s.h, s.w.companyId, { jobId: s.jobId, workerId: s.worker.userId, requestedBy: s.pm.user.userId })
        : await seedCancellationRequest(s.h, s.w.companyId, { jobId: s.jobId, requestedBy: s.pm.user.userId });
    expect((await read(s.g, s.w.tokens.ceo, table, id)).blocker).toBeNull();
    const table2 = kind === 'rate' ? 'rate_requests' : 'cancellation_requests';
    const stored = async () => (await s.h.ownerQuery(`SELECT t::text AS row FROM operational.${table2} t WHERE request_id = $1`, [id])).rows;
    const before = await stored();
    await CAUSE[blocker](s);
    expect(await stored()).toEqual(before);
    expect((await read(s.g, s.w.tokens.ceo, table, id)).blocker).toBe(blocker);
    const listed = (data(await call(s.g, 'get', `/${table}?status=pending&limit=100`, s.w.tokens.ceo)) as any[]).find((r) => r.requestId === id);
    expect(listed?.blocker).toBe(blocker);
    await unchanged(s.h, [s.w.companyId], async () => {
      const details = refused(
        await decide(s.g, s.w.tokens.ceo, table, id, 'approve', kind === 'rate' ? { normalRateId: s.rateId } : {}),
        'REQUEST_BLOCKED',
      );
      expect(details).toEqual({ blocker });
    });
    expect(data(await decide(s.g, s.w.tokens.ceo, table, id, 'decline')).status).toBe('declined');
  });
});

describe('G3-153 asking to cancel a job', () => {
  it('G3-153: an active job and a draft with losses are asked about, and the job is not changed', async () => {
    for (const status of ['active', 'draft'] as const) {
      const s = await scene(status);
      if (status === 'draft') s.g.reviewer.losses.set(s.jobId, [loss()]);
      const before = await others(s.h, s.w);
      const view = data(await askCancel(s, newCancellation(s.jobId)), 201);
      keys(view, 'cancellationRequest');
      expect(view).toMatchObject({ jobId: s.jobId, status: 'pending' });
      expect(await others(s.h, s.w)).toEqual(before);
    }
  });

  it('G3-153: not needed, wrong state, finished, another PM\'s job, a second one, no reason; another PM sees none', async () => {
    const draft = await scene('draft');
    const active = await scene('active');
    const completed = await scene('pending_closure');
    const closed = await scene('closed');
    const made = newCancellation(active.jobId);
    data(await askCancel(active, made), 201);
    await unchanged(draft.h, [draft.w.companyId], async () => {
      refused(await askCancel(draft, newCancellation(draft.jobId)), 'REQUEST_NOT_NEEDED');
      refused(await askCancel(completed, newCancellation(completed.jobId)), 'INVALID_TRANSITION');
      refused(await askCancel(closed, newCancellation(closed.jobId)), 'JOB_NOT_OPEN');
      refused(await askCancel(draft, newCancellation(draft.w.jobs.active)), 'FORBIDDEN');
      refused(await askCancel(active, newCancellation(active.jobId)), 'REQUEST_PENDING');
      refused(await askCancel(active, { requestId: randomUUID(), jobId: active.jobId }), 'VALIDATION_ERROR');
      expect(data(await askCancel(active, made)).requestId).toBe(made.requestId);
      refused(await call(active.g, 'get', `/cancellation-requests/${made.requestId}`, draft.pm.token), 'NOT_FOUND');
      expect((data(await call(active.g, 'get', '/cancellation-requests', draft.pm.token)) as unknown[]).length).toBe(0);
    });
  });
});

describe('G3-154, 175 approving a cancellation', () => {
  it('G3-154: the losses present now are named; then the job is cancelled by the CEO with the request\'s reason', async () => {
    const s = await scene('active');
    const first = loss();
    s.g.reviewer.losses.set(s.jobId, [first]);
    const body = newCancellation(s.jobId, { reason: 'Gate asked reason' });
    data(await askCancel(s, body), 201);
    const approve = (more: Record<string, unknown> = {}) => decide(s.g, s.w.tokens.ceo, 'cancellation-requests', body.requestId, 'approve', more);
    const second = loss('report');
    await unchanged(s.h, [s.w.companyId], async () => {
      expect(refused(await approve(), 'UNRESOLVED_LOSSES').losses).toEqual([first]);
      s.g.reviewer.losses.set(s.jobId, [first, second]);
      expect(refused(await approve({ acknowledgedLosses: [first.submissionId] }), 'UNRESOLVED_LOSSES').losses).toEqual(
        expect.arrayContaining([first, second]),
      );
      s.g.reviewer.pending.set(s.jobId, { timesheet: 1, report: 0, expense: 0 });
      refused(await approve({ acknowledgedLosses: [first.submissionId, second.submissionId] }), 'PENDING_SUBMISSIONS');
      s.g.reviewer.pending.delete(s.jobId);
    });
    expect((await read(s.g, s.w.tokens.ceo, 'cancellation-requests', body.requestId)).status).toBe('pending');
    expect(data(await approve({ acknowledgedLosses: [first.submissionId, second.submissionId] })).status).toBe('approved');
    const jobView = data(await call(s.g, 'get', `/jobs/${s.jobId}`, s.w.tokens.ceo));
    expect(jobView).toMatchObject({ status: 'cancelled', cancellationReason: 'Gate asked reason' });
    const [entry] = await auditEntries(s.h, s.w.companyId, { type: 'job_cancelled', sourceObjectId: s.jobId });
    expect([entry!.actor_id, entry!.metadata.cancellationRequestId]).toEqual([s.w.ceo.userId, body.requestId]);
    expect(JSON.stringify(entry!.new_value)).toContain('Gate asked reason');
    expect(entry!.new_value).toMatchObject({ acknowledgedTotal: 2 });
    expect((await auditEntries(s.h, s.w.companyId, { type: 'job_cancellation_approved', sourceObjectId: body.requestId })).length).toBe(1);
  });

  it('G3-154: a reason the CEO sends replaces the request\'s, on the job and in the entry', async () => {
    const s = await scene('active');
    const body = newCancellation(s.jobId, { reason: 'Gate asked reason' });
    data(await askCancel(s, body), 201);
    data(await decide(s.g, s.w.tokens.ceo, 'cancellation-requests', body.requestId, 'approve', { reason: 'Gate CEO reason' }));
    expect(data(await call(s.g, 'get', `/jobs/${s.jobId}`, s.w.tokens.ceo)).cancellationReason).toBe('Gate CEO reason');
    const [entry] = await auditEntries(s.h, s.w.companyId, { type: 'job_cancelled', sourceObjectId: s.jobId });
    expect(JSON.stringify(entry!.new_value)).toContain('Gate CEO reason');
    expect(JSON.stringify(entry!.new_value)).not.toContain('Gate asked reason');
    expect(entry!.new_value).toMatchObject({ acknowledgedTotal: 0 });
  });

  it('G3-175: the CEO\'s read of a pending one carries the job\'s state, the losses and the counts; the PM\'s does not', async () => {
    const s = await scene('active');
    const found = loss('expense');
    const body = newCancellation(s.jobId);
    data(await askCancel(s, body), 201);
    s.g.reviewer.losses.set(s.jobId, [found]);
    s.g.reviewer.pending.set(s.jobId, { timesheet: 2, report: 1, expense: 0 });
    const issue = randomUUID();
    s.g.reviewer.issues.set(s.jobId, [issue]);
    const view = await read(s.g, s.w.tokens.ceo, 'cancellation-requests', body.requestId);
    keys(view, 'cancellationRequest', ['current']);
    expect(view.current).toMatchObject({ jobStatus: 'active', losses: [found], pending: { timesheet: 2, report: 1, expense: 0 }, unacknowledgedIssues: [issue] });
    expect(Object.keys(view.current).sort()).toEqual(['jobStatus', 'losses', 'pending', 'shiftsInProgress', 'unacknowledgedIssues']);
    keys(await read(s.g, s.pm.token, 'cancellation-requests', body.requestId), 'cancellationRequest');
  });
});

describe('G3-176 how many requests one account may make', () => {
  /** `n` declined cancellation requests of the PM, the newest `newestHours` old, spread over `spreadHours`. */
  async function past(s: Scene, n: number, newestHours: number, spreadHours: number): Promise<void> {
    await s.h.ownerQuery(
      `INSERT INTO operational.cancellation_requests
         (company_id, request_id, job_id, reason, requested_by, requested_at, status, decided_by, decided_at)
       SELECT $1, gen_random_uuid(), $2, 'Gate old', $3, now() - make_interval(secs => $5::float8 * 3600 + ($6::float8 * 3600 * i) / $4), 'declined', $7, now()
         FROM generate_series(1, $4::int) AS i`,
      [s.w.companyId, s.jobId, s.pm.user.userId, n, newestHours, spreadHours, s.w.ceo.userId],
    );
  }
  const over = async (s: Scene) => {
    await unchanged(s.h, [s.w.companyId], async () => {
      // A target with nothing pending: the limit is the last check of all (4.13).
      for (const res of [await askRate(s, ask(s, { kind: 'special' })), await askCancel(s, newCancellation(s.jobId))]) {
        const details = refused(res, 'REQUEST_LIMIT');
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect(details.retryAfterSeconds).toBeGreaterThan(0);
      }
    });
  };

  it('G3-176: the 51st in 24 hours is 429, both kinds counted; a repeat is 200; another PM asks', async () => {
    const s = await scene('active');
    await past(s, 49, 1, 20);
    const fiftieth = ask(s);
    data(await askRate(s, fiftieth), 201);
    await over(s);
    expect(data(await askRate(s, fiftieth)).requestId).toBe(fiftieth.requestId);
    const other = await scene('active');
    data(await askCancel(other, newCancellation(other.jobId)), 201);
  });

  it('G3-176: the 101st in 7 days is 429, though the last day holds none', async () => {
    const s = await scene('active');
    await past(s, 99, 30, 130);
    data(await askRate(s, ask(s)), 201);
    await over(s);
  });
});
