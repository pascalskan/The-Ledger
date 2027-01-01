/**
 * Phase 5 gate, part 5.5: an export larger than one chunk of anything (spec 9.6: G5-59; 4.9, 8). The 1,001 approved
 * entries of 201 workers on 201 jobs are written by one statement for each table, not one for each row.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { entriesOf } from '../../support/phase2/seed.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { company5 } from '../../support/phase5/app.ts';
import { TIMESHEET_COLUMNS } from '../../support/phase5/seeds.ts';
import {
  csvFile, datedHours, exportBody, payrollGate, sendExport, ukDay, unexported, type PayGate,
} from '../../support/phase5/payroll.ts';
import { classify } from '../../support/phase5/payroll-state.ts';
import type { World } from '../../support/phase5/world.ts';

let h: Harness;
let g: PayGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await payrollGate(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

const PEOPLE = 201;
const ENTRIES = 1001;

/** Approved entries of an hour at 18.00: entry `n` is worker `n % 201`'s, on their own job, `n / 201` days on. */
async function volume(w: World): Promise<void> {
  await committed(h, async (c) => {
    const [company, ceo] = [w.companyId, w.ceo.userId];
    const run = (sql: string, values: unknown[] = []) => c.query(sql, values);
    await run(`CREATE TEMP TABLE gate_people ON COMMIT DROP AS
      SELECT n, gen_random_uuid() AS user_id, gen_random_uuid() AS job_id, gen_random_uuid() AS assignment_id
        FROM generate_series(0, ${PEOPLE - 1}) AS n`);
    await run(`INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at)
      SELECT user_id, $1, 'Gate volume worker ' || n, 'active', now() FROM gate_people`, [company]);
    await run(`INSERT INTO identity.user_roles (company_id, user_id, role) SELECT $1, user_id, 'worker' FROM gate_people`, [company]);
    await run(`INSERT INTO identity.sign_in_addresses (user_id, company_id, email)
      SELECT user_id, $1, 'volume.' || replace(user_id::text, '-', '') || '@gate.example.invalid' FROM gate_people`, [company]);
    await run(`INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by)
      SELECT $1, user_id, 'employee', $2 FROM gate_people`, [company, ceo]);
    await run(`INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
      SELECT $1, job_id, $3, $4, 'Gate volume job ' || n, $5, '2026-03-01', $2 FROM gate_people`,
    [company, ceo, w.clientId, w.siteId, w.pm1.userId]);
    await run(`INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by)
      SELECT $1, assignment_id, job_id, user_id, $2 FROM gate_people`, [company, ceo]);
    await run(`CREATE TEMP TABLE gate_entries ON COMMIT DROP AS
      SELECT gen_random_uuid() AS shift_id, gen_random_uuid() AS submission_id, p.user_id, p.job_id, p.assignment_id,
             '2026-03-02T09:00:00Z'::timestamptz + make_interval(days => e / ${PEOPLE}) AS started_at
        FROM generate_series(0, ${ENTRIES - 1}) AS e JOIN gate_people p ON p.n = e % ${PEOPLE}`);
    await run('INSERT INTO operational.shift_keys (company_id, shift_id) SELECT $1, shift_id FROM gate_entries', [company]);
    await run(`INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at,
        offline_queued, start_received_at, end_received_at, pm_closed, recorded_by)
      SELECT $1, shift_id, assignment_id, job_id, user_id, 'ended', started_at, started_at + interval '1 hour', false, started_at,
             started_at + interval '1 hour', false, user_id FROM gate_entries`, [company]);
    await run(`INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo)
      SELECT $1, submission_id, 'timesheet', job_id, user_id, shift_id, false FROM gate_entries`, [company]);
    await run(`INSERT INTO review.timesheet_submissions (company_id, submission_id, worker_id, assignment_id, started_at, ended_at,
        break_minutes, worked_seconds, pm_closed, recorded_by, start_received_at, end_received_at, starts_before_assignment,
        ends_after_removal, ends_after_completion)
      SELECT $1, submission_id, user_id, assignment_id, started_at, started_at + interval '1 hour', 0, 3600, false, user_id, started_at,
             started_at + interval '1 hour', false, false, false FROM gate_entries`, [company]);
    await run(`INSERT INTO review.timesheet_pricing (company_id, submission_id, worked_seconds, rate, rate_currency, rate_source,
        rate_set_by, billable_seconds, gross_value)
      SELECT $1, submission_id, 3600, '18.00', 'GBP', 'worker_profile', $2, 3600, '18.00' FROM gate_entries`, [company, ceo]);
    await run(`UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2
      WHERE company_id = $1 AND submission_id IN (SELECT submission_id FROM gate_entries)`, [company, ceo]);
    await run(`UPDATE review.submissions SET status = 'approved', decided_by = $2, decided_at = clock_timestamp()
      WHERE company_id = $1 AND submission_id IN (SELECT submission_id FROM gate_entries)`, [company, ceo]);
    const from = `review.submissions s JOIN review.timesheet_submissions t USING (company_id, submission_id)
      JOIN review.timesheet_pricing p USING (company_id, submission_id)
      WHERE s.company_id = $1 AND s.submission_id IN (SELECT submission_id FROM gate_entries)`;
    await run(`INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id, amount,
        currency, approved_by, approved_at)
      SELECT s.company_id, s.submission_id, 'timesheet_entry', s.job_id, s.submission_id, 0, s.submitter_id, p.gross_value,
             p.rate_currency, s.decided_by, s.decided_at FROM ${from}`, [company]);
    const columns = Object.entries(TIMESHEET_COLUMNS);
    await run(`INSERT INTO financial.timesheet_entries (company_id, record_id, ${columns.map(([name]) => name).join(', ')})
      SELECT s.company_id, s.submission_id, ${columns.map(([, value]) => value).join(', ')} FROM ${from}`, [company]);
  });
}

/** The statements of the export and of the download of one company, and what each answered. */
async function counted(token: string) {
  const body = await exportBody(g, token, ukDay());
  const spy = spyOnStatements();
  let res: any;
  let exportStatements: number;
  try {
    res = await sendExport(g, token, body);
    exportStatements = spy.statements.length;
  } finally {
    spy.restore();
  }
  expect([res.status, res.body?.error?.code]).toEqual([201, undefined]);
  const second = spyOnStatements();
  let records: any[];
  try {
    records = (await csvFile(g, token, body.exportId, 'employee')).records;
    return { view: res.body.data, records, exportStatements, downloadStatements: second.statements.length };
  } finally {
    second.restore();
  }
}

describe('G5-59 1,001 entries over 201 jobs and 201 workers', () => {
  it('G5-59: all exported, one audit entry, every row and title in the file, no more statements than for two entries', async () => {
    const small = await company5(h);
    await classify(h, small.w.companyId, small.w.worker1.userId, 'employee', small.w.ceo.userId);
    for (const day of [-4, -3]) {
      await datedHours(h, g, small.w, small.t.c1, { startedAt: `${ukDay(day)}T09:00:00Z`, rate: '18.00', gross: '18.00' });
    }
    const large = await company5(h);
    await volume(large.w);

    const list = await unexported(g, large.t.c1, ukDay(), 200);
    expect([list.entryCount, list.grossValue, list.rows.length]).toEqual([ENTRIES, '18018.00', ENTRIES]);
    expect(new Set(list.rows.map((r) => r.recordId)).size).toBe(ENTRIES);

    const two = await counted(small.t.c1);
    const many = await counted(large.t.c1);
    expect([many.view.entryCount, many.view.grossValue]).toEqual([ENTRIES, '18018.00']);
    expect(many.records).toHaveLength(PEOPLE);
    expect(many.records.reduce((sum, r) => sum + Number(r['Timesheet Count']), 0)).toBe(ENTRIES);
    expect(many.records.map((r) => r.Jobs).sort()).toEqual(Array.from({ length: PEOPLE }, (_, n) => `Gate volume job ${n}`).sort());
    expect(many.records.map((r) => r['Worker Name']).sort()).toEqual(
      Array.from({ length: PEOPLE }, (_, n) => `Gate volume worker ${n}`).sort());

    const audited = await entriesOf(h, large.w.companyId, 'payroll_exported');
    expect(audited).toHaveLength(1);
    const text = JSON.stringify([audited[0]!.new_value, audited[0]!.metadata]);
    // The period the export was asked for: the first of the month to today.
    for (const part of [`${ukDay().slice(0, 8)}01`, ukDay(), '1001', '201', '18018.00']) expect([part, text.includes(part)]).toEqual([part, true]);

    expect(many.exportStatements).toBe(two.exportStatements);
    expect(many.downloadStatements).toBe(two.downloadStatements + 2);
  }, 120_000);
});
