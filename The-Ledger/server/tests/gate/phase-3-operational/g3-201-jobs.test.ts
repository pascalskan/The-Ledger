/**
 * Creating, reading and moving jobs: G3-27 (API), 30, 32, 37, 50, 51, 91, 104. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.2, 4.3, 4.11, 5.3, 6, 9.5 to 9.7.
 */
import { describe, expect, it } from 'vitest';
import { call, unchanged, type Role } from '../../support/phase3/api.ts';
import { addUser, bench, data, job, keys, newJob, refused } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents, seedClient, seedOperational, seedSite } from '../../support/phase3/part-1.ts';
import { day, type JobStatus } from '../../support/phase3/part-2.ts';

const rows = bench();
const STATUSES: readonly JobStatus[] = ['draft', 'scheduled', 'active', 'pending_closure', 'closed', 'cancelled'];

describe('G3-37 the status commands (4.2)', () => {
  type Command = 'schedule' | 'pending-closure' | 'reopen' | 'cancel';
  const TARGET: Record<Command, JobStatus> = { schedule: 'scheduled', 'pending-closure': 'pending_closure', reopen: 'active', cancel: 'cancelled' };
  const FROM: Record<Command, readonly JobStatus[]> = {
    schedule: ['draft'], 'pending-closure': ['active'], reopen: ['pending_closure'], cancel: ['draft', 'scheduled', 'active'],
  };
  const TYPE: Record<Command, string> = { schedule: 'job_scheduled', 'pending-closure': 'job_pending_closure', reopen: 'job_reopened', cancel: 'job_cancelled' };
  const EVENT: Record<Command, string | null> = { schedule: null, 'pending-closure': 'JobPendingClosure', reopen: null, cancel: 'JobCancelled' };

  type Expected = 'moved' | 'repeat' | 'INVALID_TRANSITION' | 'JOB_NOT_OPEN' | 'FORBIDDEN';
  const expected = (from: JobStatus, command: Command, role: Role): Expected => {
    // A PM on an active job is refused before anything about its state (5.3, UC3-23).
    if (command === 'cancel' && role === 'pm' && from === 'active') return 'FORBIDDEN';
    if (from === TARGET[command]) return 'repeat';
    if (from === 'closed' || from === 'cancelled') return 'JOB_NOT_OPEN';
    return FROM[command].includes(from) ? 'moved' : 'INVALID_TRANSITION';
  };

  const CASES = (['ceo', 'pm'] as const).flatMap((role) =>
    STATUSES.flatMap((from) => (Object.keys(TARGET) as Command[]).map((command) => [role, from, command, expected(from, command, role)] as const)),
  );

  it.each(CASES)('G3-37: %s, a %s job, %s: %s', async (role, from, command, outcome) => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w, { status: from, workers: [w.worker1.userId] });
    const token = role === 'ceo' ? w.tokens.ceo : w.tokens.pm1;
    const send = () => call(g, 'post', `/jobs/${jobId}/${command}`, token, command === 'cancel' ? { reason: 'Gate reason' } : {});
    if (outcome === 'moved') {
      const view = data(await send());
      expect([view.jobId, view.status]).toEqual([jobId, TARGET[command]]);
      keys(view, 'job');
      expect(view.completedAt === null).toBe(command !== 'pending-closure');
      expect(view.cancellationReason).toBe(command === 'cancel' ? 'Gate reason' : null);
      const entries = await auditEntries(h, w.companyId, { type: TYPE[command], sourceObjectId: jobId });
      expect(entries.map((e) => e.job_id)).toEqual([jobId]);
      const event = EVENT[command];
      const events = await recordedEvents(h, w.companyId, { sourceObjectId: jobId });
      expect(events.map((e) => e.event_type)).toEqual(event === null ? [] : [event]);
      if (event === 'JobCancelled') expect(events[0]!.payload).toEqual({ jobId, previousStatus: from });
    } else {
      await unchanged(h, [w.companyId], async () => {
        const res = await send();
        if (outcome === 'repeat') expect(data(res).status).toBe(from);
        else refused(res, outcome);
      });
    }
  });

  it('G3-37: a worker calls no status command', async () => {
    const { h, g, w } = await rows.open();
    await unchanged(h, [w.companyId], async () => {
      for (const command of Object.keys(TARGET)) {
        refused(await call(g, 'post', `/jobs/${w.jobs.scheduled}/${command}`, w.tokens.worker1, {}), 'FORBIDDEN', command);
      }
    });
  });
});

describe('G3-30 a finished job takes no write (invariant 28)', () => {
  it.each(['closed', 'cancelled'] as const)('G3-30: a %s job refuses assign, remove, rate, edit, dates, PM change and the status commands', async (status) => {
    const { h, g, w } = await rows.open();
    const { jobId, assignments } = await job(h, w, { status, workers: [w.worker1.userId] });
    const base = `/jobs/${jobId}`;
    const writes: Array<[method: 'post' | 'patch', path: string, body: unknown]> = [
      ['post', `${base}/assignments`, { workerId: w.worker2.userId }],
      ['post', `${base}/assignments/${assignments[0]}/remove`, {}],
      ['post', `${base}/assignments/${assignments[0]}/rate`, { rate: '12.34' }],
      ['patch', base, { title: 'Gate other title' }],
      ['post', `${base}/dates`, { scheduledDate: day(901), scheduledEndDate: null }],
      ['post', `${base}/pm`, { assignedPmId: w.pm2.userId }],
      ['post', `${base}/schedule`, {}],
      ['post', `${base}/pending-closure`, {}],
      ['post', `${base}/reopen`, {}],
      ...(status === 'closed' ? [['post', `${base}/cancel`, { reason: 'Gate' }] as ['post', string, unknown]] : []),
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const [method, path, body] of writes) refused(await call(g, method, path, w.tokens.ceo, body), 'JOB_NOT_OPEN', path);
    });
  });

  it('G3-30: a repeat of the state already held answers 200 and writes nothing', async () => {
    const { h, g, w } = await rows.open();
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', `/jobs/${w.jobs.cancelled}/cancel`, w.tokens.ceo, { reason: 'Gate' })).status).toBe('cancelled');
    });
  });
});

describe('G3-32 a site is archived only when no job is open', () => {
  const withJob = async (status: JobStatus) => {
    const { h, g, w } = await rows.open();
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    await job(h, w, { siteId, status, workers: [w.worker1.userId] });
    return { h, g, w, siteId };
  };

  it.each(['draft', 'scheduled', 'active', 'pending_closure'] as const)('G3-32: a %s job refuses it', async (status) => {
    const { h, g, w, siteId } = await withJob(status);
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo), 'SITE_HAS_OPEN_JOBS');
    });
  });

  it.each(['closed', 'cancelled'] as const)('G3-32: with only a %s job the site is archived, once', async (status) => {
    const { h, g, w, siteId } = await withJob(status);
    expect(data(await call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo))).toMatchObject({ siteId, status: 'archived' });
    expect((await auditEntries(h, w.companyId, { type: 'site_archived', sourceObjectId: siteId })).length).toBe(1);
    expect((await recordedEvents(h, w.companyId, { type: 'SiteArchived', sourceObjectId: siteId })).length).toBe(1);
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo)).status).toBe('archived');
    });
  });
});

describe('G3-50 the last worker and the first', () => {
  it('G3-50: the last worker of a scheduled job stays; with a second one, one of them may go', async () => {
    const { h, g, w } = await rows.open();
    const one = await job(h, w, { status: 'scheduled', workers: [w.worker1.userId] });
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${one.jobId}/assignments/${one.assignments[0]}/remove`, w.tokens.pm1), 'LAST_WORKER');
    });
    const two = await job(h, w, { status: 'scheduled', workers: [w.worker1.userId, w.worker2.userId] });
    const removed = data(await call(g, 'post', `/jobs/${two.jobId}/assignments/${two.assignments[0]}/remove`, w.tokens.pm1));
    expect(removed.removedAt).not.toBeNull();
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${two.jobId}/assignments/${two.assignments[1]}/remove`, w.tokens.ceo), 'LAST_WORKER');
    });
  });

  it('G3-50: a draft with nobody, or whose only worker was removed, is not scheduled', async () => {
    const { h, g, w } = await rows.open();
    const emptied = await job(h, w, { workers: [w.worker1.userId] });
    data(await call(g, 'post', `/jobs/${emptied.jobId}/assignments/${emptied.assignments[0]}/remove`, w.tokens.pm1));
    await unchanged(h, [w.companyId], async () => {
      for (const jobId of [w.emptyJobId, emptied.jobId]) {
        refused(await call(g, 'post', `/jobs/${jobId}/schedule`, w.tokens.pm1), 'NO_ASSIGNED_WORKER');
      }
    });
  });
});

describe('G3-51 ranges and the end date', () => {
  it.each([['/schedule', 'ceo'], ['/workers/me/jobs', 'worker1']] as const)('G3-51: %s takes 62 days and no more, and no `to` before `from`', async (path, who) => {
    const { g, w } = await rows.open();
    const get = (from: number, to: number) => call(g, 'get', `${path}?from=${day(from)}&to=${day(to)}`, w.tokens[who]);
    for (const [from, to] of [[0, 0], [0, 61]] as const) expect((await get(from, to)).status).toBe(200);
    refused(await get(0, 62), 'VALIDATION_ERROR', 'the 63rd day');
    refused(await get(1, 0), 'VALIDATION_ERROR', 'to before from');
  });

  it('G3-51: a date change names the end date, null for none', async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w);
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(902) }), 'VALIDATION_ERROR');
      refused(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(902), scheduledEndDate: day(901) }), 'VALIDATION_ERROR');
    });
    const changed = data(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(902), scheduledEndDate: null }));
    expect([changed.scheduledDate, changed.scheduledEndDate]).toEqual([day(902), null]);
  });
});

describe('G3-91 a PM creates a job for another PM', () => {
  it('G3-91: 201 with the job; a repeat 200; read 200; an edit 403', async () => {
    const { h, g, w } = await rows.open();
    const body = newJob(w, { assignedPmId: w.pm2.userId });
    const made = data(await call(g, 'post', '/jobs', w.tokens.pm1, body), 201);
    keys(made, 'job');
    expect(made).toMatchObject({ jobId: body.jobId, status: 'draft', siteId: w.siteId, clientId: w.clientId, assignedPm: { userId: w.pm2.userId } });
    for (const type of ['job_created', 'job_created_at_site']) {
      expect([type, (await auditEntries(h, w.companyId, { type, sourceObjectId: body.jobId })).length]).toEqual([type, 1]);
    }
    expect((await recordedEvents(h, w.companyId, { sourceObjectId: body.jobId })).map((e) => e.event_type)).toEqual(['JobCreated']);
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'post', '/jobs', w.tokens.pm1, body)).jobId).toBe(body.jobId);
      expect(data(await call(g, 'get', `/jobs/${body.jobId}`, w.tokens.pm1)).jobId).toBe(body.jobId);
      refused(await call(g, 'patch', `/jobs/${body.jobId}`, w.tokens.pm1, { title: 'Gate other' }), 'FORBIDDEN');
    });
    expect(data(await call(g, 'patch', `/jobs/${body.jobId}`, w.tokens.pm2, { title: 'Gate other' })).title).toBe('Gate other');
  });
});

describe('G3-104 a job runs for at most 1,096 days', () => {
  it('G3-104: by create and by date change, 1,097 days are 400 and 1,096 are taken', async () => {
    const { h, g, w } = await rows.open();
    const { jobId } = await job(h, w);
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { scheduledDate: day(0), scheduledEndDate: day(1096) })), 'VALIDATION_ERROR');
      refused(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(0), scheduledEndDate: day(1096) }), 'VALIDATION_ERROR');
    });
    data(await call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { scheduledDate: day(0), scheduledEndDate: day(1095) })), 201);
    data(await call(g, 'post', `/jobs/${jobId}/dates`, w.tokens.pm1, { scheduledDate: day(0), scheduledEndDate: day(1095) }));
  });
});

describe('G3-27 a job is at one site of one client (invariant 13), over the API', () => {
  it('G3-27: no site is 400; another client\'s site, or company B\'s, is 404; the CEO alike', async () => {
    const { h, g, w } = await rows.open();
    const other = await seedClient(h, w.companyId, w.ceo.userId);
    const b = await seedOperational(h);
    await unchanged(h, [w.companyId, b.companyId], async () => {
      for (const token of [w.tokens.ceo, w.tokens.pm1]) {
        const { siteId: _siteId, ...noSite } = newJob(w);
        refused(await call(g, 'post', '/jobs', token, noSite), 'VALIDATION_ERROR', 'no site');
        refused(await call(g, 'post', '/jobs', token, newJob(w, { clientId: other })), 'NOT_FOUND', 'another client');
        refused(await call(g, 'post', '/jobs', token, newJob(w, { siteId: b.siteId, clientId: b.clientId })), 'NOT_FOUND', 'company B');
      }
    });
  });

  it('G3-91: a PM with no site and no job there is 403 at that site, and the CEO is not', async () => {
    const { h, g, w } = await rows.open();
    const { token, user } = await addUser(h, g, w.companyId, 'pm');
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', '/jobs', token, newJob(w, { assignedPmId: user.userId })), 'FORBIDDEN');
    });
    data(await call(g, 'post', '/jobs', w.tokens.ceo, newJob(w, { assignedPmId: user.userId })), 201);
    // With an open job of theirs there, they may open one (4.3, D-42).
    data(await call(g, 'post', '/jobs', token, newJob(w, { assignedPmId: user.userId })), 201);
  });
});
