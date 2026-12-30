/**
 * What the rows of part 5.5 share (spec docs/backend/phases/PHASE-5-financial-normalization.md 4.9, 4.15, 6.1 to 6.3,
 * 9.6): an app whose authenticator clock the test holds, hours approved on a date it chooses, the payroll routes with the
 * password and a fresh code, the shown figures sent back, and a CSV reader of the gate's own.
 */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createFinancialNormalizationModule } from '../../../modules/financial_normalization/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { Harness } from '../harness.ts';
import { gateClock, type GateClock } from '../phase2/clock.ts';
import { identityApp } from '../phase2/identity-app.ts';
import { client as identityClient } from '../phase2/http.ts';
import { fixtureCode } from '../phase2/totp.ts';
import { call } from '../phase3/api.ts';
import { seedShift } from '../phase3/shifts.ts';
import { realModules } from '../phase4/intake.ts';
import { testFileStorage } from '../phase4/seams.ts';
import { FIXTURE_PASSWORD } from '../users.ts';
import { appModules, type Gate5 } from './app.ts';
import { approvedHours, get5, read, type Hours } from './figures.ts';
import type { World } from './world.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** `gate5` with the authenticator's clock in the test's hand (4.15: a code is accepted once, each in its own step). */
export interface PayGate extends Gate5 {
  readonly clock: GateClock;
}
export async function payrollGate(h: Harness): Promise<PayGate> {
  const root = mkdtempSync(join(tmpdir(), 'ledger-gate-payroll-'));
  const storage = testFileStorage(root);
  const clock = gateClock();
  const modules = await realModules({ usageCatalogue: undefined, requireUnfinishedAssets: true }, clock.now, true);
  const app = await identityApp(h, {
    clock,
    fileStorage: storage,
    modules: () => [...modules, createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule()],
  });
  const worker = await h.createTestWorker({ modules: await appModules(), settings: { maxAttempts: 1 } });
  return { gate: identityClient(app), root, storage, close: () => rmSync(root, { recursive: true, force: true }), worker, clock };
}

/** A code of the fixture's authenticator that has not been spent: the clock moves on after it. */
export function freshCode(g: PayGate): string {
  const code = fixtureCode(g.clock.now());
  g.clock.advanceSteps();
  return code;
}

/** The date in the United Kingdom, `days` from today. */
export const ukDay = (days = 0, from = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(from.getTime() + days * 86_400_000));

// ---------------------------------------------------------------------------
// Hours on a chosen date
// ---------------------------------------------------------------------------

export interface Dated extends Omit<Hours, 'shift' | 'gross'> {
  /** An instant, with its offset or `Z`. */
  readonly startedAt: string;
  readonly seconds?: number;
  /** Rate × worked time, worked out by hand. */
  readonly gross: string;
  readonly workerId?: string;
  readonly jobId?: string;
  readonly assignmentId?: string;
}
/** An entry approved by `token` whose shift began at `startedAt`, `seconds` long (an hour). */
export async function datedHours(h: Harness, g: Gate5, w: World, token: string, v: Dated) {
  const startedAt = new Date(v.startedAt).toISOString();
  const endedAt = new Date(new Date(v.startedAt).getTime() + (v.seconds ?? 3600) * 1000).toISOString();
  const made = {
    companyId: w.companyId, jobId: v.jobId ?? w.j1, workerId: v.workerId ?? w.worker1.userId,
    assignmentId: v.assignmentId ?? w.assignments.w1j1, startedAt, endedAt,
  };
  const shift = { ...made, shiftId: await seedShift(h, made) };
  const found = await approvedHours(h, g, w, token, { ...v, shift });
  return { ...found, shiftId: shift.shiftId, recordId: found.record.record_id as string };
}

// ---------------------------------------------------------------------------
// The routes
// ---------------------------------------------------------------------------

export interface Selection {
  entryCount: number;
  grossValue: string;
  selectionDigest: string;
  pendingRequests: number;
  hoursAboveShift: number;
  rows: any[];
}
/** The entries not yet exported up to a date: the figures beside `data`, and every page of rows. */
export async function unexported(g: Gate5, token: string, periodEnd: string, limit = 200): Promise<Selection> {
  let cursor: string | null = null;
  let first: Selection | null = null;
  const rows: any[] = [];
  do {
    const body: any = await read(g, token,
      `/payroll/unexported?periodEnd=${periodEnd}&limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
    const { data, pagination, ...totals } = body;
    first ??= { ...(totals as Omit<Selection, 'rows'>), rows };
    expect(totals).toEqual({
      entryCount: first.entryCount, grossValue: first.grossValue, selectionDigest: first.selectionDigest,
      pendingRequests: first.pendingRequests, hoursAboveShift: first.hoursAboveShift,
    });
    rows.push(...data);
    cursor = pagination.nextCursor ?? null;
  } while (cursor !== null);
  return first;
}

export interface ExportBody {
  exportId: string;
  periodStart: string;
  periodEnd: string;
  entryCount: number;
  grossValue: string;
  selectionDigest: string;
  [more: string]: unknown;
}
/** What an export of everything up to `periodEnd` sends, as the list now shows it; no password or code. */
export async function exportBody(g: Gate5, token: string, periodEnd: string, more: Partial<ExportBody> = {}): Promise<ExportBody> {
  const { entryCount, grossValue, selectionDigest } = await unexported(g, token, periodEnd);
  return {
    exportId: randomUUID(), periodStart: `${periodEnd.slice(0, 8)}01`, periodEnd, entryCount, grossValue, selectionDigest, ...more,
  };
}

/**
 * Sends an export with the CEO's password and a fresh code. A key in `body` wins; given as `undefined` it is left out.
 */
export function sendExport(g: PayGate, token: string, body: Record<string, unknown>) {
  const full: Record<string, unknown> = { currentPassword: FIXTURE_PASSWORD, code: freshCode(g), ...body };
  for (const key of Object.keys(full)) if (full[key] === undefined) delete full[key];
  return call(g.gate, 'post', '/financial/payroll/exports', token, full);
}

/** A `201`, and its `ExportView`. */
export async function exportPayroll(g: PayGate, token: string, periodEnd: string, more: Partial<ExportBody> = {}): Promise<any> {
  const body = await exportBody(g, token, periodEnd, more);
  const res = await sendExport(g, token, body);
  expect([res.status, res.body?.error?.code]).toEqual([201, undefined]);
  return res.body.data;
}

/** One export's whole body: the `ExportView` fields beside `data` (its payroll records) and `pagination`. */
export async function exportDetail(g: Gate5, token: string, exportId: string): Promise<any> {
  return (await read(g, token, `/payroll/exports/${exportId}?limit=200`));
}

export const download = (g: Gate5, token: string, exportId: string, classification: 'employee' | 'contractor') =>
  get5(g, token, `/payroll/exports/${exportId}/file?classification=${classification}`);

// ---------------------------------------------------------------------------
// The file (4.9, 6.3)
// ---------------------------------------------------------------------------

export const CSV_COLUMNS = [
  'Export ID', 'Period Start', 'Period End', 'Classification', 'Worker ID', 'Worker Name', 'Total Hours', 'Billable Hours',
  'Labour Cost (GBP)', 'Timesheet Count', 'Jobs', 'Earliest Work Date', 'Generated At',
] as const;

/** RFC 4180 as a spreadsheet reads it; `unquoted` counts the cells not held in quotes. */
export function parseCsv(text: string): { rows: string[][]; unquoted: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let unquoted = 0;
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    let cell = '';
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        if (at >= text.length) throw new Error('gate: a quoted cell never closes');
        if (text[at] !== '"') cell += text[at++];
        else if (text[at + 1] === '"') {
          cell += '"';
          at += 2;
        } else break;
      }
      at += 1;
    } else {
      unquoted += 1;
      while (at < text.length && !',\r\n'.includes(text[at]!)) cell += text[at++];
    }
    row.push(cell);
    if (text[at] === ',') at += 1;
    else {
      if (at < text.length && text[at] !== '\r' && text[at] !== '\n') throw new Error(`gate: text after a closing quote at ${at}`);
      at += text.startsWith('\r\n', at) ? 2 : 1;
      rows.push(row);
      row = [];
    }
  }
  if (row.length > 0) throw new Error('gate: the file ends inside a row');
  return { rows, unquoted };
}

/** A `200` file of 4.9's columns, every cell quoted, each record by its column names. */
export async function csvFile(g: Gate5, token: string, exportId: string, classification: 'employee' | 'contractor') {
  const res = await download(g, token, exportId, classification);
  expect([res.status, res.headers['content-type']]).toEqual([200, expect.stringMatching(/^text\/csv/)]);
  const { rows, unquoted } = parseCsv(res.text);
  expect(unquoted).toBe(0);
  expect(rows[0]).toEqual([...CSV_COLUMNS]);
  for (const row of rows) expect(row).toHaveLength(CSV_COLUMNS.length);
  const records = rows.slice(1).map((row) => Object.fromEntries(CSV_COLUMNS.map((name, i) => [name, row[i]!])) as Record<(typeof CSV_COLUMNS)[number], string>);
  return { res, records };
}
