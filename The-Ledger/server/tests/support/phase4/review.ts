/**
 * What the rows of part 4.3 share (spec docs/backend/phases/PHASE-4-review-centre.md 4.3 to 4.7, 9.1): the real chain,
 * a programmable fake of the effects port bound by a test-owned module so that the platform's wrapper runs, owner seeds
 * of items, the management routes, and the review token written from 4.7.
 *
 * Names the specification leaves open, assumed here: the port's token is found by its name among the review index's
 * exports, as are `readApprovalForEffects` and the other public functions by theirs; each port method is called
 * `(uow, input)` with camel-case fields; `ApprovalRefused` is made `(code, details)`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { expect } from 'vitest';
import { bind, type ModuleDeps, type ModuleRegistration } from '../../../platform/index.ts';
import type { Harness } from '../harness.ts';
import { seedShift, shifted } from '../phase3/shifts.ts';
import type { SeededUser } from '../users.ts';
import { at, type Scene } from './app.ts';
import { expense, get, intakeGate, post, report, sent, still, storedObjects, type Body, type IntakeGate, type IntakeOptions } from './intake.ts';
import { loadReview, operationalPorts, type ShiftEndedPort } from './seams.ts';
import { committed, insertRow, insertTimesheet, type SeededShift, type Values } from './seeds.ts';

export const RECORD_LOCATION = '0f000000-0000-4000-8000-00000000000a';

export async function reviewExport<T = any>(name: string): Promise<T> {
  const index = (await loadReview()) as unknown as Record<string, unknown>;
  const found = index[name];
  if (found === undefined) throw new Error(`gate: the review index exports no ${name}`);
  return found as T;
}

async function effectsToken(): Promise<any> {
  const index = (await loadReview()) as unknown as Record<string, unknown>;
  const found = Object.values(index).find((v) => (v as { name?: unknown } | null)?.name === 'review_centre.approvalEffects');
  if (found === undefined) throw new Error('gate: needs M3c: the review index exports no token named review_centre.approvalEffects');
  return found;
}

export interface EffectCall {
  readonly method: 'timesheetApproved' | 'reportApproved' | 'expenseApproved';
  readonly input: any;
  /** What `readApprovalForEffects` answered inside the approval. */
  readonly read: any;
}
/** Given the answer 4.7 requires; may change it, wait, or throw. The fake has written its audit entry by then. */
export type Plan = (answer: any, input: any) => unknown;
export interface Effects {
  readonly calls: EffectCall[];
  readonly plan: Map<string, Plan>;
  readonly of: (submissionId: unknown) => EffectCall[];
}

const record = (recordType: string) => ({ recordType, recordId: randomUUID() });

function answerFor(method: EffectCall['method'], input: any): unknown {
  if (method === 'timesheetApproved') return [record('timesheet_entry')];
  if (method === 'expenseApproved') {
    return [record('expense_entry'), ...((input.billable ?? input.billableToClient) ? [record('invoice_line_item')] : [])];
  }
  const stock: any[] = input.stockLines ?? [];
  const equipment: any[] = input.equipmentLines ?? [];
  return {
    records: [...stock.map(() => record('inventory_mutation')), ...equipment.map(() => record('equipment_usage_record'))],
    applied: {
      stockLines: stock.map((l) => ({ lineNo: l.lineNo, locationId: l.locationId ?? RECORD_LOCATION, locationName: 'Gate store', unitCost: '4321.99', currency: 'GBP' })),
      equipmentLines: equipment.map((l) => ({ lineNo: l.lineNo, costModel: 'per_hour', costRate: '8765.43', currency: 'GBP' })),
    },
  };
}

async function fakeEffects(): Promise<{ effects: Effects; module: ModuleRegistration }> {
  // Looked up when an approval happens, so that the files which approve nothing run before M3c joins.
  const read = async (uow: unknown, id: string) =>
    (await reviewExport<(uow: unknown, id: string) => Promise<unknown>>('readApprovalForEffects'))(uow, id);
  const calls: EffectCall[] = [];
  const plan = new Map<string, Plan>();
  const method = (name: EffectCall['method']) => async (uow: any, input: any) => {
    calls.push({ method: name, input, read: await read(uow, input.submissionId) });
    // The fake's own row: an audit entry of its module, which a rolled-back approval must take with it.
    await uow.audit.append({ entryType: 'gate_effect_made', sourceObjectType: 'GateRecord', sourceObjectId: input.submissionId, jobId: input.jobId });
    const answer = answerFor(name, input);
    // By job where the id is not yet known (late hours through the real accept).
    const planned = plan.get(input.submissionId) ?? plan.get(input.jobId);
    return planned === undefined ? answer : planned(answer, input);
  };
  const impl = { timesheetApproved: method('timesheetApproved'), reportApproved: method('reportApproved'), expenseApproved: method('expenseApproved') };
  const token = await effectsToken();
  return {
    effects: { calls, plan, of: (id) => calls.filter((c) => c.input.submissionId === id) },
    module: {
      name: 'financial_normalization',
      auditEntryTypes: [{ type: 'gate_effect_made', jobRequired: true }],
      providesPorts: [bind(token, () => impl)],
    } as unknown as ModuleRegistration,
  };
}

export interface Bench extends IntakeGate {
  readonly effects: Effects;
  /** A test-owned module's dependencies and its `shiftEnded`, taken at start-up. */
  readonly caller: () => { deps: ModuleDeps; shiftEnded: ShiftEndedPort };
}

export interface BenchOptions extends IntakeOptions {
  /** False: the production wiring, with no effects provider. */
  readonly effects?: boolean;
}

export async function reviewBench(h: Harness, options: BenchOptions = {}): Promise<Bench> {
  const ports = await operationalPorts();
  let taken: { deps: ModuleDeps; shiftEnded: ShiftEndedPort } | undefined;
  const caller: ModuleRegistration = {
    name: 'gate_review_caller',
    requiresPorts: [ports.shiftEnded],
    apiRouters: {
      '/gate-review-caller': (deps) => {
        taken = { deps, shiftEnded: deps.ports.get(ports.shiftEnded) };
        return Router();
      },
    },
  };
  const fake = options.effects === false ? undefined : await fakeEffects();
  const made = await intakeGate(h, {
    ...options,
    // Explicit both ways (9.1): from Phase 5 the port is required by default, and `false` leaves it optional.
    review: { ...options.review, requireApprovalEffects: fake !== undefined },
    extraModules: [caller, ...(fake === undefined ? [] : [fake.module]), ...(options.extraModules ?? [])],
  });
  const effects = fake?.effects ?? { calls: [], plan: new Map(), of: () => [] };
  return { ...made, effects, caller: () => taken! };
}

/** "Nothing was written": rows, audit, events, the fake's calls and the stored files. */
export async function unmoved(h: Harness, b: Bench, companyId: string, work: () => Promise<unknown>): Promise<void> {
  const calls = b.effects.calls.length;
  const files = storedObjects(b.root);
  await still(h, companyId, work);
  expect([b.effects.calls.length, storedObjects(b.root)]).toEqual([calls, files]);
}

// ---------------------------------------------------------------------------
// The management routes (6.2)
// ---------------------------------------------------------------------------

export type Kind = 'timesheets' | 'reports' | 'expenses';
export const view = (b: Bench, token: string, kind: Kind, id: string) => get(b.gate, token, `/${kind}/${id}`);
export const open = (b: Bench, token: string, kind: Kind, id: string) => post(b.gate, token, `/${kind}/${id}/open`);
export const approve = (b: Bench, token: string, kind: Kind, id: string, body: Body) => post(b.gate, token, `/${kind}/${id}/approve`, body);
export const reject = (b: Bench, token: string, kind: Kind, id: string, reason: string = 'Gate rejection reason') =>
  post(b.gate, token, `/${kind}/${id}/reject`, { reason });
export const withdraw = (b: Bench, token: string, id: string) => post(b.gate, token, `/me/submissions/${id}/withdraw`);
export const reviewTokenOf = async (b: Bench, token: string, kind: Kind, id: string): Promise<string> =>
  sent(await open(b, token, kind, id), 200).reviewToken;
/** Opens, then approves with that token. */
export const approveFresh = async (b: Bench, token: string, kind: Kind, id: string, more: Body = {}) =>
  approve(b, token, kind, id, { reviewToken: await reviewTokenOf(b, token, kind, id), ...more });

export async function queue(b: Bench, token: string, query = ''): Promise<{ items: any[]; approvalAvailable: boolean; limitNotices: any[]; pagination: any }> {
  const res = await get(b.gate, token, `/queue${query}`);
  const items = sent(res, 200);
  // Section 7: the items under `data`; the two others beside it, `limitNotices` on the first page only.
  return { items, approvalAvailable: res.body.approvalAvailable, limitNotices: res.body.limitNotices, pagination: res.body.pagination };
}

/** 4.7's token, written from the specification: what a client that knows the ids and flags would compute. */
export function reviewToken(submissionId: string, viewerId: string, files: readonly string[] = [], flags: ReadonlyArray<Record<string, unknown>> = []): string {
  const sorted = [...flags].sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return createHash('sha256').update(JSON.stringify({ v: 1, submissionId, viewerId, files: [...files].sort(), flags: sorted }), 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export const headerRow = async (h: Harness, id: string) =>
  (await h.ownerQuery<Record<string, any>>('SELECT * FROM review.submissions WHERE submission_id = $1', [id])).rows[0]!;

export interface TimesheetSeed {
  readonly job?: 'j1' | 'j2';
  readonly jobId?: string;
  readonly worker?: SeededUser;
  readonly assignmentId?: string;
  /** Who typed the hours in; who closed the shift. */
  readonly by?: string;
  readonly closedBy?: string;
  /** Seconds after the scene's base; one hour long unless `seconds` says otherwise. */
  readonly start?: number;
  /** The break of the shift and of the timesheet made from it. */
  readonly breakMinutes?: number;
  readonly seconds?: number;
  /** Accepted late (D-27): `held_shift_id` is the shift's own id. */
  readonly held?: true;
  readonly header?: Values;
  readonly timesheet?: Values;
  readonly pricing?: Values;
}
export interface Made {
  readonly id: string;
  readonly shift: SeededShift;
}

let slot = 0;
/** A pending timesheet written by the owner, on its own stretch of time unless `start` says otherwise. */
export async function timesheet(h: Harness, s: Scene, v: TimesheetSeed = {}): Promise<Made> {
  const job = v.job ?? 'j1';
  const worker = v.worker ?? s.worker1;
  const who = worker.userId === s.worker2.userId ? 'w2' : 'w1';
  const assignmentId = v.assignmentId ?? s.assignments[`${who}${job}` as keyof Scene['assignments']]!;
  const start = v.start ?? -8 * 86400 + (slot += 1) * 7200;
  const seconds = v.seconds ?? 3600;
  const startedAt = at(s, start);
  const made = {
    companyId: s.companyId, jobId: v.jobId ?? s[job], workerId: worker.userId, assignmentId, startedAt, endedAt: shifted(startedAt, seconds),
  };
  const shiftId = await seedShift(h, {
    ...made, ...(v.by === undefined ? {} : { recordedBy: v.by }), ...(v.breakMinutes === undefined ? {} : { breakMinutes: v.breakMinutes }),
    ...(v.closedBy === undefined ? {} : { pmClosedBy: v.closedBy, pmCloseReason: 'Gate close reason' }),
  });
  const shift: SeededShift = { ...made, shiftId };
  const gross = ((18 * seconds) / 3600).toFixed(2);
  const id = await committed(h, (client) =>
    insertTimesheet(client, s, shift, {
      ...(v.header === undefined ? {} : { header: v.header }),
      timesheet: {
        worked_seconds: seconds, recorded_by: v.by ?? worker.userId,
        ...(v.breakMinutes === undefined ? {} : { break_minutes: v.breakMinutes }),
        ...(v.closedBy === undefined ? {} : { pm_closed: true, pm_closed_by: v.closedBy, pm_close_reason: 'Gate close reason' }),
        ...(v.held ? { held_shift_id: shiftId } : {}),
        ...v.timesheet,
      },
      pricing: { worked_seconds: seconds, billable_seconds: seconds, gross_value: gross, ...v.pricing },
    }),
  );
  return { id, shift };
}

let day = 0;
/** A date no other expense of the file has, so that no flag between expenses arises unless a row asks for it. */
export const ownDate = (): string => new Date(Date.UTC(2020, 0, 1) + (day += 1) * 86_400_000).toISOString().slice(0, 10);

/** An expense sent through the intake route by `token`. */
export async function sentExpense(b: Bench, token: string, jobId: string, more: Body = {}): Promise<string> {
  const body = expense(jobId, { dateIncurred: ownDate(), ...more });
  sent(await post(b.gate, token, '/me/expenses', body));
  return body.submissionId as string;
}
export async function sentReport(b: Bench, token: string, shiftId: string, more: Body = {}): Promise<string> {
  const body = report(shiftId, more);
  sent(await post(b.gate, token, '/me/reports', body));
  return body.submissionId as string;
}

/** A direct cost (4.5a): `POST /direct-costs` takes no `offlineQueued`, so `expense()` is not its body. */
export const direct = (jobId: string, more: Body = {}): Body => ({
  submissionId: randomUUID(), jobId, amount: '12.50', category: 'travel', dateIncurred: ownDate(), description: 'Gate direct cost',
  billableToClient: false, reason: 'Gate direct reason', ...more,
});
export const addDirect = (b: Bench, token: string, body: Body) => post(b.gate, token, '/direct-costs', body);
/** Added and answered 201; the id. */
export async function sentDirect(b: Bench, token: string, jobId: string, more: Body = {}): Promise<string> {
  const body = direct(jobId, more);
  sent(await addDirect(b, token, body));
  return body.submissionId as string;
}

/** The decision the owner writes, for a state a row needs before the job that would make it is merged. */
export async function ownerDecide(h: Harness, companyId: string, id: string, status: 'approved' | 'rejected', by: string): Promise<void> {
  await committed(h, async (client) => {
    await client.query('UPDATE review.submissions SET opened_at = coalesce(opened_at, now()), opened_by = coalesce(opened_by, $2) WHERE submission_id = $1', [id, by]);
    await client.query('UPDATE review.submissions SET status = $3, decided_at = now(), decided_by = $2 WHERE submission_id = $1', [id, by, status]);
    if (status === 'rejected') await insertRow(client, 'rejections', { company_id: companyId, submission_id: id, reason: 'Gate rejection reason' });
  });
}
