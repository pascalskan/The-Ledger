/**
 * Phase 5 gate, part 5.3: who reads what (spec 9.4: G5-26, 27, 28, 61; 4.3, 4.4, 6.1, 6.2). Records are made through
 * the real approve routes from figures of markers that nothing else holds; corrections are seeded by the owner.
 */
import { ukDay } from '../../support/phase5/payroll.ts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createPortalModule } from '../../../modules/portal/index.ts';
import { portalToken } from '../../support/keys.ts';
import { gateClock } from '../../support/phase2/clock.ts';
import { apiEnv } from '../../support/test-env.ts';
import { call } from '../../support/phase3/api.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { testFileStorage } from '../../support/phase4/seams.ts';
import { seedItem, seedMovement, seedAsset } from '../../support/phase4a/seeds.ts';
import { appModules, company5, footprint, gate5, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import {
  approvedCost, approvedHours, approvedUsage, corrected, data, get5, idsOf, listed, requested, shiftOf, status,
} from '../../support/phase5/figures.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';

const RATE = '7391.17';
const TWICE = '14782.34';
const NEW_RATE = '8113.57';
const RISE = '722.40';
const ASKED_RATE = '9127.41';
const UNIT = '4321.9876';
const ASSET_RATE = '8765.43';
const DIRECT = '6123.45';
const WHY_LESS = 'zzq-billable-reason';
const DIRECT_WHY = 'zzq-direct-reason';
/** What a manager may never be given of a labour record (D-26), and its payroll facts. */
const LABOUR_SECRETS = [RATE, TWICE, NEW_RATE, RISE, ASKED_RATE, WHY_LESS];

interface Company {
  w: World;
  t: Tokens;
  /** P1's job: W1 one hour (corrected and billable lowered), W1 two hours (exported, a request waiting). */
  one: string;
  two: string;
  payrollRecordId: string;
  stock: string;
  equipment: string;
  cost: string;
  line: string;
  direct: string;
  /** P2's job: W2's hour. */
  other: string;
}

let h: Harness;
let g: Gate5;
let a: Company;
let b: Company;

async function company(): Promise<Company> {
  const { w, t } = await company5(h);
  const one = await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: RATE, gross: RATE, billable: 1800, reason: WHY_LESS });
  const two = await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w, { hours: 2 }), rate: RATE, gross: TWICE });
  const other = await approvedHours(h, g, w, t.c1, {
    shift: await shiftOf(h, w, { jobId: w.j2, workerId: w.worker2.userId, assignmentId: await assign(w) }), rate: '6217.93', gross: '6217.93',
  });
  const item = await seedItem(h, w, { cost: UNIT, name: 'Gate dear item' });
  await seedMovement(h, w as never, { itemId: item, locationId: w.depot, quantity: '10' });
  const asset = (await seedAsset(h, w, { rate: ASSET_RATE })).assetId;
  const used = await approvedUsage(h, g, t.c1, await shiftOf(h, w), { stock: [{ itemId: item, quantity: '2' }], equipment: [{ assetId: asset, minutes: 90 }] });
  const cost = await approvedCost(h, g, w, t.c1, { amount: '12.50', billable: true });
  const direct = await approvedCost(h, g, w, t.c2, { amount: DIRECT, submitterId: w.ceo.userId, directReason: DIRECT_WHY, description: 'zzq-direct-text' });
  await corrected(h, w, one.record.record_id, { new_unit_value: NEW_RATE });
  await requested(h, w, two.record.record_id, { new_unit_value: ASKED_RATE });
  const paid = await committed(h, (c) => p5.payrollExport(c, { companyId: w.companyId, createdBy: w.ceo.userId, recordIds: [two.record.record_id] }));
  return {
    w, t, one: one.record.record_id, two: two.record.record_id, other: other.record.record_id, payrollRecordId: paid.payrollRecordIds[0]!,
    stock: used.find((r) => r.record_type === 'inventory_mutation')!.record_id,
    equipment: used.find((r) => r.record_type === 'equipment_usage_record')!.record_id,
    cost: cost.entry, line: cost.line!, direct: direct.entry,
  };
}
/** W2 is assigned to J2 for the other manager's record. */
async function assign(w: World): Promise<string> {
  const id = randomUUID();
  await h.ownerQuery('INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by) VALUES ($1, $2, $3, $4, $5)',
    [w.companyId, id, w.j2, w.worker2.userId, w.ceo.userId]);
  return id;
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
  a = await company();
  b = await company();
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

// ---------------------------------------------------------------------------
// The routes of 6.1
// ---------------------------------------------------------------------------

type Method = 'get' | 'post';
/** 6.1, typed from the table: method, path, the part that builds it, whether a PM is admitted. */
const ROUTES: ReadonlyArray<readonly [Method, string, '5.3' | '5.4' | '5.5', boolean]> = [
  ['get', '/records', '5.3', true],
  ['get', '/records/:recordId', '5.3', true],
  ['get', '/jobs/:jobId/totals', '5.3', true],
  ['get', '/attention/unapplied-usage', '5.3', false],
  ['post', '/records/:recordId/correction-requests', '5.4', true],
  ['get', '/correction-requests', '5.4', true],
  ['get', '/correction-requests/:requestId', '5.4', true],
  ['post', '/correction-requests/:requestId/approve', '5.4', false],
  ['post', '/correction-requests/:requestId/reject', '5.4', false],
  ['get', '/attention/unapplied-corrections', '5.4', false],
  ['get', '/payroll/unexported', '5.5', false],
  ['post', '/payroll/exports', '5.5', false],
  ['get', '/payroll/exports', '5.5', false],
  ['get', '/payroll/exports/:exportId', '5.5', false],
  ['get', '/payroll/exports/:exportId/file', '5.5', false],
  ['get', '/payroll/corrections', '5.5', false],
];
const nameOf = (method: string, path: string) => `${method.toUpperCase()} ${path}`;

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
function routesOf(stack: Layer[], out: string[] = []): string[] {
  for (const layer of stack) {
    if (layer.route) for (const method of Object.keys(layer.route.methods)) out.push(nameOf(method, layer.route.path));
    else if (layer.handle?.stack) routesOf(layer.handle.stack, out);
  }
  return out;
}

/** Every route the real modules register, by namespace. */
async function registered(): Promise<{ financial: string[]; all: Array<[string, string, string]>; portal: string[] }> {
  const root = mkdtempSync(join(tmpdir(), 'ledger-gate-routes-'));
  try {
    const modules = [...(await appModules()), createPortalModule()];
    // The same registrations, built where the registries can be read.
    const built = await h.buildApp({
      env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), fileStorage: testFileStorage(root), modules,
    });
    const registries = built.registries as unknown as {
      apiRouters: Array<{ module: string; namespace: string; router: { stack: Layer[] } }>; portalRouters: Array<{ namespace: string }>;
    };
    const all: Array<[string, string, string]> = [];
    for (const mounted of registries.apiRouters) {
      for (const name of routesOf(mounted.router.stack)) {
        const [method, path] = name.split(' ') as [string, string];
        all.push([mounted.module, method, `${mounted.namespace}${path === '/' ? '' : path}`]);
      }
    }
    return {
      financial: registries.apiRouters.filter((m) => m.module === 'financial_normalization').flatMap((m) => routesOf(m.router.stack)),
      all,
      portal: registries.portalRouters.map((m) => m.namespace).sort(),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const filled = (path: string, x: Company) =>
  path.replace(':recordId', x.one).replace(':jobId', x.w.j1).replace(':requestId', randomUUID()).replace(':exportId', randomUUID());
const nonsense = (path: string) => `${path.replace(/:\w+/g, 'not-an-id')}?type=nonsense&limit=0`;
const send = (method: Method, path: string, token: string | undefined) =>
  call(g.gate, method, `/financial${path}`, token, method === 'get' ? undefined : {});

describe('G5-61 every route of /financial is listed, and a CEO-only one refuses a PM', () => {
  it('G5-61: the registered routes are among those of 6.1, and all of them are there', async () => {
    const found = (await registered()).financial;
    expect(found.filter((name) => !ROUTES.some(([m, p]) => nameOf(m, p) === name))).toEqual([]);
    expect(ROUTES.map(([m, p]) => nameOf(m, p)).filter((name) => !found.includes(name))).toEqual([]);
  });

  it('G5-61: each CEO-only route that is registered answers P1 403, with no pay, classification or export id; the CEO is not refused', async () => {
    const found = (await registered()).financial;
    const only = ROUTES.filter(([m, p, , pm]) => !pm && found.includes(nameOf(m, p)));
    expect(only.length).toBeGreaterThan(0);
    const before = await footprint(h, a.w.companyId);
    for (const [method, path] of only) {
      const res = await send(method, filled(path, a), a.t.p1);
      expect([nameOf(method, path), res.status, res.body.error?.code, res.body.data]).toEqual([nameOf(method, path), 403, 'FORBIDDEN', undefined]);
      for (const secret of [...LABOUR_SECRETS, 'classification', a.payrollRecordId, 'exportId']) expect(res.text).not.toContain(secret);
      // The CEO is let in. Later parts' routes are given made-up ids here, so only one without an id must answer 200.
      // The one read that needs its query.
      const good = path === '/payroll/unexported' ? `${path}?periodEnd=${ukDay()}` : filled(path, a);
      const twin = await send(method, good, a.t.c1);
      expect([nameOf(method, path), [401, 403].includes(twin.status)]).toEqual([nameOf(method, path), false]);
      if (method === 'get' && !path.includes(':')) expect([nameOf(method, path), twin.status]).toEqual([nameOf(method, path), 200]);
    }
    expect(await footprint(h, a.w.companyId)).toEqual(before);
  });
});

/** Every `GET` of the app, with every id there is in each place, as one person: none may hold a marker. */
async function sweep(all: Array<[string, string, string]>, token: string, secrets: readonly string[], allowed: readonly string[] = []): Promise<void> {
  const submissions = await h.ownerQuery<{ submission_id: string; shift_id: string | null }>(
    'SELECT submission_id, shift_id FROM review.submissions WHERE company_id = $1', [a.w.companyId]);
  const ids = [a.w.j1, a.w.j2, a.w.siteId, a.w.clientId, a.one, a.two, a.cost, a.direct, a.stock, a.w.worker1.userId, ...a.w.items, ...a.w.assets,
    ...submissions.rows.map((r) => r.submission_id), ...submissions.rows.flatMap((r) => (r.shift_id === null ? [] : [r.shift_id]))];
  let answered = 0;
  const seen = new Set<string>();
  const found: string[] = [];
  for (const [, method, path] of all) {
    if (method !== 'GET' || seen.has(path)) continue;
    seen.add(path);
    for (const id of /:\w+/.test(path) ? ids : ['']) {
      const res = await call(g.gate, 'get', path.replace(/:\w+/g, id), token);
      if (res.status !== 200) continue;
      answered += 1;
      for (const secret of secrets) if (res.text.includes(secret) && !allowed.includes(`${path} ${secret}`)) found.push(`${path} ${secret}`);
    }
  }
  expect([...new Set(found)]).toEqual([]);
  // The sweep reached something: the person's own views answer.
  expect(answered).toBeGreaterThan(5);
}

describe('G5-26 a worker and a portal reach nothing', () => {
  it('G5-26: every registered /financial route answers W1 403 before anything is read, and a portal token or none gets nothing', async () => {
    const found = (await registered()).financial;
    const there = ROUTES.filter(([m, p]) => found.includes(nameOf(m, p)));
    const portal = portalToken({ portalAccountId: randomUUID(), companyId: a.w.companyId, clientId: a.w.clientId });
    const before = await footprint(h, a.w.companyId);
    for (const [method, path] of there) {
      // Good ids, then ids and a query no one may use: the role is asked first.
      for (const target of [filled(path, a), nonsense(path)]) {
        const res = await send(method, target, a.t.w1);
        expect([target, res.status, res.body.error?.code, res.body.data]).toEqual([target, 403, 'FORBIDDEN', undefined]);
        for (const token of [portal, undefined]) {
          const none = await send(method, target, token);
          expect([target, [401, 403].includes(none.status), none.body.data]).toEqual([target, true, undefined]);
        }
      }
    }
    expect(await footprint(h, a.w.companyId)).toEqual(before);
  });

  it('G5-26: no worker response of any route of the app, and no portal route, holds a financial figure or reason', async () => {
    const { all, portal } = await registered();
    // Phase 6a §6.1. A worker's token is refused by every portal route: G6a-04.
    expect(portal).toEqual(['/auth', '/dashboard', '/documents', '/jobs', '/me', '/requests', '/sites']);
    await sweep(all, a.t.w1, [...LABOUR_SECRETS, UNIT, ASSET_RATE, DIRECT, DIRECT_WHY, 'zzq-direct-text', a.payrollRecordId]);
  });});

// ---------------------------------------------------------------------------
// G5-27
// ---------------------------------------------------------------------------

const HEAD = ['recordId', 'recordType', 'jobId', 'jobTitle', 'worker', 'isDirect', 'addedBy', 'submissionId', 'lineNo', 'currency', 'status',
  'sequence', 'pendingRequestId', 'approvedBy', 'approvedAt', 'detail', 'current', 'charge'];
const MONEY = ['originalAmount', 'currentAmount'];
const DETAIL: Record<string, string[]> = {
  timesheet_entry: ['shiftId', 'startedAt', 'endedAt', 'workDate', 'breakMinutes', 'workedSeconds', 'billableSeconds', 'pmClosed', 'classification'],
  inventory_mutation: ['stockItemId', 'stockItemName', 'quantity', 'unit', 'locationId', 'locationName', 'unitCost'],
  equipment_usage_record: ['assetId', 'assetName', 'durationMinutes', 'costModel', 'costRate'],
  expense_entry: ['category', 'dateIncurred', 'description', 'billableToClient', 'receiptFileId', 'receiptOverrideReason', 'directReason'],
  invoice_line_item: ['sourceRecordId', 'description', 'inclusionStatus'],
};
const CURRENT: Record<string, string[] | null> = {
  timesheet_entry: ['workedSeconds', 'billableSeconds'], inventory_mutation: ['quantity', 'unitCost'],
  equipment_usage_record: ['durationMinutes', 'costRate'], expense_entry: ['category', 'dateIncurred', 'description'], invoice_line_item: null,
};
const PRICE = ['rate', 'rateSource', 'billableAdjustmentReason'];
const keys = (value: object) => Object.keys(value).sort();
const set = (...names: string[]) => [...names].sort();

function shaped(record: any, role: 'ceo' | 'pm', extra: string[] = []): void {
  const type = record.recordType as string;
  const labour = type === 'timesheet_entry';
  const whole = role === 'ceo' || !labour;
  const label = `${role} ${type}`;
  expect([label, keys(record)]).toEqual([label, set(...HEAD, ...(whole ? MONEY : []), ...(role === 'ceo' ? ['payrollRecordId'] : []), ...extra)]);
  expect([label, keys(record.detail)]).toEqual([label, set(...DETAIL[type]!, ...(labour && role === 'ceo' ? PRICE : []))]);
  if (CURRENT[type] === null) expect(record.current).toBeNull();
  else expect([label, keys(record.current)]).toEqual([label, set(...CURRENT[type]!, ...(labour && role === 'ceo' ? ['rate'] : []))]);
}

/** Every `/financial` body a person can ask for about J1. */
async function everything(token: string, x: Company): Promise<string> {
  const paths = ['/records', `/records?jobId=${x.w.j1}`, '/records?type=timesheet_entry', '/records?status=adjusted', '/records?status=normalized',
    `/records?workerId=${x.w.worker1.userId}`, '/records?limit=1', `/jobs/${x.w.j1}/totals`,
    ...[x.one, x.two, x.stock, x.equipment, x.cost, x.line, x.direct].map((id) => `/records/${id}`)];
  let text = '';
  for (const path of paths) {
    const res = await get5(g, token, path);
    expect([path, res.status]).toEqual([path, 200]);
    text += res.text;
  }
  return text;
}

describe('G5-27 a manager sees hours, never a rate or the value of a labour record', () => {
  it('G5-27: P1’s bodies hold no rate, labour value, billable reason or payroll fact, with the classification as frozen; C1’s hold all', async () => {
    // Changed after approval: the entries keep what was frozen.
    await h.ownerQuery(`UPDATE operational.worker_profiles SET classification = 'contractor' WHERE company_id = $1 AND user_id = $2`, [a.w.companyId, a.w.worker1.userId]);
    const manager = await everything(a.t.p1, a);
    for (const secret of [...LABOUR_SECRETS, a.payrollRecordId, 'payrollRecordId', 'exported']) {
      expect([secret, manager.includes(secret)]).toEqual([secret, false]);
    }
    expect(manager).toContain('"classification":"employee"');
    expect(manager).not.toContain('contractor');
    const ceo = await everything(a.t.c1, a);
    for (const secret of [...LABOUR_SECRETS, a.payrollRecordId]) expect([secret, ceo.includes(secret)]).toEqual([secret, true]);
    expect(ceo).not.toContain('contractor');
  });

  it('G5-27: and by no other route of the app is P1 given a rate, a labour value, the billable reason or a payroll record', async () => {
    // Phase 4 4.4: a manager sees the price of a timesheet they could check, as it was reviewed. Nothing a correction
    // or an export added, and no other route.
    const reviewed = [RATE, TWICE, WHY_LESS].map((secret) => `/review-centre/timesheets/:submissionId ${secret}`);
    await sweep((await registered()).all, a.t.p1, [...LABOUR_SECRETS, a.payrollRecordId], reviewed);
  }, 180_000);

  it('G5-27: each record type has exactly the keys of 6.2 for its reader, in the detail and in the list', async () => {
    for (const [role, token] of [['pm', a.t.p1], ['ceo', a.t.c1]] as const) {
      for (const id of [a.one, a.two, a.stock, a.equipment, a.cost, a.line, a.direct]) {
        shaped(await data(g, token, `/records/${id}`), role, ['corrections', 'requests']);
      }
      for (const record of await listed(g, token, `/records?jobId=${a.w.j1}`)) shaped(record, role);
    }
    const hours = await data(g, a.t.p1, `/records/${a.one}`);
    expect(hours.current).toEqual({ workedSeconds: 3600, billableSeconds: 1800 });
    expect([hours.detail.workedSeconds, hours.detail.billableSeconds]).toEqual([3600, 1800]);
    // Unit costs and equipment rates are the manager's own to see (D-43).
    expect((await data(g, a.t.p1, `/records/${a.stock}`)).detail.unitCost).toBe(UNIT);
    expect((await data(g, a.t.p1, `/records/${a.equipment}`)).detail.costRate).toBe(ASSET_RATE);
  });

  it('G5-27: a correction and a request of a labour record lose the four amounts and the rate, and the request says so', async () => {
    const one = await data(g, a.t.p1, `/records/${a.one}`);
    const bare = ['correctionId', 'requestId', 'sequence', 'kind', 'correctedQuantity', 'correctedWorkedSeconds', 'previousCategory', 'correctedCategory',
      'previousDateIncurred', 'correctedDateIncurred', 'previousDescription', 'correctedDescription', 'reason', 'approvedBy', 'approvedAt'];
    expect(one.corrections.map(keys)).toEqual([set(...bare)]);
    const full = await data(g, a.t.c1, `/records/${a.one}`);
    expect(full.corrections.map(keys)).toEqual([set(...bare, 'previousAmount', 'correctedAmount', 'delta', 'correctedUnitValue')]);
    expect(full.corrections[0]).toMatchObject({ previousAmount: RATE, correctedAmount: NEW_RATE, delta: RISE, correctedUnitValue: NEW_RATE });
    const theirs = (await data(g, a.t.p1, `/records/${a.two}`)).requests;
    expect(theirs).toHaveLength(1);
    expect(theirs[0].values).not.toHaveProperty('rate');
    expect(theirs[0].valuesHidden).toBe(true);
    const own = (await data(g, a.t.c1, `/records/${a.two}`)).requests;
    expect(own[0].values).toEqual({ rate: ASKED_RATE });
    expect(own[0]).not.toHaveProperty('valuesHidden');
  });

  it('G5-27: P1 may not filter by a payroll record; C1 may', async () => {
    for (const id of [a.payrollRecordId, randomUUID()]) expect(await status(g, a.t.p1, `/records?payrollRecordId=${id}`)).toBe(403);
    expect(idsOf(await listed(g, a.t.c1, `/records?payrollRecordId=${a.payrollRecordId}`))).toEqual([a.two]);
  });

  it('G5-27: P1 finds nothing of J2, though the job is seen; after J1 passes to P2 it follows the manager', async () => {
    for (const path of [`/records/${a.other}`, `/jobs/${a.w.j2}/totals`, `/records?jobId=${a.w.j2}`]) {
      expect([path, await status(g, a.t.p1, path)]).toEqual([path, 404]);
      expect([path, await status(g, a.t.p2, path)]).toEqual([path, 200]);
    }
    expect(idsOf(await listed(g, a.t.p1))).not.toContain(a.other);
    const move = (pm: string) => h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $3, updated_at = now() WHERE company_id = $1 AND job_id = $2', [a.w.companyId, a.w.j1, pm]);
    const paths = [`/records/${a.one}`, `/jobs/${a.w.j1}/totals`, `/records?jobId=${a.w.j1}`];
    for (const path of paths) expect([path, await status(g, a.t.p2, path)]).toEqual([path, 404]);
    await move(a.w.pm2.userId);
    try {
      for (const path of paths) expect([path, await status(g, a.t.p1, path), await status(g, a.t.p2, path)]).toEqual([path, 404, 200]);
      expect(await listed(g, a.t.p1)).toEqual([]);
    } finally {
      await move(a.w.pm1.userId);
    }
  });
});

describe('G5-28 nothing of another company', () => {
  const theirs = () => [b.one, b.two, b.other, b.stock, b.equipment, b.cost, b.line, b.direct, b.w.j1, b.w.j2, b.w.worker1.userId, b.payrollRecordId, b.w.companyId];

  it('G5-28: no list or total of A holds anything of B, and B’s ids are not found in a path or a job filter', async () => {
    for (const token of [a.t.c1, a.t.p1]) {
      const rows = JSON.stringify(await listed(g, token));
      for (const id of theirs()) expect(rows).not.toContain(id);
      for (const path of [`/records/${b.one}`, `/records/${b.cost}`, `/jobs/${b.w.j1}/totals`, `/records?jobId=${b.w.j1}`]) {
        expect([path, await status(g, token, path)]).toEqual([path, 404]);
      }
      const unapplied = JSON.stringify((await get5(g, token, '/attention/unapplied-usage')).body);
      for (const id of theirs()) expect(unapplied).not.toContain(id);
    }
    // 6.4 does not say whether another company's worker or payroll record as a filter is empty or not found.
    for (const path of [`/records?workerId=${b.w.worker1.userId}`, `/records?payrollRecordId=${b.payrollRecordId}`]) {
      const res = await get5(g, a.t.c1, path);
      expect([path, res.status === 404 || (res.status === 200 && res.body.data.length === 0)]).toEqual([path, true]);
    }
    // The twin: B's own CEO finds them.
    expect((await data(g, b.t.c1, `/records/${b.one}`)).recordId).toBe(b.one);
  });
});
