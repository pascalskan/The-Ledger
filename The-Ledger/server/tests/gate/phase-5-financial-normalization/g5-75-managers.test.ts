/**
 * Phase 5 gate, part 5.4: a manager's corrections and what a manager is shown of requests (spec 9.5: G5-75, and the
 * clauses of 9.4's G5-27, 28, 31, 61 and 82 that wait for part 5.4; 4.4, 6.2, D-25, D-26, D-50).
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { seedAssignment, seedJob } from '../../support/phase3/part-2.ts';
import { rateAt } from '../../support/phase3/shifts.ts';
import { call } from '../../support/phase3/api.ts';
import { at } from '../../support/phase4/app.ts';
import { testFileStorage } from '../../support/phase4/seams.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { appModules, company5, gate5, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { approve, approvedRequest, ask, askBody, asked, reject, requestDetail } from '../../support/phase5/corrections.ts';
import { approvedCost, approvedHours, data, get5, idsOf, listed, pages, requested, shiftOf, status } from '../../support/phase5/figures.ts';
import { untouched5 } from '../../support/phase5/g4.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';
import { apiEnv } from '../../support/test-env.ts';
import { seedUser } from '../../support/users.ts';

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

/** The path of every `GET` the real modules register for the company's own people. */
type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
function routesOf(stack: Layer[], out: string[] = []): string[] {
  for (const layer of stack) {
    if (layer.route) for (const method of Object.keys(layer.route.methods)) out.push(`${method.toUpperCase()} ${layer.route.path}`);
    else if (layer.handle?.stack) routesOf(layer.handle.stack, out);
  }
  return out;
}

async function getPaths(): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), 'ledger-gate-routes-'));
  try {
    const built = await h.buildApp({
      env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), fileStorage: testFileStorage(root), modules: await appModules(),
    });
    const { apiRouters } = built.registries as unknown as { apiRouters: Array<{ namespace: string; router: { stack: Layer[] } }> };
    return apiRouters.flatMap((mounted) => routesOf(mounted.router.stack).filter((name) => name.startsWith('GET '))
      .map((name) => `${mounted.namespace}${name.slice(4) === '/' ? '' : name.slice(4)}`));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// G5-75
// ---------------------------------------------------------------------------

const RATE = '7391.17';
const NEW_RATE = '8113.57';
const OWN_RATE = '9127.41';
const OWN_NEW = '6217.93';
const WHY_LESS = 'zzq-billable-reason';
/** Rates, values and deltas of the two entries at every step, worked out by hand, and the billable reason. */
const SECRETS = [RATE, '14782.34', NEW_RATE, '16227.14', '1444.8', OWN_RATE, OWN_NEW, '2909.48', WHY_LESS];

const CEO_ONLY = ['exported', 'overlaps', 'overlapsToConfirm', 'costsToConfirm', 'hoursAboveShift', 'confirmedOwnEntry', 'resultingAmount'];

describe('G5-75 a manager’s corrections show hours, never a rate (D-26)', () => {
  it('G5-75: asked, approved, the CEO’s rate correction and the manager’s own entry: no rate, value or delta in any PM body outside the totals', async () => {
    const { w, t } = await company5(h);
    const p1 = w.pm1.userId;
    await seedWorkerProfile(h, w.companyId, p1, w.ceo.userId);
    await rateAt(h, w.companyId, p1, w.ceo.userId, OWN_RATE, '2020-01-01T00:00:00Z');
    const assignmentId = await seedAssignment(h, w.companyId, w.j1, p1, w.ceo.userId, { assignedAt: at(w, -30 * 86400) });
    const ordinary = (await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: RATE, gross: RATE, billable: 1800, reason: WHY_LESS })).record.record_id as string;
    const own = (await approvedHours(h, g, w, t.c1, {
      shift: await shiftOf(h, w, { workerId: p1, assignmentId }), rate: OWN_RATE, gross: OWN_RATE,
    })).record.record_id as string;
    const bodies: Array<[string, string]> = [];
    const seen = (label: string, res: { status: number; text: string }) => {
      expect([label, res.status < 500]).toEqual([label, true]);
      bodies.push([label, res.text]);
    };
    /** Everything P1 can read of the two entries and their requests, and the totals equal to C1's. */
    const readAll = async (label: string, requests: string[], labour: string) => {
      for (const path of ['/records', `/records/${ordinary}`, `/records/${own}`, `/records?jobId=${w.j1}`,
        '/correction-requests?status=pending', '/correction-requests?status=approved', '/correction-requests?status=rejected',
        ...requests.map((id) => `/correction-requests/${id}`)]) {
        const res = await get5(g, t.p1, path);
        expect([label, path, res.status]).toEqual([label, path, 200]);
        seen(`${label} ${path}`, res);
      }
      const ceo = await data(g, t.c1, `/jobs/${w.j1}/totals`);
      expect([label, ceo.labourCost, await data(g, t.p1, `/jobs/${w.j1}/totals`)]).toEqual([label, labour, ceo]);
    };
    await readAll('before', [], '16518.58');

    // P1 may state no rate, the current one or another: the same refusal.
    const refusals: unknown[] = [];
    for (const rate of [RATE, '1.23']) {
      const body = await askBody(g, t.p1, ordinary, { workedSeconds: 7200, billableSeconds: 7200, rate });
      await untouched5(h, w.companyId, async () => {
        const res = await ask(g, t.p1, ordinary, body);
        expect(res.status).toBe(400);
        const { requestId: _request, ...error } = res.body.error;
        refusals.push(error);
        seen(`rate ${rate}`, res);
      });
    }
    expect(refusals[1]).toEqual(refusals[0]);

    const body = await askBody(g, t.p1, ordinary, { workedSeconds: 7200, billableSeconds: 7200 });
    const answered = await ask(g, t.p1, ordinary, body);
    expect(answered.status).toBe(201);
    seen('the answer', answered);
    expect(answered.body.data.values).toEqual({ workedSeconds: 7200, billableSeconds: 7200 });
    expect(answered.body.data.valuesHidden).toBe(false);
    const requestId = body.requestId as string;
    await readAll('waiting', [requestId], '16518.58');
    const waiting = (await requestDetail(g, t.p1, requestId)).body.data;
    expect([waiting.resultingWorkedSeconds, waiting.resultingBillableSeconds, waiting.record.current]).toEqual([7200, 7200, { workedSeconds: 3600, billableSeconds: 1800 }]);
    for (const key of CEO_ONLY) expect([key, key in waiting]).toEqual([key, false]);
    await approvedRequest(g, t.c1, requestId);
    await readAll('approved', [requestId], '23909.75');
    expect((await data(g, t.p1, `/records/${ordinary}`)).current).toEqual({ workedSeconds: 7200, billableSeconds: 7200 });

    // The CEO's rate alone: hidden from the manager, and said to be.
    const rateOnly = await asked(g, t.c1, ordinary, { rate: NEW_RATE });
    const hidden = (await requestDetail(g, t.p1, rateOnly.requestId)).body.data;
    expect([hidden.values, hidden.valuesHidden]).toEqual([{}, true]);
    await readAll('rate waiting', [requestId, rateOnly.requestId], '23909.75');
    await approvedRequest(g, t.c1, rateOnly.requestId);
    await readAll('rate approved', [requestId, rateOnly.requestId], '25354.55');

    const ownOne = await asked(g, t.c1, own, { rate: OWN_NEW });
    await readAll('own waiting', [ownOne.requestId], '25354.55');
    await approvedRequest(g, t.c1, ownOne.requestId);
    await readAll('own approved', [ownOne.requestId], '22445.07');
    const refused = await approve(g, t.p1, ownOne.requestId);
    expect(refused.status).toBe(403);
    seen('approve', refused);

    for (const [label, text] of bodies) {
      for (const secret of SECRETS) expect([label, text.includes(secret) ? secret : null]).toEqual([label, null]);
    }
    // By any route of the app, with every id there is in each place. The Review Centre's own timesheet shows the
    // one who checked it what was reviewed (Phase 4 4.4, D-26): the first rates, never a corrected one.
    const rows = await h.ownerQuery<{ id: string }>(
      `SELECT submission_id AS id FROM review.submissions WHERE company_id = $1
       UNION ALL SELECT shift_id FROM review.submissions WHERE company_id = $1 AND shift_id IS NOT NULL`, [w.companyId]);
    const ids = [w.j1, w.j2, w.siteId, w.clientId, ordinary, own, requestId, rateOnly.requestId, ownOne.requestId, p1, w.worker1.userId,
      ...rows.rows.map((r) => r.id)];
    const found: string[] = [];
    let swept = 0;
    const corrected = [NEW_RATE, '16227.14', '1444.8', OWN_NEW];
    for (const path of new Set(await getPaths())) {
      const targets = /:\w+/.test(path) ? ids.map((id) => path.replace(/:\w+/g, id)) : [path];
      if (path.endsWith('/correction-requests')) targets.push(...['pending', 'approved', 'rejected'].map((s) => `${path}?status=${s}`));
      for (const target of targets) {
        const res = await call(g.gate, 'get', target, t.p1);
        if (res.status !== 200) continue;
        swept += 1;
        const secrets = path === '/review-centre/timesheets/:submissionId' ? corrected : SECRETS;
        for (const secret of secrets) if (res.text.includes(secret)) found.push(`${path} ${secret}`);
      }
    }
    expect([...new Set(found)]).toEqual([]);
    expect(swept).toBeGreaterThan(20);

    // The twin: the CEO's bodies hold them.
    const ceo = JSON.stringify([await data(g, t.c1, `/records/${ordinary}`), await data(g, t.c1, `/records/${own}`)]);
    for (const secret of SECRETS) expect([secret, ceo.includes(secret)]).toEqual([secret, true]);
  });
});

// ---------------------------------------------------------------------------
// The request list
// ---------------------------------------------------------------------------

interface Company {
  w: World;
  t: Tokens;
}
/** Expense records seeded by the owner, each of its own submitter. */
const record = (w: World, jobId: string, submitterId: string) =>
  committed(h, async (c) => {
    const id = await p5.pendingExpense(c, { companyId: w.companyId, jobId, submitterId });
    await p5.openSubmission(c, w.companyId, id, w.ceo.userId);
    await p5.approveSubmission(c, w.companyId, id, w.ceo.userId);
    return p5.expenseEntry(c, w.companyId, id);
  });
const requestsOf = async (made: Company, token: string, query: string, limit: number) =>
  (await pages(g, token, `/correction-requests?${query}`, limit)).flat().map((r: any) => r.requestId);

describe('G5-31 the request list', () => {
  it('G5-31: no status is 400; pending oldest first, the others newest first, page by page; each job’s manager sees theirs', async () => {
    const made = await company5(h);
    const { w, t } = made;
    const waiting: string[] = [];
    const rejected: string[] = [];
    const elsewhere: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      waiting.push((await requested(h, w, await record(w, w.j1, w.worker1.userId), 'void')));
      const one = await asked(g, t.p1, await record(w, w.j1, w.worker1.userId), 'void');
      expect((await reject(g, t.c1, one.requestId)).status).toBe(200);
      rejected.push(one.requestId);
    }
    elsewhere.push(await requested(h, w, await record(w, w.j2, w.worker1.userId), 'void'));
    for (const limit of [1, 2, 100]) {
      expect([limit, await requestsOf(made, t.c1, 'status=pending', limit)]).toEqual([limit, [...waiting, ...elsewhere]]);
      expect([limit, await requestsOf(made, t.c1, 'status=rejected', limit)]).toEqual([limit, [...rejected].reverse()]);
      expect([limit, await requestsOf(made, t.p1, 'status=pending', limit)]).toEqual([limit, waiting]);
    }
    expect(await requestsOf(made, t.p2, 'status=pending', 100)).toEqual(elsewhere);
    expect(await requestsOf(made, t.c1, 'status=approved', 100)).toEqual([]);
    for (const query of ['', '?status=nonsense', '?status=pending&limit=0', '?status=pending&cursor=abc']) {
      expect([query, await status(g, t.c1, `/correction-requests${query}`)]).toEqual([query, 400]);
    }
    expect((await get5(g, t.w1, '/correction-requests?status=pending')).status).toBe(403);
    expect(await status(g, t.p2, `/correction-requests/${waiting[0]}`)).toBe(404);
  });

  it('G5-31: as many statements for 50 requests of 50 people and jobs as for one', async () => {
    async function company(n: number) {
      const { w, t } = await company5(h);
      for (let i = 0; i < n; i += 1) {
        const userId = (await seedUser(h, { companyId: w.companyId, role: 'worker' })).userId;
        const jobId = await seedJob(h, w.companyId, {
          clientId: w.clientId, siteId: w.siteId, createdBy: w.ceo.userId, assignedPmId: w.pm1.userId, status: 'active', title: `Gate job ${i}`,
        });
        await requested(h, w, await record(w, jobId, userId), 'void', w.ceo.userId);
      }
      return t;
    }
    const counted = async (token: string) => {
      const spy = spyOnStatements();
      try {
        const res = await get5(g, token, '/correction-requests?status=pending&limit=100');
        return [res.body.data.length, spy.statements.length];
      } finally {
        spy.restore();
      }
    };
    const [one, fifty] = [await company(1), await company(50)];
    for (const role of ['c1', 'p1'] as const) {
      const [small, large] = [await counted(one[role]), await counted(fifty[role])];
      expect([role, small[0], large[0]]).toEqual([role, 1, 50]);
      expect([role, large[1]]).toEqual([role, small[1]]);
    }
  });
});

describe('G5-28, G5-61 the correction routes', () => {
  it('G5-28: another company’s record and request are not found, and no list holds them', async () => {
    const a = await company5(h);
    const b = await company5(h);
    const theirs = (await approvedCost(h, g, b.w, b.t.c1, { amount: '45.00' })).entry;
    const request = await asked(g, b.t.p1, theirs, 'void');
    const body = await askBody(g, b.t.c1, theirs, 'void', { requestId: randomUUID() });
    for (const token of [a.t.c1, a.t.p1]) {
      await untouched5(h, b.w.companyId, async () => {
        expect((await ask(g, token, theirs, body)).status).toBe(404);
        expect((await requestDetail(g, token, request.requestId)).status).toBe(404);
      });
      expect(idsOf(await listed(g, token))).not.toContain(theirs);
      expect(await requestsOf(a, token, 'status=pending', 100)).toEqual([]);
    }
    await untouched5(h, b.w.companyId, async () => {
      expect((await approve(g, a.t.c1, request.requestId)).status).toBe(404);
      expect((await reject(g, a.t.c1, request.requestId)).status).toBe(404);
    });
  });

  it('G5-61: the CEO-only correction routes refuse a manager with good input, on the manager’s own job and request', async () => {
    const { w, t } = await company5(h);
    const id = (await approvedCost(h, g, w, t.c1, { amount: '45.00' })).entry;
    const { requestId } = await asked(g, t.p1, id, 'void');
    await untouched5(h, w.companyId, async () => {
      for (const res of [
        await approve(g, t.p1, requestId), await reject(g, t.p1, requestId), await get5(g, t.p1, '/attention/unapplied-corrections'),
      ]) {
        expect([res.status, res.body.error?.code, res.body.data]).toEqual([403, 'FORBIDDEN', undefined]);
      }
    });
    expect((await get5(g, t.c1, '/attention/unapplied-corrections')).status).toBe(200);
    await approvedRequest(g, t.c1, requestId);
  });
});
