/**
 * What the rows of part 5.3 share (spec docs/backend/phases/PHASE-5-financial-normalization.md 9.4): records made
 * through the real approve routes from submissions seeded with chosen figures, corrections seeded by the owner (the
 * correction routes are part 5.4's), and the reads of `/api/v1/financial`.
 */
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { call } from '../phase3/api.ts';
import { seedShift } from '../phase3/shifts.ts';
import { at } from '../phase4/app.ts';
import { committed, insertTimesheet, type SeededShift } from '../phase4/seeds.ts';
import { approval, approved, recordsOf, type Gate5, type Row5 } from './app.ts';
import * as p5 from './seeds.ts';
import type { World } from './world.ts';

export const get5 = (g: Gate5, token: string, path: string) => call(g.gate, 'get', `/financial${path}`, token);

/** A `200` and its body. */
export async function read(g: Gate5, token: string, path: string): Promise<any> {
  const res = await get5(g, token, path);
  expect([path, res.status, res.body?.error?.code]).toEqual([path, 200, undefined]);
  return res.body;
}
export const data = async (g: Gate5, token: string, path: string): Promise<any> => (await read(g, token, path)).data;
export const status = async (g: Gate5, token: string, path: string) => (await get5(g, token, path)).status;

/** Every page of a list, following `nextCursor`. */
export async function pages(g: Gate5, token: string, path: string, limit: number): Promise<any[][]> {
  const out: any[][] = [];
  let cursor: string | null = null;
  const join = path.includes('?') ? '&' : '?';
  do {
    const body: any = await read(g, token, `${path}${join}limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
    out.push(body.data);
    cursor = body.pagination.nextCursor ?? null;
    expect(body.pagination.hasMore).toBe(cursor !== null);
    expect(out.length).toBeLessThan(200);
  } while (cursor !== null);
  return out;
}
export const listed = async (g: Gate5, token: string, path = '/records'): Promise<any[]> => (await pages(g, token, path, 100)).flat();
export const idsOf = (rows: ReadonlyArray<{ recordId: string }>) => rows.map((row) => row.recordId).sort();

let taken = 0;
/** An ended shift of `hours`, on a stretch of its own before the scene's base. */
export async function shiftOf(
  h: Harness, w: World,
  more: { hours?: number; workerId?: string; jobId?: string; assignmentId?: string } = {},
): Promise<SeededShift> {
  const hours = more.hours ?? 1;
  // Each stretch ends an hour before the one made before it begins, however long it is.
  const from = -(taken += (hours + 1) * 3600);
  const made = {
    companyId: w.companyId, jobId: more.jobId ?? w.j1, workerId: more.workerId ?? w.worker1.userId,
    assignmentId: more.assignmentId ?? w.assignments.w1j1, startedAt: at(w, from), endedAt: at(w, from + hours * 3600),
  };
  return { ...made, shiftId: await seedShift(h, made) };
}

export interface Hours {
  readonly shift: SeededShift;
  readonly rate: string;
  /** Rate × worked time, worked out by hand. */
  readonly gross: string;
  readonly billable?: number;
  readonly reason?: string;
  readonly timesheet?: Record<string, unknown>;
}
/** A timesheet waiting at these figures, approved by `token`; its one record. */
export async function approvedHours(h: Harness, g: Gate5, w: World, token: string, v: Hours): Promise<{ submissionId: string; record: Row5 }> {
  const worked = (new Date(v.shift.endedAt).getTime() - new Date(v.shift.startedAt).getTime()) / 1000;
  const submissionId = await committed(h, (c) =>
    insertTimesheet(c, w, v.shift, {
      timesheet: { worked_seconds: worked, ...v.timesheet },
      pricing: { worked_seconds: worked, billable_seconds: worked, rate: v.rate, gross_value: v.gross },
    }),
  );
  await approved(g, token, 'timesheets', submissionId,
    v.billable === undefined ? {} : { billableSeconds: v.billable, billableAdjustmentReason: v.reason });
  const [record] = await recordsOf(h, submissionId);
  return { submissionId, record: record! };
}

export interface Cost {
  readonly amount: string;
  readonly jobId?: string;
  readonly submitterId?: string;
  readonly billable?: boolean;
  readonly currency?: string;
  readonly directReason?: string;
  readonly description?: string;
}
/** A cost waiting, approved by `token` with the reason a missing receipt needs above an amount. */
export async function approvedCost(
  h: Harness, g: Gate5, w: World, token: string, v: Cost,
): Promise<{ submissionId: string; entry: string; line: string | null }> {
  const submissionId = await committed(h, (c) =>
    p5.pendingExpense(c, {
      companyId: w.companyId, jobId: v.jobId ?? w.j1, submitterId: v.submitterId ?? w.worker1.userId, amount: v.amount,
      billable: v.billable ?? false, currency: v.currency, directReason: v.directReason, description: v.description,
    }),
  );
  let res = await approval(g, token, 'expenses', submissionId);
  if (res.body?.error?.code === 'RECEIPT_REASON_REQUIRED') {
    res = await approval(g, token, 'expenses', submissionId, { receiptOverrideReason: 'Gate receipt reason' });
  }
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined]);
  const made = await recordsOf(h, submissionId);
  return {
    submissionId,
    entry: made.find((row) => row.record_type === 'expense_entry')!.record_id,
    line: made.find((row) => row.record_type === 'invoice_line_item')?.record_id ?? null,
  };
}

/** A report of this shift waiting with these lines, approved by `token`; its records. */
export async function approvedUsage(h: Harness, g: Gate5, token: string, shift: SeededShift, lines: p5.ReportSpec): Promise<Row5[]> {
  const submissionId = await committed(h, (c) => p5.pendingReport(c, shift, lines));
  await approved(g, token, 'reports', submissionId);
  return recordsOf(h, submissionId);
}

/** An approved void or adjustment, written by the owner as part 5.4's approval will. `values` are the `new_*` columns. */
export const corrected = (
  h: Harness, w: World, recordId: string, values: Record<string, unknown> | 'void', baseSequence = 0, reason = 'Gate correction reason',
) =>
  committed(h, (c) =>
    p5.correct(c, {
      companyId: w.companyId, recordId, kind: values === 'void' ? 'void' : 'adjustment', requestedBy: w.ceo.userId,
      approvedBy: w.ceo.userId, baseSequence, reason, ...(values === 'void' ? {} : { values }),
    }),
  );
export const requested = (h: Harness, w: World, recordId: string, values: Record<string, unknown> | 'void', by = w.ceo.userId, baseSequence = 0) =>
  committed(h, (c) =>
    p5.requestCorrection(c, {
      companyId: w.companyId, recordId, kind: values === 'void' ? 'void' : 'adjustment', requestedBy: by, baseSequence,
      ...(values === 'void' ? {} : { values }),
    }),
  );
