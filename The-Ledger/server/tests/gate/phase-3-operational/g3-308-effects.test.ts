/**
 * What the commands of part 3.3 leave behind, and what reads them: G3-43, 66 to 68, 109, 115, 124, 175 and 177. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.9, 6.3, 6.5, 7, 8, 9.4, 9.8, 9.10, 9.14.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import { closer, data, type Closer } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import {
  bench33, close, completedBody, decide, endBody, finished, gate33, hand, handBody, job, jobFor, mark, msIso, refused33, ROUTES_33, seedAssignment,
  seedDecision, seedHeld, seedShift, shifted, startBody, stored, who, worker,
} from '../../support/phase3/shifts.ts';

let review: Closer;
const rows = bench33(async (h) => {
  review = await closer();
  return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
});

async function scene() {
  const at = await rows.fresh();
  const made = await jobFor(at.h, at.w);
  const mine = who(at.w, made);
  return { ...at, made, mine, jobId: made.jobId };
}

describe('G3-43 a job with a shift open', () => {
  it('G3-43: pending closure, cancel, an approved cancellation request, the closure lock and closing are all SHIFT_IN_PROGRESS; after the end they work', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const open = await seedShift(h, { ...mine, endedAt: null });
    const requestId = randomUUID();
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, { requestId, jobId, reason: 'gate' }), 201);
    const seen = data(await call(g, 'get', `/cancellation-requests/${requestId}`, w.tokens.ceo));
    expect(seen.current.shiftsInProgress).toBe(1);
    const tries = [
      () => call(g, 'post', `/jobs/${jobId}/pending-closure`, w.tokens.pm1, {}),
      () => call(g, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'gate' }),
      () => call(g, 'post', `/cancellation-requests/${requestId}/approve`, w.tokens.ceo, {}),
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const [i, one] of tries.entries()) refused33(await one(), 'SHIFT_IN_PROGRESS', String(i));
    });
    data(await worker.end(g, w.tokens.worker1, open, await endBody(h)));
    expect(data(await call(g, 'get', `/cancellation-requests/${requestId}`, w.tokens.ceo)).current.shiftsInProgress).toBe(0);
    data(await tries[2]!());
  });

  it('G3-43: a pending_closure job with a shift open cannot be closed through the port', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const open = await seedShift(h, { ...mine, endedAt: null });
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'pending_closure', completed_at = clock_timestamp() WHERE job_id = $1`, [jobId]);
    const closing = () => call(g, 'post', `/__close/${jobId}`, w.tokens.ceo, {});
    await unchanged(h, [w.companyId], async () => {
      // `lockForClosure` then `close`, and `close` alone.
      refused33(await closing(), 'SHIFT_IN_PROGRESS', 'lock');
      refused33(await call(g, 'post', `/__close/${jobId}`, w.tokens.ceo, { without: 'lock' }), 'SHIFT_IN_PROGRESS', 'close');
    });
    data(await worker.end(g, w.tokens.worker1, open, await endBody(h)));
    data(await closing());
  });

  it('G3-175: the CEO reads the count of shifts in progress of that job alone; a PM\'s read has no `current`', async () => {
    const { h, g, w, mine, jobId } = await scene();
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const second = (await h.ownerQuery<{ assignment_id: string }>('SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2', [jobId, w.worker2.userId])).rows[0]!.assignment_id;
    await seedShift(h, { ...mine, endedAt: null });
    await seedShift(h, { ...mine, workerId: w.worker2.userId, assignmentId: second, endedAt: null });
    await seedShift(h, mine);
    const elsewhere = await jobFor(h, w);
    const requestId = randomUUID();
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, { requestId, jobId, reason: 'gate' }), 201);
    const other = randomUUID();
    data(await call(g, 'post', '/cancellation-requests', w.tokens.pm1, { requestId: other, jobId: elsewhere.jobId, reason: 'gate' }), 201);
    const current = async (id: string, token: string) => data(await call(g, 'get', `/cancellation-requests/${id}`, token)).current;
    expect((await current(requestId, w.tokens.ceo)).shiftsInProgress).toBe(2);
    expect((await current(other, w.tokens.ceo)).shiftsInProgress).toBe(0);
    expect(await current(requestId, w.tokens.pm1)).toBeUndefined();
  });
});

describe('G3-66 and 67 the commands of part 3.3', () => {
  type Made = Awaited<ReturnType<typeof scene>>;
  interface Command {
    readonly actor: 'worker1' | 'pm1' | 'ceo';
    /** Makes what the command needs, then answers the call. */
    readonly prepare: (s: Made) => Promise<{ send: () => ReturnType<typeof call>; jobId: string; ids: string[] }>;
    readonly events: boolean;
  }
  const commands: Record<string, Command> = {
    start: {
      actor: 'worker1', events: true,
      prepare: async ({ h, g, w, jobId }) => {
        const body = await startBody(h, jobId);
        return { jobId, ids: [body.shiftId], send: () => worker.start(g, w.tokens.worker1, body) };
      },
    },
    end: {
      actor: 'worker1', events: true,
      prepare: async ({ h, g, w, mine, jobId }) => {
        const shiftId = await seedShift(h, { ...mine, endedAt: null });
        const body = await endBody(h);
        return { jobId, ids: [shiftId], send: () => worker.end(g, w.tokens.worker1, shiftId, body) };
      },
    },
    'completed record': {
      actor: 'worker1', events: true,
      prepare: async ({ h, g, w, jobId }) => {
        const body = await completedBody(h, jobId);
        return { jobId, ids: [body.shiftId], send: () => worker.start(g, w.tokens.worker1, body) };
      },
    },
    'PM close': {
      actor: 'pm1', events: true,
      prepare: async ({ h, g, w, mine, jobId }) => {
        const shiftId = await seedShift(h, { ...mine, endedAt: null });
        const body = { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: 'gate' };
        return { jobId, ids: [shiftId], send: () => close(g, w.tokens.pm1, jobId, shiftId, body) };
      },
    },
    'hand entry': {
      actor: 'pm1', events: true,
      prepare: async ({ h, g, w, jobId }) => {
        const body = await handBody(h, w.worker1.userId);
        return { jobId, ids: [body.shiftId], send: () => hand(g, w.tokens.pm1, jobId, body) };
      },
    },
    'late record': {
      actor: 'worker1', events: false,
      prepare: async ({ h, g, w }) => {
        const body = await completedBody(h, w.jobs.closed);
        return { jobId: w.jobs.closed, ids: [body.shiftId], send: () => worker.start(g, w.tokens.worker1, body) };
      },
    },
    accept: {
      actor: 'ceo', events: true,
      prepare: async ({ h, g, w }) => {
        const shiftId = await seedHeld(h, finished(w));
        return { jobId: w.jobs.closed, ids: [shiftId], send: () => decide(g, w.tokens.ceo, shiftId, 'accept') };
      },
    },
    decline: {
      actor: 'ceo', events: false,
      prepare: async ({ h, g, w }) => {
        const shiftId = await seedHeld(h, finished(w));
        return { jobId: w.jobs.closed, ids: [shiftId], send: () => decide(g, w.tokens.ceo, shiftId, 'decline') };
      },
    },
  };
  const names = Object.keys(commands);

  it.each(names)('G3-66: %s writes its entries with the actor, their role, the job and the shift', async (name) => {
    const s = await scene();
    const { h, w } = s;
    const command = commands[name]!;
    const one = await command.prepare(s);
    const trail = await mark(h, w.companyId);
    expect([200, 201]).toContain((await one.send()).status);
    const entries = await trail.audit();
    expect(entries.length).toBeGreaterThan(0);
    const actor = w[command.actor];
    for (const e of entries) {
      expect([e.actor_id, e.actor_role, e.job_id]).toEqual([actor.userId, command.actor === 'pm1' ? 'pm' : command.actor === 'ceo' ? 'ceo' : 'worker', one.jobId]);
      expect(one.ids).toContain(e.entry_type === 'job_activated' ? one.ids[0] : e.source_object_id);
    }
    for (const event of await trail.events()) expect([event.actor_id, event.job_id]).toEqual([actor.userId, one.jobId]);
  });

  it.each(names)('G3-67: %s changes nothing when the audit write fails, then succeeds', async (name) => {
    const s = await scene();
    const one = await commands[name]!.prepare(s);
    await unchanged(s.h, [s.w.companyId], async () => {
      const res = await withAuditInsertRevoked(s.h, async () => one.send().then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    expect([200, 201]).toContain((await one.send()).status);
  });

  it.each(names.filter((n) => commands[n]!.events))('G3-67: %s changes nothing when the outbox write fails, then succeeds', async (name) => {
    const s = await scene();
    const one = await commands[name]!.prepare(s);
    await unchanged(s.h, [s.w.companyId], async () => {
      const res = await withRevoked(s.h, 'intelligence.event_outbox', 'INSERT', async () => one.send().then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    expect([200, 201]).toContain((await one.send()).status);
  });
});

describe('G3-68 words and device ids stay in their columns', () => {
  it('G3-68: notes, device ids and reasons are in no entry, event, log or error', async () => {
    const { h, g, w, jobId } = await scene();
    const tag = randomUUID().slice(0, 8);
    const say = (what: string) => `Zq${what}${tag}`;
    h.logs.clear();
    const start = await startBody(h, jobId, { deviceId: say('Device') });
    data(await worker.start(g, w.tokens.worker1, start), 201);
    data(await worker.end(g, w.tokens.worker1, start.shiftId, await endBody(h, { notes: say('Endnote') })));
    const entry = await handBody(h, w.worker1.userId, { notes: say('Handnote'), reason: say('Handreason') });
    data(await hand(g, w.tokens.pm1, jobId, entry), 201);
    const open = await startBody(h, jobId, { startedAt: await msIso(h, -600) });
    data(await worker.start(g, w.tokens.worker1, open), 201);
    data(await close(g, w.tokens.pm1, jobId, open.shiftId, { endedAt: (await endBody(h)).endedAt, breakMinutes: 0, reason: say('Closereason') }));
    const late = await completedBody(h, w.jobs.closed, { notes: say('Latenote'), deviceId: say('Latedevice') });
    data(await worker.start(g, w.tokens.worker1, late), 201);
    data(await decide(g, w.tokens.ceo, late.shiftId, 'decline', { reason: say('Declined') }));
    const typed = await handBody(h, w.worker1.userId, { reason: say('Entryreason') });
    data(await hand(g, w.tokens.pm1, w.jobs.closed, typed), 201);
    data(await decide(g, w.tokens.ceo, typed.shiftId, 'accept', { reason: say('Accepted') }));
    const error = await call(g, 'post', `/held-hours/${typed.shiftId}/decline`, w.tokens.ceo, { reason: say('Again') });
    refused33(error, 'ALREADY_DECIDED');
    const markers = ['Device', 'Endnote', 'Handnote', 'Handreason', 'Closereason', 'Latenote', 'Latedevice', 'Declined', 'Entryreason', 'Accepted', 'Again'].map(say);
    const places = JSON.stringify([await auditEntries(h, w.companyId), await recordedEvents(h, w.companyId), h.logs.lines(), error.body]);
    expect(markers.filter((m) => places.includes(m))).toEqual([]);
  });

  it('G3-177: accepting held hours, with a port and then an audit failure, puts no amount in logs, events or errors', async () => {
    const { h, g, w } = await scene();
    const shiftId = await seedHeld(h, finished(w));
    h.logs.clear();
    g.ender.failure = new Error('gate: plain');
    let first;
    try {
      first = await decide(g, w.tokens.ceo, shiftId, 'accept');
    } finally {
      g.ender.failure = undefined;
    }
    const second = await withAuditInsertRevoked(h, async () => decide(g, w.tokens.ceo, shiftId, 'accept').then((x) => x));
    expect([first.status, second.status]).toEqual([500, 500]);
    data(await decide(g, w.tokens.ceo, shiftId, 'accept'));
    const amount = /7391\.17|6283\.29/;
    const places = [first.body, second.body, ...(await recordedEvents(h, w.companyId)), ...h.logs.lines()];
    expect(places.filter((p) => amount.test(JSON.stringify(p)))).toEqual([]);
    expect((await auditEntries(h, w.companyId)).filter((e) => e.source_object_id === shiftId && amount.test(JSON.stringify(e)))).toEqual([]);
  });
});

describe('G3-109 paging shifts and held records', () => {
  it('G3-109: shifts of a job and of a worker, newest first, equal starts and microseconds, each once', async () => {
    const { h, g, w, mine, jobId } = await scene();
    const base = await msIso(h, -90_000);
    const starts = [base, base, base, shifted(base, 3600), shifted(base, 7200)];
    const made: Array<[string, string]> = [];
    for (const startedAt of starts) made.push([await seedShift(h, { ...mine, startedAt }), startedAt]);
    // Two that differ only in microseconds.
    for (const micro of ['000001', '000002']) {
      const startedAt = shifted(base, 10_800).replace(/\.\d{3}Z$/, `.${micro}Z`);
      made.push([await seedShift(h, { ...mine, startedAt, endedAt: shifted(base, 14_000) }), startedAt]);
    }
    const key = async (id: string) => (await h.ownerQuery<{ k: string }>('SELECT to_char(started_at, \'YYYYMMDDHH24MISSUS\') AS k FROM operational.shifts WHERE shift_id = $1', [id])).rows[0]!.k;
    const keyed = await Promise.all(made.map(async ([id]) => [await key(id), id] as const));
    const want = keyed.sort((x, y) => (x[0] === y[0] ? (x[1] < y[1] ? 1 : -1) : x[0] < y[0] ? 1 : -1)).map((k) => k[1]);
    for (const [path, token] of [[`/jobs/${jobId}/shifts`, w.tokens.pm1], ['/workers/me/shifts', w.tokens.worker1]] as const) {
      const got = await everyRow(g, path, token, 1);
      expect([path, got.map((r) => r.shiftId)]).toEqual([path, want]);
    }
  });

  it('G3-109: a worker\'s shifts and late records, held, declined and accepted, one row at a time: equal starts, each once, in order', async () => {
    const { h, g, w, mine } = await scene();
    const base = await msIso(h, -90_000);
    const late = finished(w);
    const made: Array<[string, number]> = [];
    for (const offset of [0, 0, 3600]) made.push([await seedShift(h, { ...mine, startedAt: shifted(base, offset) }), offset]);
    for (const offset of [0, 0, 1800, 7200]) made.push([await seedHeld(h, { ...late, startedAt: shifted(base, offset) }), offset]);
    await seedDecision(h, w.companyId, made[4]![0], 'declined', w.ceo.userId);
    // Accepted records are rows of both tables.
    for (const i of [3, 5]) await seedDecision(h, w.companyId, made[i]![0], 'accepted', w.ceo.userId);
    const want = [...made].sort((x, y) => (x[1] === y[1] ? (x[0] < y[0] ? 1 : -1) : y[1] - x[1])).map((m) => m[0]);
    for (const limit of [1, 2, 100]) {
      expect([limit, (await everyRow(g, '/workers/me/shifts', w.tokens.worker1, limit)).map((r) => r.shiftId)]).toEqual([limit, want]);
    }
  });

  it('G3-109: held records newest received first, filtered by status and job; the last page says there is no more', async () => {
    const { h, g, w } = await scene();
    const received = await msIso(h, -5000);
    const ids: string[] = [];
    for (const [who_, n] of [[finished(w), 3], [finished(w, 'cancelled'), 2]] as const) {
      for (let i = 0; i < n; i += 1) ids.push(await seedHeld(h, { ...who_, receivedAt: received }));
    }
    await seedDecision(h, w.companyId, ids[0]!, 'declined', w.ceo.userId);
    await seedDecision(h, w.companyId, ids[1]!, 'accepted', w.ceo.userId);
    const sorted = (list: string[]) => [...list].sort().reverse();
    const read = async (query: string) => (await everyRow(g, `/held-hours${query}`, w.tokens.ceo, 2)).map((r) => r.shiftId);
    expect(await read('')).toEqual(sorted(ids));
    expect(await read('?status=held')).toEqual(sorted(ids.slice(2)));
    expect(await read('?status=declined')).toEqual([ids[0]]);
    expect(await read('?status=accepted')).toEqual([ids[1]]);
    expect(await read(`?jobId=${w.jobs.cancelled}`)).toEqual(sorted(ids.slice(3)));
    const page = await call(g, 'get', '/held-hours?limit=5', w.tokens.ceo);
    expect([page.body.data.length, page.body.pagination.hasMore]).toEqual([5, false]);
  });
});

describe('G3-115 and 124 the public functions of part 3.3', () => {
  it('G3-115: getShiftRecord answers the open shift with no end and no rate, the ended one as the port got it, and null for the rest', async () => {
    const { h, g, w, jobId } = await scene();
    const start = await startBody(h, jobId, { startedAt: await msIso(h, -3600) });
    data(await worker.start(g, w.tokens.worker1, start), 201);
    const runner = await operationalRunner(h);
    const read = (id: string) => runner.unit('identity', w.ceo, (uow) => (runner.index as any).getShiftRecord(uow, id) as Promise<any>);
    const open = await read(start.shiftId);
    expect([open.endedAt, open.endReceivedAt, open.rateSource, open.rateSetBy, open.lateAcceptance]).toEqual([null, null, null, null, null]);
    data(await worker.end(g, w.tokens.worker1, start.shiftId, await endBody(h, { breakMinutes: 1 })));
    const sent = { ...g.ender.calls.at(-1)!.input } as Record<string, unknown>;
    delete sent.rate;
    delete sent.rateCurrency;
    expect(await read(start.shiftId)).toEqual(sent);
    const b = await rows.fresh();
    const theirs = await seedShift(b.h, { companyId: b.w.companyId, jobId: b.w.jobs.active, workerId: b.w.worker1.userId, assignmentId: b.w.assignments.active });
    expect([await read(randomUUID()), await read(theirs)]).toEqual([null, null]);
  });

  it('G3-124: listOpenShifts lists exactly the open shifts matching either list, each once', async () => {
    const { h, w, mine, jobId } = await scene();
    await seedAssignment(h, w.companyId, jobId, w.worker2.userId, w.ceo.userId);
    const elsewhere = await job(h, w, { status: 'active', workers: [w.worker2.userId] });
    const one = await seedShift(h, { ...mine, endedAt: null });
    const two = await seedShift(h, { companyId: w.companyId, jobId: elsewhere.jobId, workerId: w.worker2.userId, assignmentId: elsewhere.assignments[0]!, endedAt: null });
    await seedShift(h, mine);
    const b = await rows.fresh();
    const theirs = await seedShift(b.h, { companyId: b.w.companyId, jobId: b.w.jobs.active, workerId: b.w.worker1.userId, assignmentId: b.w.assignments.active, endedAt: null });
    const runner = await operationalRunner(h);
    const list = (query: { jobIds: string[]; workerIds: string[] }) =>
      runner.unit('identity', w.ceo, (uow) => (runner.index as any).listOpenShifts(uow, query) as Promise<any[]>);
    const ids = async (jobIds: string[], workerIds: string[]) => (await list({ jobIds, workerIds })).map((s) => s.shiftId).sort();
    expect(await ids([jobId], [])).toEqual([one]);
    expect(await ids([], [w.worker2.userId])).toEqual([two]);
    expect(await ids([jobId], [w.worker1.userId])).toEqual([one]);
    expect(await ids([jobId, b.w.jobs.active], [w.worker2.userId, b.w.worker1.userId])).toEqual([one, two].sort());
    expect([await ids([], []), await ids([b.w.jobs.active], [])]).toEqual([[], []]);
    const [row] = await list({ jobIds: [jobId], workerIds: [] });
    expect(row).toEqual({ shiftId: one, jobId, workerId: w.worker1.userId });
    for (const query of [{ jobIds: Array.from({ length: 201 }, () => randomUUID()), workerIds: [] }, { jobIds: [], workerIds: Array.from({ length: 201 }, () => randomUUID()) }]) {
      await expect(list(query)).rejects.toThrow();
    }
    expect([theirs, await stored(h, 'shifts', w.companyId, theirs)]).toEqual([theirs, undefined]);
  });
});

describe('G3-69, 70, 71 the types, parameters and names of part 3.3', () => {
  it('G3-69: no other module writes a shift or late-hours type or records a shift event', async () => {
    const { h, w } = await scene();
    const r = await operationalRunner(h, [{ name: 'gate_probe' }]);
    const id = () => ({ sourceObjectId: randomUUID(), jobId: randomUUID() });
    for (const entryType of ['shift_started', 'shift_pm_closed', 'late_hours_accepted']) {
      await expect(r.unit('gate_probe', w.ceo, (uow) => uow.audit.append({ entryType, sourceObjectType: 'shift', ...id() }))).rejects.toThrow();
    }
    for (const eventType of ['ShiftStarted', 'ShiftEnded', 'JobActivated']) {
      await expect(
        r.unit('gate_probe', w.ceo, (uow) => uow.events.record({ eventType, sourceObjectType: 'shift', payload: {}, ...id() })),
      ).rejects.toThrow();
    }
  });

  it('G3-70: a parameter that is no UUID is 400 on every route of part 3.3', async () => {
    const { g, w } = await scene();
    for (const r of ROUTES_33.filter((x) => x.path.includes(':'))) {
      const token = r.roles.includes('ceo') ? w.tokens.ceo : w.tokens.worker1;
      for (const [name] of r.path.matchAll(/:[a-zA-Z]+/g)) {
        const path = r.path.replace(name, 'not-a-uuid').replace(/:[a-zA-Z]+/g, randomUUID());
        const body = path.endsWith('accept') || path.endsWith('decline') ? { reason: 'gate' } : {};
        refused33(await call(g, r.method as 'get' | 'post', path, token, r.method === 'get' ? undefined : body), 'VALIDATION_ERROR', path);
      }
    }
  });

  it('G3-71: no name, email or address of a person is stored in the shift tables', async () => {
    const { h, g, w, jobId } = await scene();
    const start = await startBody(h, jobId);
    data(await worker.start(g, w.tokens.worker1, start), 201);
    data(await worker.end(g, w.tokens.worker1, start.shiftId, await endBody(h)));
    data(await hand(g, w.tokens.pm1, jobId, await handBody(h, w.worker1.userId)), 201);
    data(await hand(g, w.tokens.pm1, w.jobs.closed, await handBody(h, w.worker1.userId)), 201);
    const names = (await h.ownerQuery<{ display_name: string }>('SELECT display_name FROM identity.users WHERE company_id = $1', [w.companyId])).rows;
    const emails = [w.ceo, w.pm1, w.pm2, w.worker1, w.worker2].map((u) => u.email);
    const kept = await h.ownerQuery<{ row: string }>(
      `SELECT t::text AS row FROM operational.shifts t WHERE company_id = $1 UNION ALL SELECT t::text FROM operational.held_shifts t WHERE company_id = $1
        UNION ALL SELECT t::text FROM operational.shift_keys t WHERE company_id = $1`,
      [w.companyId],
    );
    expect(kept.rows.length).toBeGreaterThan(3);
    const all = kept.rows.map((r) => r.row).join('\n');
    expect([...names.map((n) => n.display_name), ...emails].filter((x) => all.includes(x))).toEqual([]);
  });
});
