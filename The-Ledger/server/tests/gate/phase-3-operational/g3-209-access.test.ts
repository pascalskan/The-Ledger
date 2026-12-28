/**
 * The growing rows of part 3.1 over the routes of part 3.2: G3-12, 15, 17, 19 (and 26), 20, 31, 82, 97, 109. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.3, 6, 6.5, 9.3, 9.4.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { recordStatements } from '../../support/harness.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import {
  addUser, bench, data, gate32, job, newCancellation, newJob, newRateRequest, refused, ROUTES_32, send32, type Gate32,
} from '../../support/phase3/api-2.ts';
import { MARKERS, seedClient, seedOperational, seedSite } from '../../support/phase3/part-1.ts';
import { day, seedCancellationRequest, seedJobRate, seedRateRequest } from '../../support/phase3/part-2.ts';

let statements: ReturnType<typeof recordStatements>;
const rows = bench(async (h): Promise<Gate32> => {
  statements = recordStatements(h.pools.app);
  return gate32(h, { db: statements.pool });
});

describe('G3-12 a worker and the management routes of part 3.2', () => {
  it('G3-12: every one is 403, and no statement names the operational schema', async () => {
    const { g, w } = await rows.open();
    for (const r of ROUTES_32.filter((x) => !x.roles.includes('worker'))) {
      statements.clear();
      refused(await send32(g, r.on(w), w.tokens.worker1), 'FORBIDDEN', r.path);
      expect([r.path, statements.statements.filter((s) => /operational\s*\.|"operational"/i.test(s))]).toEqual([r.path, []]);
    }
    statements.clear();
    data(await call(g, 'get', `/workers/me/jobs?from=${day(0)}&to=${day(1)}`, w.tokens.worker1));
    expect(statements.statements.some((s) => /operational/i.test(s))).toBe(true);
  });
});

describe('G3-15, 17 what a PM reads', () => {
  it('G3-15, 17: PM2 sees PM1\'s jobs, crews and clashes by every read, and no rate', async () => {
    const { h, g, w } = await rows.open();
    for (const jobId of [w.jobs.draft, w.jobs.scheduled]) await seedJobRate(h, w.companyId, jobId, w.worker1.userId, w.ceo.userId, '5529.07');
    const reads = [
      '/jobs?limit=100', `/jobs/${w.jobs.draft}`, `/jobs/${w.jobs.scheduled}/assignments`, `/schedule?from=${day(0)}&to=${day(61)}&limit=100`,
      '/sites?limit=100', `/sites/${w.siteId}`, '/clients?limit=100', '/workers?limit=100', `/workers/${w.worker1.userId}`,
    ];
    for (const token of [w.tokens.pm1, w.tokens.pm2]) {
      for (const path of reads) {
        const res = await call(g, 'get', path, token);
        expect([path, res.status]).toEqual([path, 200]);
        const text = JSON.stringify(res.body);
        expect([path, [MARKERS.baseRate, MARKERS.secondRate, '5529.07'].filter((m) => text.includes(m))]).toEqual([path, []]);
        expect([path, /"(baseRate|overrideRate|rateCurrency|normalRate|specialRate)"/.test(text)]).toEqual([path, false]);
      }
    }
    expect((await call(g, 'get', `/workers/${w.worker1.userId}`, w.tokens.pm2)).body.data.classification).toBe('employee');
    expect((data(await call(g, 'get', '/jobs?limit=100', w.tokens.pm2)) as any[]).map((j) => j.jobId)).toEqual(
      expect.arrayContaining(Object.values(w.jobs)),
    );
    expect((data(await call(g, 'get', `/sites/${w.siteId}`, w.tokens.pm2))).accessNotes).toBe(MARKERS.accessNotes);
  });
});

describe('G3-19 company B with company A\'s ids', () => {
  it('G3-19: B\'s CEO and B\'s PM get 404 on every route that names a row of A, the PM-only ones included', async () => {
    const { h, g, w } = await rows.open();
    const companyId = (await seedOperational(h)).companyId;
    const ceo = await addUser(h, g, companyId, 'ceo');
    const pm = await addUser(h, g, companyId, 'pm');
    await unchanged(h, [w.companyId, companyId], async () => {
      for (const r of ROUTES_32) {
        const c = r.on(w);
        if (r.roles.includes('worker') || !/[0-9a-f]{8}-/.test(c.path)) continue;
        const token = r.roles.includes('ceo') ? ceo.token : pm.token;
        refused(await send32(g, c, token), 'NOT_FOUND', r.path);
      }
      refused(await call(g, 'post', '/jobs', ceo.token, newJob(w)), 'NOT_FOUND', 'a site of A');
      refused(await call(g, 'post', '/rate-requests', pm.token, newRateRequest(w)), 'NOT_FOUND', 'a job of A');
      refused(await call(g, 'post', '/cancellation-requests', pm.token, newCancellation(w.jobs.active)), 'NOT_FOUND', 'a job of A');
    });
  });

  it('G3-19: B\'s CEO naming A\'s worker or PM on B\'s own job is 404', async () => {
    const { h, g, w } = await rows.open();
    const b = await seedOperational(h);
    const { token } = await addUser(h, g, b.companyId, 'ceo');
    const own = await job(h, { ...w, ...b });
    await unchanged(h, [w.companyId, b.companyId], async () => {
      refused(await call(g, 'post', `/jobs/${own.jobId}/assignments`, token, { workerId: w.worker1.userId }), 'NOT_FOUND', 'worker');
      refused(await call(g, 'post', `/jobs/${own.jobId}/pm`, token, { assignedPmId: w.pm1.userId }), 'NOT_FOUND', 'PM');
      refused(
        await call(g, 'post', '/jobs', token, { ...newJob(w), siteId: b.siteId, clientId: b.clientId, assignedPmId: w.pm1.userId }),
        'NOT_FOUND', 'PM of a new job',
      );
    });
  });
  // G3-26, the same between the demo company and a real one, is in g3-213-review.test.ts.
});

describe('G3-20 what a PM may not do', () => {
  it('G3-20: a job at a site not theirs, a PM change, an archive, a special rate, an active cancellation: 403', async () => {
    const { h, g, w } = await rows.open();
    const away = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm2.userId });
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { siteId: away })), 'FORBIDDEN');
      refused(await call(g, 'post', `/jobs/${w.jobs.draft}/pm`, w.tokens.pm1, { assignedPmId: w.pm2.userId }), 'FORBIDDEN');
      refused(await call(g, 'post', `/sites/${w.emptySiteId}/archive`, w.tokens.pm1), 'FORBIDDEN');
      refused(
        await call(g, 'post', `/jobs/${w.jobs.draft}/assignments/${w.assignments.draft}/rate`, w.tokens.pm1, { rate: '1.00' }),
        'FORBIDDEN',
      );
      refused(await call(g, 'post', `/jobs/${w.jobs.active}/cancel`, w.tokens.pm1, { reason: 'Gate' }), 'FORBIDDEN');
    });
    // T: a job there that they manage and that is still open (D-42).
    await job(h, w, { siteId: away, status: 'active', assignedPmId: w.pm1.userId });
    data(await call(g, 'post', '/jobs', w.tokens.pm1, newJob(w, { siteId: away })), 201);
  });
});

describe('G3-31 an archived site', () => {
  it('G3-31: every write on it is SITE_ARCHIVED, and a new job there SITE_NOT_ACTIVE', async () => {
    const { h, g, w } = await rows.open();
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    data(await call(g, 'post', `/sites/${siteId}/archive`, w.tokens.ceo));
    await unchanged(h, [w.companyId], async () => {
      for (const [method, path, body] of [
        ['patch', `/sites/${siteId}`, { name: 'Gate other' }],
        ['post', `/sites/${siteId}/status`, { status: 'inactive' }],
        ['post', `/sites/${siteId}/pm`, { assignedPmId: w.pm2.userId }],
        ['post', `/sites/${siteId}/contacts`, { contactId: randomUUID(), kind: 'site', name: 'Gate late' }],
      ] as const) {
        refused(await call(g, method, path, w.tokens.ceo, body), 'SITE_ARCHIVED', path);
      }
      refused(await call(g, 'post', '/jobs', w.tokens.ceo, newJob(w, { siteId })), 'SITE_NOT_ACTIVE');
    });
  });
});

describe('G3-82 a job gives its PM no right over the client', () => {
  it('G3-82: P2 with a job on a site of P1\'s client edits nothing of the client', async () => {
    const { h, g, w } = await rows.open();
    const clientId = await seedClient(h, w.companyId, w.pm1.userId);
    const siteId = await seedSite(h, w.companyId, clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    await job(h, w, { siteId, clientId, assignedPmId: w.pm2.userId });
    await unchanged(h, [w.companyId], async () => {
      expect(data(await call(g, 'get', `/clients/${clientId}`, w.tokens.pm2)).mayChange).toBe(false);
      refused(await call(g, 'patch', `/clients/${clientId}`, w.tokens.pm2, { name: 'Gate P2' }), 'FORBIDDEN');
    });
  });
});

describe('G3-97 PM2 takes nothing by writing to P1\'s rows', () => {
  it('G3-97: an id of P1\'s job reused is 409, and afterwards P2 still changes nothing', async () => {
    const { h, g, w } = await rows.open();
    await unchanged(h, [w.companyId], async () => {
      refused(await call(g, 'post', '/jobs', w.tokens.pm2, newJob(w, { jobId: w.jobs.draft, assignedPmId: w.pm2.userId })), 'ID_IN_USE');
      refused(
        await call(g, 'post', '/rate-requests', w.tokens.pm2, newRateRequest(w, { requestId: w.rateRequestId })),
        'ID_IN_USE',
      );
      refused(await call(g, 'patch', `/jobs/${w.jobs.draft}`, w.tokens.pm2, { title: 'Gate P2' }), 'FORBIDDEN');
      refused(await call(g, 'post', `/jobs/${w.jobs.draft}/assignments`, w.tokens.pm2, { workerId: w.worker2.userId }), 'FORBIDDEN');
      refused(await call(g, 'post', `/jobs/${w.jobs.draft}/dates`, w.tokens.pm2, { scheduledDate: day(970), scheduledEndDate: null }), 'FORBIDDEN');
      refused(await call(g, 'post', `/jobs/${w.jobs.pending_closure}/reopen`, w.tokens.pm2, {}), 'FORBIDDEN');
    });
  });
});

describe('G3-109 the lists of part 3.2, one row a page', () => {
  it.each([
    ['jobs', '/jobs', 'jobId', 'ceo'],
    ['the schedule', `/schedule?from=${day(0)}&to=${day(61)}`, 'jobId', 'ceo'],
    ['my jobs', `/workers/me/jobs?from=${day(0)}&to=${day(61)}`, 'jobId', 'worker1'],
    ['assignments', null, 'assignmentId', 'ceo'],
    ['rate requests', '/rate-requests', 'requestId', 'ceo'],
    ['cancellation requests', '/cancellation-requests', 'requestId', 'ceo'],
  ] as const)('G3-109: %s give each row once, in the order of one whole page', async (_what, path, key, who) => {
    const { h, g, w } = await rows.open();
    // Three more of each, on one date and at one instant, so that only the second key orders them.
    const same = await Promise.all([0, 1, 2].map(() => job(h, w, { from: day(5), status: 'scheduled', workers: [w.worker1.userId] })));
    for (const made of same) {
      await seedRateRequest(h, w.companyId, { kind: 'special', jobId: made.jobId, workerId: w.worker1.userId, requestedBy: w.pm1.userId, requestedAt: '2026-01-02T03:04:05.000006Z' });
      await seedCancellationRequest(h, w.companyId, { jobId: made.jobId, requestedBy: w.pm1.userId, requestedAt: '2026-01-02T03:04:05.000006Z' });
    }
    const crew = await job(h, w, { workers: [w.worker1.userId, w.worker2.userId] });
    const url = path ?? `/jobs/${crew.jobId}/assignments`;
    const paged = (await everyRow(g, url, w.tokens[who], 1)).map((r) => String(r[key]));
    const whole = (await everyRow(g, url, w.tokens[who], 100)).map((r) => String(r[key]));
    expect(whole.length).toBeGreaterThan(1);
    expect(paged).toEqual(whole);
    expect(new Set(paged).size).toBe(paged.length);
    const first = await call(g, 'get', `${url}${url.includes('?') ? '&' : '?'}limit=1`, w.tokens[who]);
    const cursor = first.body.pagination.nextCursor as string;
    expect(Buffer.from(cursor, 'base64url').toString('utf8')).not.toMatch(/gate|marker/i);
  });
});
