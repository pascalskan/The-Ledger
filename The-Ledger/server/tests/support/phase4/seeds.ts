/**
 * Submissions written by the owner (spec 9.1: header and children in ONE transaction, because the insert triggers check
 * the header's `created_xact`). Every column can be overridden, so a row can break exactly one rule.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Harness } from '../harness.ts';
import { seedShift } from '../phase3/shifts.ts';
import { at, type Scene } from './app.ts';

export type Values = Record<string, unknown>;

export async function insertRow(client: pg.PoolClient, table: string, values: Values): Promise<void> {
  const names = Object.keys(values).filter((n) => values[n] !== undefined);
  await client.query(
    `INSERT INTO review.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((n) => values[n]),
  );
}

export interface SeededShift {
  readonly shiftId: string;
  readonly companyId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly assignmentId: string;
  readonly startedAt: string;
  readonly endedAt: string;
}

let shiftNo = 0;
/** An ended shift of one hour, each on its own stretch of the scene's time. */
export async function endedShift(h: Harness, scene: Scene, who: 'w1' | 'w2' = 'w1', job: 'j1' | 'j2' = 'j1'): Promise<SeededShift> {
  const slot = (shiftNo += 1);
  const workerId = who === 'w1' ? scene.worker1.userId : scene.worker2.userId;
  const assignmentId = scene.assignments[`${who}${job}` as keyof Scene['assignments']];
  if (assignmentId === undefined) throw new Error(`gate: ${who} is not on ${job}`);
  const startedAt = at(scene, slot * 7200);
  const endedAt = at(scene, slot * 7200 + 3600);
  const made = { companyId: scene.companyId, jobId: scene[job], workerId, assignmentId, startedAt, endedAt };
  const shiftId = await seedShift(h, made);
  return { ...made, shiftId };
}

export const headerOf = (s: SeededShift, more: Values = {}): Values => ({
  company_id: s.companyId, submission_id: randomUUID(), submission_type: 'timesheet', job_id: s.jobId, submitter_id: s.workerId,
  shift_id: s.shiftId, requires_ceo: false, ...more,
});

export const timesheetOf = (s: SeededShift, submissionId: unknown, more: Values = {}): Values => ({
  company_id: s.companyId, submission_id: submissionId, worker_id: s.workerId, assignment_id: s.assignmentId, started_at: s.startedAt,
  ended_at: s.endedAt, break_minutes: 0, worked_seconds: 3600, pm_closed: false, recorded_by: s.workerId, start_received_at: s.startedAt,
  end_received_at: s.endedAt, starts_before_assignment: false, ends_after_removal: false, ends_after_completion: false, ...more,
});

export const pricingOf = (companyId: string, submissionId: unknown, rateSetBy: string, more: Values = {}): Values => ({
  company_id: companyId, submission_id: submissionId, worked_seconds: 3600, rate: '18.00', rate_currency: 'GBP', rate_source: 'worker_profile',
  rate_set_by: rateSetBy, billable_seconds: 3600, gross_value: '18.00', ...more,
});

/** An expense header: no shift, so that a key or check is tried without the composite shift key. */
export const expenseHeader = (scene: Scene, more: Values = {}): Values => ({
  company_id: scene.companyId, submission_id: randomUUID(), submission_type: 'expense', job_id: scene.j1,
  submitter_id: scene.worker1.userId, requires_ceo: false, ...more,
});

export const expenseOf = (companyId: unknown, submissionId: unknown, more: Values = {}): Values => ({
  company_id: companyId, submission_id: submissionId, amount: '12.50', category: 'travel', date_incurred: '2026-01-05', description: 'Gate expense', ...more,
});

export const reportOf = (companyId: unknown, submissionId: unknown): Values => ({ company_id: companyId, submission_id: submissionId, work_summary: 'Gate work summary' });

/** A report or expense header WITH its own row, which 3.11b asks for at commit. */
export async function insertWithContent(client: pg.PoolClient, header: Values): Promise<string> {
  await insertRow(client, 'submissions', header);
  const [company, id] = [header.company_id, header.submission_id];
  if (header.submission_type === 'report') await insertRow(client, 'report_submissions', reportOf(company, id));
  else await insertRow(client, 'expense_submissions', expenseOf(company, id));
  return id as string;
}

/** One whole timesheet inside the caller's transaction. */
export async function insertTimesheet(client: pg.PoolClient, scene: Scene, s: SeededShift, more: { header?: Values; timesheet?: Values; pricing?: Values } = {}): Promise<string> {
  const header = headerOf(s, more.header);
  const id = header.submission_id as string;
  await insertRow(client, 'submissions', header);
  await insertRow(client, 'timesheet_submissions', timesheetOf(s, id, more.timesheet));
  await insertRow(client, 'timesheet_pricing', pricingOf(s.companyId, id, scene.ceo.userId, more.pricing));
  return id;
}

/** Runs `work` on one owner connection and COMMITS it. */
export async function committed<T>(h: Harness, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const made = await work(client);
      await client.query('COMMIT');
      return made;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
}

/** Every row of `review` of the companies, as text: "nothing written" is this before and after. */
export async function reviewState(h: Harness, ...companyIds: string[]): Promise<Record<string, string[]>> {
  const tables = await h.ownerQuery<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'review' AND c.relkind = 'r' ORDER BY 1`,
  );
  // Empty would make every "nothing written" pass without proving anything.
  if (tables.rows.length === 0) throw new Error('gate: needs M1b: schema review has no table');
  const rows: Record<string, string[]> = {};
  for (const { name } of tables.rows) {
    const found = await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM review."${name}" t WHERE company_id = ANY($1::uuid[]) ORDER BY 1`, [companyIds]);
    rows[name] = found.rows.map((r) => r.row);
  }
  return rows;
}

/** The submissions of a shift with their timesheet and price, one object a row. */
export async function submissionsOf(h: Harness, companyId: string, shiftId: string): Promise<Array<Record<string, any>>> {
  return (
    await h.ownerQuery<Record<string, any>>(
      `SELECT to_jsonb(s) AS header, to_jsonb(t) AS timesheet, to_jsonb(p) - 'rate' - 'gross_value' AS pricing, p.rate::text AS rate, p.gross_value::text AS gross
         FROM review.submissions s
         LEFT JOIN review.timesheet_submissions t USING (company_id, submission_id)
         LEFT JOIN review.timesheet_pricing p USING (company_id, submission_id)
        WHERE s.company_id = $1 AND s.shift_id = $2 ORDER BY s.submitted_at`,
      [companyId, shiftId],
    )
  ).rows;
}
