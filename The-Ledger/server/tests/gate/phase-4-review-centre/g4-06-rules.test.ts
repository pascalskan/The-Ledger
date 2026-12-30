/**
 * G4-06 to G4-10 and G4-80: the database refuses. Spec: docs/backend/phases/PHASE-4-review-centre.md 3.2 to 3.11a and 9.2.
 * Job M1b.
 *
 * A grant and a trigger both answer 42501: as `ledger_app` a row also asks for "permission denied"; as the owner it asks
 * that the refusal is NOT that. Every trial is one transaction that is rolled back, except where the refusal is at commit.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { seedCatalogued } from '../../support/phase4/catalogue.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import { SCHEMA, TABLE_NAMES } from '../../support/phase4/schema.ts';
import {
  committed, endedShift, expenseHeader, headerOf, insertRow, insertTimesheet, insertWithContent, pricingOf, reviewState, timesheetOf, type SeededShift, type Values,
} from '../../support/phase4/seeds.ts';

let h: Harness;
let a: Scene;
let b: Scene;
/** Ended shifts of A with no submission, for the trials; and one of B. */
let free: SeededShift[];
let w2Shift: SeededShift;
let j2Shift: SeededShift;
let bShift: SeededShift;
/** Committed: a pending timesheet, a rejected one with its reason, one approved, a rejected expense, and B's pending one. */
let pending: { id: string; shift: SeededShift };
let rejected: { id: string; shift: SeededShift };
let approved: { id: string; shift: SeededShift };
let oneOfEach: Record<string, string>;
let rejectedExpense: string;
let bPending: { id: string; shift: SeededShift };

const open = (client: pg.PoolClient, id: string, by: string) =>
  client.query(`UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $2 WHERE submission_id = $1 AND opened_at IS NULL`, [id, by]);

const setStatus = (client: pg.PoolClient, id: string, status: 'approved' | 'rejected', by: string) =>
  client.query(`UPDATE review.submissions SET status = $2, decided_at = clock_timestamp(), decided_by = $3 WHERE submission_id = $1`, [id, status, by]);

/** An approval is of an opened submission, so it is opened first. */
const decide = async (client: pg.PoolClient, id: string, status: 'approved' | 'rejected', by: string) => {
  if (status === 'approved') await open(client, id, by);
  await setStatus(client, id, status, by);
};

const reject = async (client: pg.PoolClient, companyId: string, id: string, by: string) => {
  await decide(client, id, 'rejected', by);
  await insertRow(client, 'rejections', { company_id: companyId, submission_id: id, reason: 'Gate rejection reason' });
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await seedScene(h);
  b = await seedScene(h);
  free = [];
  for (let n = 0; n < 4; n += 1) free.push(await endedShift(h, a));
  w2Shift = await endedShift(h, a, 'w2');
  j2Shift = await endedShift(h, a, 'w1', 'j2');
  bShift = await endedShift(h, b);
  const made = async (scene: Scene, then?: (client: pg.PoolClient, id: string) => Promise<unknown>) => {
    const shift = await endedShift(h, scene);
    const id = await committed(h, async (client) => {
      const id = await insertTimesheet(client, scene, shift);
      await then?.(client, id);
      return id;
    });
    return { id, shift };
  };
  pending = await made(a);
  approved = await made(a, (client, id) => decide(client, id, 'approved', a.ceo.userId));
  rejected = await made(a, (client, id) => reject(client, a.companyId, id, a.ceo.userId));
  bPending = await made(b);
  const expense = expenseHeader(a);
  rejectedExpense = expense.submission_id as string;
  await committed(h, async (client) => {
    await insertWithContent(client, expense);
    await reject(client, a.companyId, rejectedExpense, a.ceo.userId);
  });
  oneOfEach = await contentRows(a, await endedShift(h, a));
  // A correction on top is of a decided item (3.7a).
  await committed(h, (client) =>
    insertRow(client, 'item_corrections', {
      company_id: a.companyId, correction_id: randomUUID(), submission_id: rejectedExpense, correction_no: 1, corrected_by: a.ceo.userId,
      reason: 'Gate correction reason', changes: JSON.stringify([{ field: 'description', lineNo: null, previous: 'Gate expense', value: 'Gate fixed' }]),
    }),
  );
  oneOfEach.item_corrections = rejectedExpense;
});
afterAll(async () => {
  await h?.close();
});

/** The column that finds a row of a table; every other table is keyed by its submission. */
const KEY: Readonly<Record<string, string>> = { issue_logs: 'issue_id', files: 'file_id', submission_limit_notices: 'notice_id' };

/** One committed row in each content table of job M2a (3.5, 3.6, 3.8 to 3.9a): the row's key by table. */
async function contentRows(scene: Scene, shift: SeededShift): Promise<Record<string, string>> {
  const companyId = scene.companyId;
  const worker = scene.worker1.userId;
  const report = headerOf(shift, { submission_type: 'report' });
  const reportId = report.submission_id as string;
  const claim = expenseHeader(scene);
  const claimId = claim.submission_id as string;
  const [issueId, fileId, noticeId] = [randomUUID(), randomUUID(), randomUUID()];
  const [itemId, assetId] = [randomUUID(), randomUUID()];
  await seedCatalogued(h, scene, { stock: [itemId], assets: [assetId] });
  const child = { company_id: companyId, submission_id: reportId };
  await committed(h, async (c) => {
    await insertRow(c, 'submissions', report);
    await insertRow(c, 'report_submissions', { ...child, work_summary: 'Gate work summary' });
    await insertRow(c, 'report_stock_lines', { ...child, line_no: 1, stock_item_id: itemId, quantity: '1.000', unit: 'each' });
    await insertRow(c, 'report_equipment_lines', { ...child, line_no: 1, asset_id: assetId, duration_minutes: 30 });
    await insertRow(c, 'report_qa_observations', { ...child, observation_no: 1, observation_type: 'completed', description: 'Gate observation' });
    await insertRow(c, 'issue_logs', {
      company_id: companyId, issue_id: issueId, job_id: scene.j1, site_id: scene.siteId, reported_by: worker, issue_type: 'access',
      severity: 'informational', title: 'Gate issue', description: 'Gate issue description',
    });
    await insertRow(c, 'submissions', claim);
    await insertRow(c, 'expense_submissions', {
      company_id: companyId, submission_id: claimId, amount: '12.50', category: 'travel', date_incurred: '2026-01-05', description: 'Gate expense',
    });
    await insertRow(c, 'files', {
      company_id: companyId, file_id: fileId, submission_id: claimId, purpose: 'receipt', position: 1, content_type: 'image/jpeg', byte_size: 100,
      uploaded_by: worker,
    });
    await insertRow(c, 'submission_limit_notices', {
      company_id: companyId, notice_id: noticeId, account_id: worker, job_id: scene.j1, notice_date: '2026-01-05', limit_code: 'items_day',
    });
  });
  return {
    report_submissions: reportId, report_stock_lines: reportId, report_equipment_lines: reportId, report_qa_observations: reportId,
    expense_submissions: claimId, issue_logs: issueId, files: fileId, submission_limit_notices: noticeId,
  };
}

/** One owner transaction, rolled back: what the database said. */
const trial = (work: (client: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  h.ownerTransaction(async (client) => {
    try {
      await work(client);
      return { ok: true };
    } catch (error) {
      const e = error as { code?: string; constraint?: string; message?: string };
      return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
    }
  });

/** As `trial`, with the deferred rules asked at the end, as a commit would ask them. Nothing stays. */
const atEnd = (work: (client: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  trial(async (client) => {
    await work(client);
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  });

/** Leaves the keys and checks alone to answer: the table's own triggers are off for this transaction. */
const noTriggers = (client: pg.PoolClient, table: string) => client.query(`ALTER TABLE review.${table} DISABLE TRIGGER USER`);

/** The same as `ledger_app`. */
const appTrial = (work: (client: pg.PoolClient) => Promise<unknown>): Promise<Outcome> =>
  trial(async (client) => {
    await client.query('SET LOCAL ROLE ledger_app');
    await work(client);
  });

const broke = (o: Outcome, code: string, constraint: string, label: string = constraint) =>
  expect([label, o.ok, o.code, o.constraint]).toEqual([label, false, code, constraint]);
const byTrigger = (o: Outcome, label: string) =>
  expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', false]);
const byGrant = (o: Outcome, label: string) =>
  expect([label, o.code, /permission denied/.test(o.message ?? '')]).toEqual([label, '42501', true]);

describe('G4-06 nothing is deleted', () => {
  it.each(TABLE_NAMES)('G4-06: DELETE and TRUNCATE of review.%s are refused to the app, the worker, the runtime role and the owner', async (table) => {
    const before = await reviewState(h, a.companyId, b.companyId);
    expect(before[table]!.length, 'a row for the triggers to refuse').toBeGreaterThan(0);
    for (const statement of [`DELETE FROM review.${table}`, `TRUNCATE review.${table} CASCADE`]) {
      byGrant(await asRole(h, 'ledger_app', statement), `app ${statement}`);
      byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
      byGrant(
        await trial(async (client) => {
          await client.query('SET LOCAL ROLE ledger_runtime');
          await client.query(statement);
        }),
        `runtime ${statement}`,
      );
      const owner = await trial(async (client) => {
        // Only this table's own truncate trigger is left, so that a child's cannot answer for it.
        for (const other of TABLE_NAMES.filter((t) => t !== table)) await client.query(`ALTER TABLE review.${other} DISABLE TRIGGER ${other}_no_truncate`);
        await client.query(statement);
      });
      byTrigger(owner, `owner ${statement}`);
    }
    expect(await reviewState(h, a.companyId, b.companyId)).toEqual(before);
  });
});

describe('G4-07 what each role may write', () => {
  it('G4-07: the control: ledger_app writes a whole timesheet with the granted columns, triggers and all', async () => {
    const made = await appTrial((client) => insertTimesheet(client, a, free[0]!));
    expect(made).toEqual({ ok: true });
    const whole = await atEnd(async (client) => {
      await client.query('SET LOCAL ROLE ledger_app');
      await insertTimesheet(client, a, free[0]!);
    });
    expect(whole).toEqual({ ok: true });
  });

  const WITHHELD: Array<[string, string, string]> = [
    ...['status', 'submitted_at', 'created_xact', 'opened_at', 'opened_by', 'decided_at', 'decided_by', 'decided_xact', 'withdrawn_at'].map(
      (c): [string, string, string] => ['submissions', c, c === 'status' ? `'pending_review'` : 'DEFAULT'],
    ),
    ['submissions', 'author_id', 'DEFAULT'],
    ['rejections', 'created_at', 'DEFAULT'],
    ['item_corrections', 'corrected_at', 'DEFAULT'],
    ['timesheet_pricing', 'billable_adjustment_reason', 'NULL'],
  ];

  it.each(WITHHELD)('G4-07: ledger_app may not name review.%s.%s in an INSERT', async (table, column, value) => {
    byGrant(await asRole(h, 'ledger_app', `INSERT INTO review.${table} (company_id, submission_id, ${column}) VALUES ($1, $2, ${value})`, [a.companyId, randomUUID()]), column);
  });

  it.each(TABLE_NAMES)('G4-07: ledger_worker and ledger_runtime cannot read or write review.%s', async (table) => {
    const statements = [
      `SELECT * FROM review.${table}`,
      `INSERT INTO review.${table} (company_id) VALUES (gen_random_uuid())`,
      `UPDATE review.${table} SET company_id = company_id`,
    ];
    for (const statement of statements) {
      byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
      byGrant(
        await trial(async (client) => {
          await client.query('SET LOCAL ROLE ledger_runtime');
          await client.query(statement);
        }),
        `runtime ${statement}`,
      );
    }
  });
});

/** A different value of each column's type. */
const changed = (table: string, column: string): string => {
  const type = SCHEMA[table]!.columns[column]!.type;
  if (type === 'uuid') return `gen_random_uuid()`;
  if (type === 'text') return column === 'submission_type' ? `'report'` : column === 'rate_source' ? `'job_assignment_override'` : `'Gate changed value'`;
  if (type === 'jsonb') return `'[]'::jsonb`;
  if (type === 'date') return `coalesce(${column}, current_date) + 1`;
  if (type === 'boolean') return `NOT coalesce(${column}, false)`;
  if (type === 'xid8') return `'1'::xid8`;
  if (type.startsWith('timestamp')) return `coalesce(${column}, now()) + interval '1 second'`;
  return `coalesce(${column}, 0) + 1`;
};

describe('G4-08 content is written once', () => {
  const content = TABLE_NAMES.flatMap((table) =>
    Object.keys(SCHEMA[table]!.columns)
      .filter((column) => !SCHEMA[table]!.update.includes(column) && !['decided_xact', 'author_id'].includes(column)) // author_id: generated, G4-05
      .map((column): [string, string] => [table, column]),
  );

  it.each(content)('G4-08: review.%s.%s is updated by nobody: the app lacks the grant, the trigger stops the owner', async (table, column) => {
    const id = oneOfEach[table] ?? (table === 'rejections' ? rejected.id : pending.id);
    // A price is refused unless it is lowered, so each column is changed beside a reduction that alone is allowed.
    const reduction =
      table === 'timesheet_pricing' ? `billable_seconds = 1800, billable_adjustment_reason = 'Gate lower reason', ` : '';
    const statement = `UPDATE review.${table} SET ${reduction}${column} = ${changed(table, column)} WHERE ${KEY[table] ?? 'submission_id'} = $1`;
    byGrant(await asRole(h, 'ledger_app', statement, [id]), 'app');
    byTrigger(await trial((client) => client.query(statement, [id])), 'owner');
  });

  const onHeader = (id: string, set: string, values: unknown[] = []) => (client: pg.PoolClient) =>
    client.query(`UPDATE review.submissions SET ${set} WHERE submission_id = $1`, [id, ...values]);

  it('G4-08: a decided or rejected header takes no further change', async () => {
    for (const [label, id] of [['approved', approved.id], ['rejected', rejected.id]] as const) {
      byTrigger(await appTrial(onHeader(id, `status = 'pending_review'`)), `${label} back to pending`);
      byTrigger(await appTrial(onHeader(id, 'opened_at = now(), opened_by = $2', [a.ceo.userId])), `${label} opened`);
      byTrigger(await trial(onHeader(id, 'requires_ceo = true')), `${label} by the owner`);
    }
  });

  it('G4-08: opened once; an opened submission is not withdrawn; an unopened one is', async () => {
    expect(await appTrial(onHeader(pending.id, `status = 'withdrawn', withdrawn_at = now()`))).toEqual({ ok: true });
    byTrigger(
      await appTrial(async (client) => {
        await onHeader(pending.id, 'opened_at = now(), opened_by = $2', [a.ceo.userId])(client);
        await onHeader(pending.id, `status = 'withdrawn', withdrawn_at = now()`)(client);
      }),
      'withdraw after opening',
    );
    byTrigger(
      await appTrial(async (client) => {
        await onHeader(pending.id, 'opened_at = now(), opened_by = $2', [a.ceo.userId])(client);
        await onHeader(pending.id, 'opened_by = $2', [a.pm1.userId])(client);
      }),
      'opened again',
    );
    byTrigger(
      await appTrial(onHeader(pending.id, `status = 'withdrawn', withdrawn_at = now(), opened_at = now(), opened_by = $2`, [a.ceo.userId])),
      'opened and withdrawn in one update',
    );
  });

  it('G4-08: a withdrawn row is final: neither back to pending nor approved', async () => {
    const withdraw = onHeader(pending.id, `status = 'withdrawn', withdrawn_at = now()`);
    byTrigger(
      await appTrial(async (c) => {
        await withdraw(c);
        await onHeader(pending.id, `status = 'pending_review', withdrawn_at = NULL`)(c);
      }),
      'back to pending',
    );
    byTrigger(
      await appTrial(async (c) => {
        await onHeader(pending.id, `status = 'withdrawn', withdrawn_at = now()`)(c);
        await onHeader(pending.id, `status = 'approved', withdrawn_at = NULL, opened_at = now(), opened_by = $2, decided_at = now(), decided_by = $2`, [a.ceo.userId])(c);
      }),
      'approved',
    );
  });

  it('G4-08: the database sets decided_xact to the deciding transaction', async () => {
    const outcome = await appTrial(async (client) => {
      await decide(client, pending.id, 'approved', a.ceo.userId);
      const found = await client.query('SELECT decided_xact = pg_current_xact_id() AS mine FROM review.submissions WHERE submission_id = $1', [pending.id]);
      if (found.rows[0].mine !== true) throw new Error('gate: decided_xact is not this transaction');
    });
    expect(outcome).toEqual({ ok: true });
  });
});

/** One header of A, by itself: `more` breaks exactly one rule. */
const header = (more: Values, base: () => Values = () => expenseHeader(a)) => (client: pg.PoolClient) => insertRow(client, 'submissions', { ...base(), ...more });
const timesheetHeader = (more: Values = {}) => () => headerOf(free[0]!, more);

/** Drops the named constraints for this transaction, so that one rule is left to answer. */
const drop = async (client: pg.PoolClient, table: string, names: readonly string[]) => {
  for (const name of names) await client.query(`ALTER TABLE review.${table} DROP CONSTRAINT ${name} CASCADE`);
};
const otherKeys = (table: string, keep: string): string[] => Object.keys(SCHEMA[table]!.foreign).filter((n) => n !== keep);
const noInsertRule = (client: pg.PoolClient, table: string) => client.query(`ALTER TABLE review.${table} DISABLE TRIGGER ${table}_insert_rule`);

describe('G4-09 each check of review.submissions', () => {
  const at = new Date();
  const CASES: Array<[string, string, () => Values, () => Values]> = [
    ['type', 'an unknown type', () => ({ submission_type: 'invoice' }), timesheetHeader()],
    ['status', 'an unknown status', () => ({ status: 'paid' }), () => expenseHeader(a)],
    ['shift', 'an expense with a shift', () => ({ shift_id: free[0]!.shiftId }), () => expenseHeader(a)],
    ['shift', 'a timesheet without one', () => ({ shift_id: null }), timesheetHeader()],
    ['opened', 'opened_at alone', () => ({ opened_at: at }), () => expenseHeader(a)],
    ['self_open', 'opened by the sender', () => ({ opened_at: at, opened_by: a.worker1.userId }), () => expenseHeader(a)],
    ['decided', 'approved by nobody', () => ({ status: 'approved', opened_at: at, opened_by: a.ceo.userId }), () => expenseHeader(a)],
    ['decided', 'a decision on a pending row', () => ({ decided_at: at, decided_by: a.ceo.userId, decided_xact: '7' }), () => expenseHeader(a)],
    ['decided', 'a decision with no transaction', () => ({ status: 'approved', decided_at: at, decided_by: a.ceo.userId, opened_at: at, opened_by: a.ceo.userId }), () => expenseHeader(a)],
    ['self_decision', 'decided by the sender', () => ({ status: 'approved', decided_at: at, decided_by: a.worker1.userId, decided_xact: '7', opened_at: at, opened_by: a.ceo.userId }), () => expenseHeader(a)],
    ['withdrawn', 'withdrawn with no time', () => ({ status: 'withdrawn' }), () => expenseHeader(a)],
    ['withdrawn', 'a time on a pending row', () => ({ withdrawn_at: at }), () => expenseHeader(a)],
    ['device_id', 'an empty device', () => ({ device_id: '' }), () => expenseHeader(a)],
    ['device_id', '101 characters', () => ({ device_id: 'd'.repeat(101) }), () => expenseHeader(a)],
    ['device_id', 'a control character', () => ({ device_id: 'gate\u0007device' }), () => expenseHeader(a)],
    ['arrived_late', 'a late mark on a timesheet', () => ({ arrived_late: true }), timesheetHeader()],
    ['self_open', 'opened by the person whose work it is', () => ({ submitter_id: a.pm1.userId, work_of: a.worker1.userId, rejected_submission_ref: rejectedExpense, opened_at: at, opened_by: a.worker1.userId }), () => expenseHeader(a)],
    ['self_decision', 'decided by the person whose work it is', () => ({ submitter_id: a.pm1.userId, work_of: a.worker1.userId, rejected_submission_ref: rejectedExpense, status: 'approved', decided_at: at, decided_by: a.worker1.userId, decided_xact: '7', opened_at: at, opened_by: a.ceo.userId }), () => expenseHeader(a)],
  ];

  it.each(CASES)('G4-09: submissions_%s_check refuses %s', async (check, _label, more, base) => {
    broke(await trial(header(more(), base)), '23514', `submissions_${check}_check`);
  });

  const WORK_OF: Array<[string, () => Values]> = [
    ['work_of equal to the sender', () => expenseHeader(a, { work_of: a.worker1.userId, rejected_submission_ref: rejectedExpense })],
    ['work_of on a timesheet', () => headerOf(free[0]!, { submitter_id: a.pm1.userId, work_of: a.worker1.userId, rejected_submission_ref: rejected.id })],
    ['work_of with no reference', () => expenseHeader(a, { work_of: a.worker2.userId })],
  ];

  it.each(WORK_OF)('G4-09: submissions_work_of_check refuses %s', async (_label, row) => {
    broke(await trial(async (client) => { await noTriggers(client, 'submissions'); await insertRow(client, 'submissions', row()); }), '23514', 'submissions_work_of_check');
  });

  it('G4-09: the control: each base header is accepted, and a device of 100 characters', async () => {
    expect(await trial(header({}, timesheetHeader()))).toEqual({ ok: true });
    expect(await trial(header({ device_id: 'd'.repeat(100) }))).toEqual({ ok: true });
  });

  it('G4-09: submissions_self_ref_check refuses a row that corrects itself', async () => {
    const id = randomUUID();
    broke(
      await trial(async (client) => {
        await noTriggers(client, 'submissions');
        await header({ submission_id: id, rejected_submission_ref: id })(client);
      }),
      '23514',
      'submissions_self_ref_check',
    );
  });
});

describe('G4-09 each key of review.submissions', () => {
  it('G4-09: submissions_pkey: one id once', async () => {
    const row = expenseHeader(a);
    broke(await trial(async (c) => { await insertRow(c, 'submissions', row); await insertRow(c, 'submissions', row); }), '23505', 'submissions_pkey');
  });

  const twoOfOneShift = (first: Values, second: Values = {}) => async (client: pg.PoolClient) => {
    await insertRow(client, 'submissions', headerOf(free[0]!, first));
    await insertRow(client, 'submissions', headerOf(free[0]!, second));
  };

  it('G4-09: submissions_live_shift_key: one pending or approved timesheet of a shift', async () => {
    broke(await trial(twoOfOneShift({})), '23505', 'submissions_live_shift_key');
    const approvedFirst = { status: 'approved', decided_at: new Date(), decided_by: a.ceo.userId, decided_xact: '7', opened_at: new Date(), opened_by: a.ceo.userId };
    broke(await trial(twoOfOneShift(approvedFirst)), '23505', 'submissions_live_shift_key');
    expect(await trial(twoOfOneShift({ status: 'withdrawn', withdrawn_at: new Date() }))).toEqual({ ok: true });
    expect(await trial(twoOfOneShift({ submission_type: 'report' }))).toEqual({ ok: true });
  });

  it('G4-09: submissions_correction_key: one correction that counts for a rejected submission', async () => {
    const two = (first: Values) => async (client: pg.PoolClient) => {
      await insertRow(client, 'submissions', expenseHeader(a, { rejected_submission_ref: rejectedExpense, ...first }));
      await insertRow(client, 'submissions', expenseHeader(a, { rejected_submission_ref: rejectedExpense }));
    };
    broke(await trial(two({})), '23505', 'submissions_correction_key');
    expect(await trial(two({ status: 'withdrawn', withdrawn_at: new Date() }))).toEqual({ ok: true });
  });

  const KEYS: Array<[string, () => Values]> = [
    ['submissions_job_id_fkey', () => ({ job_id: randomUUID() })],
    ['submissions_submitter_id_fkey', () => ({ submitter_id: randomUUID() })],
    ['submissions_opened_by_fkey', () => ({ opened_at: new Date(), opened_by: randomUUID() })],
    ['submissions_decided_by_fkey', () => ({ status: 'approved', decided_at: new Date(), decided_by: randomUUID(), decided_xact: '7', opened_at: new Date(), opened_by: a.ceo.userId })],
    ['submissions_rejected_ref_fkey', () => ({ rejected_submission_ref: randomUUID() })],
    ['submissions_work_of_fkey', () => ({ work_of: randomUUID(), rejected_submission_ref: rejectedExpense })],
  ];

  it.each(KEYS)('G4-09: %s names a row that is there', async (name, more) => {
    broke(await trial(async (client) => { await noTriggers(client, 'submissions'); await header(more())(client); }), '23503', name);
  });

  it('G4-09: submissions_shift_id_fkey names a shift that is there', async () => {
    broke(await trial(header({ shift_id: randomUUID() }, timesheetHeader())), '23503', 'submissions_shift_id_fkey');
  });

  it('G4-09: submissions_company_id_fkey names a company', async () => {
    broke(
      await trial(async (client) => {
        await drop(client, 'submissions', otherKeys('submissions', 'submissions_company_id_fkey'));
        await insertRow(client, 'submissions', expenseHeader(a, { company_id: randomUUID() }));
      }),
      '23503',
      'submissions_company_id_fkey',
    );
  });
});

/** A header with its timesheet, `more` breaking one rule of the timesheet. */
const sheet = (more: () => Values, shift: () => SeededShift = () => free[0]!) => async (client: pg.PoolClient) => {
  const h1 = headerOf(shift());
  await insertRow(client, 'submissions', h1);
  await insertRow(client, 'timesheet_submissions', timesheetOf(shift(), h1.submission_id, more()));
};

describe('G4-09 review.timesheet_submissions', () => {
  const CASES: Array<[string, string, () => Values]> = [
    ['interval', 'an end at the start', () => ({ ended_at: free[0]!.startedAt })],
    ['break', 'a negative break', () => ({ break_minutes: -1 })],
    ['worked', 'no worked second', () => ({ worked_seconds: 0 })],
    ['notes', '2001 characters', () => ({ notes: 'n'.repeat(2001) })],
    ['notes', 'a control character', () => ({ notes: 'gate\u0007note' })],
    ['pm_closed', 'closed by nobody', () => ({ pm_closed: true, pm_close_reason: 'Gate close reason' })],
    ['pm_closed', 'closed with no reason', () => ({ pm_closed: true, pm_closed_by: a.pm1.userId })],
    ['pm_closed', 'a reason on an ordinary end', () => ({ pm_close_reason: 'Gate close reason' })],
  ];

  it.each(CASES)('G4-09: timesheet_submissions_%s_check refuses %s', async (check, _label, more) => {
    broke(await trial(sheet(more)), '23514', `timesheet_submissions_${check}_check`);
  });

  it('G4-09: no stricter rule than these: a break of a day, a claim unlike the interval and 2000 characters of notes are stored', async () => {
    expect(await trial(sheet(() => ({ break_minutes: 1440, worked_seconds: 1, notes: 'n'.repeat(2000) })))).toEqual({ ok: true });
  });

  it('G4-09: timesheet_submissions_pkey: one timesheet a submission', async () => {
    broke(
      await trial(async (client) => {
        await drop(client, 'timesheet_submissions', ['timesheet_submissions_worked_key']);
        const h1 = headerOf(free[0]!);
        await insertRow(client, 'submissions', h1);
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, h1.submission_id));
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, h1.submission_id, { worked_seconds: 1 }));
      }),
      '23505',
      'timesheet_submissions_pkey',
    );
  });

  it('G4-09: timesheet_submissions_held_shift_key: one timesheet of a held shift', async () => {
    broke(
      await trial(async (client) => {
        const first = headerOf(free[0]!);
        await insertRow(client, 'submissions', first);
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, first.submission_id, { held_shift_id: free[0]!.shiftId }));
        await client.query(`UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1`, [first.submission_id]);
        const second = headerOf(free[0]!);
        await insertRow(client, 'submissions', second);
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, second.submission_id, { held_shift_id: free[0]!.shiftId }));
      }),
      '23505',
      'timesheet_submissions_held_shift_key',
    );
  });

  const KEYS: Array<[string, () => Values]> = [
    ['timesheet_submissions_worker_id_fkey', () => ({ worker_id: randomUUID() })],
    ['timesheet_submissions_recorded_by_fkey', () => ({ recorded_by: randomUUID() })],
    ['timesheet_submissions_pm_closed_by_fkey', () => ({ pm_closed: true, pm_closed_by: randomUUID(), pm_close_reason: 'Gate close reason' })],
  ];

  it.each(KEYS)('G4-09: %s names a person', async (name, more) => {
    broke(await trial(async (client) => { await noInsertRule(client, 'timesheet_submissions'); await sheet(more)(client); }), '23503', name);
  });

  it('G4-09: timesheet_submissions_submission_id_fkey names a header', async () => {
    broke(
      await trial(async (client) => {
        await noInsertRule(client, 'timesheet_submissions');
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, randomUUID()));
      }),
      '23503',
      'timesheet_submissions_submission_id_fkey',
    );
  });
});

/** A header, a timesheet of one hour and a price, `more` breaking one rule of the price. */
const price = (more: () => Values) => (client: pg.PoolClient) => insertTimesheet(client, a, free[0]!, { pricing: more() });

describe('G4-09 review.timesheet_pricing and review.rejections', () => {
  const CASES: Array<[string, string, () => Values]> = [
    ['rate', 'a rate of nought', () => ({ rate: '0.00', gross_value: '0.00' })],
    ['rate', 'a negative rate', () => ({ rate: '-1.00', gross_value: '-1.00' })],
    ['rate', 'NaN', () => ({ rate: 'NaN', gross_value: 'NaN' })],
    ['currency', 'euros (D-31)', () => ({ rate_currency: 'EUR' })],
    ['source', 'an unknown source', () => ({ rate_source: 'manual' })],
    ['billable', 'nought', () => ({ billable_seconds: 0, billable_adjustment_reason: 'Gate reason' })],
    ['billable', 'more than worked', () => ({ billable_seconds: 3601 })],
    ['gross', 'a penny more than the formula', () => ({ gross_value: '18.01' })],
    ['gross', 'the value of the billable time where it is lower (D-47)', () => ({ billable_seconds: 1800, gross_value: '9.00', billable_adjustment_reason: 'Gate reason' })],
    ['reason', 'a reduction with no reason', () => ({ billable_seconds: 1800 })],
  ];

  it.each(CASES)('G4-09: timesheet_pricing_%s_check refuses %s', async (check, _label, more) => {
    broke(await trial(price(more)), '23514', `timesheet_pricing_${check}_check`);
  });

  /** The reason column is not inserted by the app: the owner writes it to try the check. */
  it('G4-09: timesheet_pricing_reason_check refuses a reason without a reduction, and 1001 characters', async () => {
    broke(await trial(price(() => ({ billable_adjustment_reason: 'Gate reason' }))), '23514', 'timesheet_pricing_reason_check');
    broke(
      await trial(price(() => ({ billable_seconds: 1800, billable_adjustment_reason: 'r'.repeat(1001) }))),
      '23514',
      'timesheet_pricing_reason_check',
    );
    expect(await trial(price(() => ({ billable_seconds: 1800, billable_adjustment_reason: 'r'.repeat(1000) })))).toEqual({ ok: true });
  });

  it('G4-09: timesheet_pricing_pkey, _submission_id_fkey and _rate_set_by_fkey', async () => {
    broke(
      await trial(async (client) => {
        const id = await insertTimesheet(client, a, free[0]!);
        await insertRow(client, 'timesheet_pricing', pricingOf(a.companyId, id, a.ceo.userId));
      }),
      '23505',
      'timesheet_pricing_pkey',
    );
    // The seconds of the price are not those of the timesheet.
    broke(await trial(price(() => ({ worked_seconds: 3601, billable_seconds: 3601, gross_value: '18.01' }))), '23503', 'timesheet_pricing_submission_id_fkey');
    broke(await trial(price(() => ({ rate_set_by: randomUUID() }))), '23503', 'timesheet_pricing_rate_set_by_fkey');
  });

  const reason = (more: Values, id: () => string = () => pending.id) => (client: pg.PoolClient) =>
    insertRow(client, 'rejections', { company_id: a.companyId, submission_id: id(), reason: 'Gate rejection reason', ...more });

  it.each([['9 characters', 'r'.repeat(9)], ['1001 characters', 'r'.repeat(1001)], ['only spaces', ' '.repeat(20)], ['a control character', 'gate reason \u0007 here']])(
    'G4-09: rejections_reason_check refuses %s',
    async (_label, text) => {
      broke(await trial(reason({ reason: text })), '23514', 'rejections_reason_check');
    },
  );

  it('G4-09: 10 and 1000 characters are taken; the reason and its time are never null', async () => {
    expect(await trial(reason({ reason: 'r'.repeat(10) }))).toEqual({ ok: true });
    expect(await trial(reason({ reason: 'r'.repeat(1000) }))).toEqual({ ok: true });
    for (const more of [{ reason: null }, { created_at: null }]) {
      const o = await trial((client) =>
        client.query('INSERT INTO review.rejections (company_id, submission_id, reason, created_at) VALUES ($1, $2, $3, $4)', [
          a.companyId, pending.id, 'reason' in more ? null : 'Gate rejection reason', 'created_at' in more ? null : new Date(),
        ]),
      );
      expect([Object.keys(more)[0], o.code]).toEqual([Object.keys(more)[0], '23502']);
    }
  });

  it('G4-09: rejections_pkey and rejections_submission_id_fkey', async () => {
    broke(await trial(reason({}, () => rejected.id)), '23505', 'rejections_pkey');
    broke(await trial(reason({}, () => randomUUID())), '23503', 'rejections_submission_id_fkey');
  });
});

describe('G4-10 no row of one company names a row of another', () => {
  const HEADERS: Array<[string, string, () => Values]> = [
    ["B's job", 'submissions_job_id_fkey', () => ({ job_id: b.j1 })],
    ["B's sender", 'submissions_submitter_id_fkey', () => ({ submitter_id: b.worker1.userId })],
    ["B's opener", 'submissions_opened_by_fkey', () => ({ opened_at: new Date(), opened_by: b.ceo.userId })],
    ["B's reviewer", 'submissions_decided_by_fkey', () => ({ status: 'approved', decided_at: new Date(), decided_by: b.ceo.userId, decided_xact: '7', opened_at: new Date(), opened_by: a.ceo.userId })],
    ["B's submission", 'submissions_rejected_ref_fkey', () => ({ rejected_submission_ref: bPending.id })],
    ["B's author", 'submissions_work_of_fkey', () => ({ work_of: b.worker1.userId, rejected_submission_ref: rejectedExpense })],
  ];

  it.each(HEADERS)('G4-10: a row of A naming %s is refused by %s', async (_what, name, more) => {
    broke(await trial(async (client) => { await noTriggers(client, 'submissions'); await header(more())(client); }), '23503', name);
  });

  const SHIFTS: Array<[string, () => Values]> = [
    ["B's shift", () => ({ shift_id: bShift.shiftId })],
    ["another worker's shift", () => ({ shift_id: w2Shift.shiftId })],
    ["another job's shift", () => ({ shift_id: j2Shift.shiftId })],
    ['another job than its shift', () => ({ job_id: a.j2 })],
    ['another sender than its shift', () => ({ submitter_id: a.worker2.userId })],
  ];

  it.each(SHIFTS)('G4-10: a timesheet naming %s is refused by submissions_shift_id_fkey', async (_what, more) => {
    broke(await trial(header(more(), timesheetHeader())), '23503', 'submissions_shift_id_fkey');
  });

  it('G4-10: the shift key is held against the author: a report entered for another on w1\'s shift is refused', async () => {
    const report = (author: string) => async (client: pg.PoolClient) => {
      await noTriggers(client, 'submissions');
      await insertRow(client, 'submissions', headerOf(free[0]!, {
        submission_type: 'report', submitter_id: a.pm1.userId, work_of: author, rejected_submission_ref: rejected.id,
      }));
    };
    expect(await trial(report(a.worker1.userId))).toEqual({ ok: true });
    broke(await trial(report(a.worker2.userId)), '23503', 'submissions_shift_id_fkey');
  });

  it("G4-10: a price set by B's person, a worker or recorder of B and B's submissions are refused by their keys", async () => {
    broke(await trial(price(() => ({ rate_set_by: b.ceo.userId }))), '23503', 'timesheet_pricing_rate_set_by_fkey');
    for (const column of ['worker_id', 'recorded_by']) {
      const o = await trial(async (client) => {
        await noInsertRule(client, 'timesheet_submissions');
        await sheet(() => ({ [column]: b.worker1.userId }))(client);
      });
      broke(o, '23503', `timesheet_submissions_${column}_fkey`);
    }
    broke(
      await trial(async (client) => {
        await noInsertRule(client, 'timesheet_submissions');
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, bPending.id));
      }),
      '23503',
      'timesheet_submissions_submission_id_fkey',
    );
    broke(
      await trial((client) => insertRow(client, 'rejections', { company_id: a.companyId, submission_id: bPending.id, reason: 'Gate rejection reason' })),
      '23503',
      'rejections_submission_id_fkey',
    );
  });
});

describe('G4-80 decided content cannot grow or change back', () => {
  it('G4-80: no timesheet or price is added to a pending row made in an earlier unit', async () => {
    byTrigger(await appTrial((c) => insertRow(c, 'timesheet_submissions', timesheetOf(pending.shift, pending.id))), 'timesheet');
    byTrigger(await appTrial((c) => insertRow(c, 'timesheet_pricing', pricingOf(a.companyId, pending.id, a.ceo.userId))), 'price');
  });

  it('G4-80: no timesheet or price is added to a header decided in the same unit', async () => {
    const decided = (then: (client: pg.PoolClient, id: string) => Promise<unknown>, withSheet: boolean) => async (client: pg.PoolClient) => {
      const h1 = headerOf(free[0]!);
      const id = h1.submission_id as string;
      await insertRow(client, 'submissions', h1);
      if (withSheet) await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, id));
      await decide(client, id, 'approved', a.ceo.userId);
      reached = 'the child';
      await then(client, id);
    };
    let reached = 'setting up';
    byTrigger(await appTrial(decided((c, id) => insertRow(c, 'timesheet_submissions', timesheetOf(free[0]!, id)), false)), 'timesheet');
    expect(reached).toBe('the child');
    reached = 'setting up';
    byTrigger(await appTrial(decided((c, id) => insertRow(c, 'timesheet_pricing', pricingOf(a.companyId, id, a.ceo.userId)), true)), 'price');
    expect(reached).toBe('the child');
  });

  it('G4-80: content in a savepoint of the header\'s own transaction is accepted; in a savepoint of a later one it is not', async () => {
    const inSavepoint = async (c: pg.PoolClient, work: () => Promise<unknown>) => {
      await c.query('SAVEPOINT gate_part');
      await work();
      await c.query('RELEASE SAVEPOINT gate_part');
    };
    for (const headerInside of [false, true]) {
      const outcome = await atEnd(async (c) => {
        await c.query('SET LOCAL ROLE ledger_app');
        const h1 = headerOf(free[0]!);
        const header = () => insertRow(c, 'submissions', h1);
        await (headerInside ? inSavepoint(c, header) : header());
        await inSavepoint(c, async () => {
          await insertRow(c, 'timesheet_submissions', timesheetOf(free[0]!, h1.submission_id));
          await insertRow(c, 'timesheet_pricing', pricingOf(a.companyId, h1.submission_id as string, a.ceo.userId));
        });
      });
      expect(outcome, `header inside a savepoint: ${headerInside}`).toEqual({ ok: true });
    }
    byTrigger(
      await appTrial((c) => inSavepoint(c, () => insertRow(c, 'timesheet_submissions', timesheetOf(pending.shift, pending.id)))),
      'timesheet, later transaction',
    );
    byTrigger(
      await appTrial((c) => inSavepoint(c, () => insertRow(c, 'timesheet_pricing', pricingOf(a.companyId, pending.id, a.ceo.userId)))),
      'price, later transaction',
    );
  });

  const CHILDREN: Array<[string, () => Values]> = [
    ['a worker who is not the sender', () => ({ worker_id: a.worker2.userId })],
    ['a held shift that is not its shift', () => ({ held_shift_id: randomUUID() })],
  ];

  it.each(CHILDREN)('G4-80: a timesheet with %s is refused', async (_what, more) => {
    byTrigger(await appTrial(sheet(more)), 'timesheet');
  });

  it('G4-80: a timesheet under a header of another type is refused', async () => {
    byTrigger(
      await appTrial(async (client) => {
        const h1 = headerOf(free[0]!, { submission_type: 'report' });
        await insertRow(client, 'submissions', h1);
        await insertRow(client, 'timesheet_submissions', timesheetOf(free[0]!, h1.submission_id));
      }),
      'report header',
    );
  });

  const lower = (id: string, seconds: number) => (client: pg.PoolClient) =>
    client.query(
      `UPDATE review.timesheet_pricing SET billable_seconds = $2, billable_adjustment_reason = 'Gate lower reason' WHERE submission_id = $1`,
      [id, seconds],
    );

  it('G4-80: billable seconds are lowered once, while the header is pending, and never otherwise', async () => {
    const approvedWithIt = await atEnd(async (c) => {
      await c.query('SET LOCAL ROLE ledger_app');
      await lower(pending.id, 1800)(c);
      await decide(c, pending.id, 'approved', a.ceo.userId);
    });
    expect(approvedWithIt).toEqual({ ok: true });
    byTrigger(await appTrial(async (c) => { await lower(pending.id, 1800)(c); await lower(pending.id, 900)(c); }), 'a second time');
    byTrigger(
      await appTrial((c) => c.query(`UPDATE review.timesheet_pricing SET billable_seconds = billable_seconds WHERE submission_id = $1`, [pending.id])),
      'not lowered',
    );
    byTrigger(await appTrial(lower(approved.id, 1800)), 'approved');
    byTrigger(await appTrial(lower(rejected.id, 1800)), 'rejected');
  });

  it('G4-80: a price is lowered only inside its approval: with no decision, or with a rejection, it is refused at commit', async () => {
    byTrigger(await atEnd(lower(pending.id, 1800)), 'no decision');
    byTrigger(
      await atEnd(async (c) => {
        await lower(pending.id, 1800)(c);
        await reject(c, a.companyId, pending.id, a.ceo.userId);
      }),
      'rejected',
    );
  });

  it('G4-80: only an opened submission, or hours accepted late, is approved', async () => {
    byTrigger(await atEnd((c) => setStatus(c, pending.id, 'approved', a.ceo.userId)), 'never opened');
    byTrigger(
      await appTrial((c) =>
        c.query(
          `UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2, opened_at = now(), opened_by = $2 WHERE submission_id = $1`,
          [pending.id, a.ceo.userId],
        ),
      ),
      'opened and approved in one update',
    );
    byTrigger(
      await appTrial(async (c) => {
        const expense = expenseHeader(a);
        await insertRow(c, 'submissions', expense);
        await setStatus(c, expense.submission_id as string, 'approved', a.ceo.userId);
      }),
      'an expense never opened',
    );
    expect(await atEnd((c) => decide(c, pending.id, 'approved', a.ceo.userId))).toEqual({ ok: true });
    const lateHours = await atEnd(async (c) => {
      const id = await insertTimesheet(c, a, free[0]!, { timesheet: { held_shift_id: free[0]!.shiftId } });
      await setStatus(c, id, 'approved', a.ceo.userId);
    });
    expect(lateHours).toEqual({ ok: true });
  });

  it('G4-80: a timesheet header without its hours and price is refused at commit', async () => {
    byTrigger(await atEnd((c) => insertRow(c, 'submissions', headerOf(free[0]!))), 'header alone');
    byTrigger(
      await atEnd(async (c) => {
        const h1 = headerOf(free[0]!);
        await insertRow(c, 'submissions', h1);
        await insertRow(c, 'timesheet_submissions', timesheetOf(free[0]!, h1.submission_id));
      }),
      'no price',
    );
    expect(await atEnd((c) => insertTimesheet(c, a, free[0]!))).toEqual({ ok: true });
  });

  /** A correction of the rejected timesheet, whole; `more` makes one thing differ. */
  const correction = (more: () => Values, shift: () => SeededShift = () => rejected.shift) => async (c: pg.PoolClient) => {
    await insertTimesheet(c, a, shift(), { header: { rejected_submission_ref: rejected.id, ...more() } });
  };

  it('G4-80: a correction of a rejected row of the same type, sender and shift is taken, an expense on another job too', async () => {
    expect(await atEnd(correction(() => ({})))).toEqual({ ok: true });
    for (const jobId of [a.j1, a.j2]) {
      const expense = expenseHeader(a, { rejected_submission_ref: rejectedExpense, job_id: jobId });
      expect(await atEnd((c) => insertWithContent(c, expense)), jobId).toEqual({ ok: true });
    }
  });

  const WRONG: Array<[string, () => (c: pg.PoolClient) => Promise<unknown>]> = [
    ['a pending row', () => correction(() => ({ rejected_submission_ref: pending.id }), () => pending.shift)],
    ['an approved row', () => correction(() => ({ rejected_submission_ref: approved.id }), () => approved.shift)],
    ['a row of another type', () => (c) => insertWithContent(c, headerOf(rejected.shift, { submission_type: 'report', rejected_submission_ref: rejected.id }))],
    ['a row of another shift', () => correction(() => ({}), () => free[0]!)],
    ['a row of another sender', () => (c) => insertWithContent(c, expenseHeader(a, { rejected_submission_ref: rejectedExpense, submitter_id: a.worker2.userId }))],
  ];

  it.each(WRONG)('G4-80: a row that corrects %s is refused', async (_what, work) => {
    // `pending` and `approved` hold their shift: with the live-shift index gone, only the correction rule can answer.
    const outcome = await atEnd(async (c) => {
      await c.query('DROP INDEX review.submissions_live_shift_key');
      await work()(c);
    });
    byTrigger(outcome, 'correction');
  });

  /** Commits for real: the pair rules are deferred to it. */
  const atCommit = (work: (client: pg.PoolClient) => Promise<unknown>): Promise<{ stage: string; code?: string }> =>
    h.pools.app.withClient(async (client) => {
      await client.query('BEGIN');
      let stage = 'statement';
      try {
        await work(client);
        stage = 'commit';
        await client.query('COMMIT');
        return { stage: 'committed' };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        return { stage, code: (error as { code?: string }).code };
      }
    });

  it('G4-80: a rejected header without its reason is refused at commit', async () => {
    const before = await reviewState(h, a.companyId);
    expect(await atCommit((c) => decide(c, pending.id, 'rejected', a.ceo.userId))).toEqual({ stage: 'commit', code: '42501' });
    expect(await reviewState(h, a.companyId)).toEqual(before);
  });

  it('G4-80: a reason for a header that is not rejected is refused at commit', async () => {
    const before = await reviewState(h, a.companyId);
    const reason = (c: pg.PoolClient) => insertRow(c, 'rejections', { company_id: a.companyId, submission_id: pending.id, reason: 'Gate rejection reason' });
    expect(await atCommit(reason)).toEqual({ stage: 'commit', code: '42501' });
    expect(await reviewState(h, a.companyId)).toEqual(before);
  });

  it('G4-80: neither decided_xact nor created_xact is set by hand', async () => {
    byGrant(await appTrial((c) => c.query(`UPDATE review.submissions SET decided_xact = '1'::xid8 WHERE submission_id = $1`, [pending.id])), 'app decided_xact');
    byGrant(await appTrial((c) => c.query(`UPDATE review.submissions SET created_xact = '1'::xid8 WHERE submission_id = $1`, [pending.id])), 'app created_xact');
    for (const column of ['decided_xact', 'created_xact']) {
      byTrigger(await trial((c) => c.query(`UPDATE review.submissions SET ${column} = '1'::xid8 WHERE submission_id = $1`, [pending.id])), `owner ${column}`);
    }
  });
});
