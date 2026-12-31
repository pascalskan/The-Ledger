import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";

// The three reads accounting asks (Phase 6 spec §3.4, §4.7), of the two views alone, so that the worker,
// which has no right on any table here, can ask them. Money and days are read as text, and a time to the
// microsecond, since a Date would lose the order of a keyset.

/** At most this many rows in a page, and ids in one read. */
const MOST = 500;

/** Where a keyset page goes on from: the sort key of the last row taken. */
export interface ApprovedAfter {
  /** `approvedAt` as the reads give it, or any time to start at. */
  readonly approvedAt: string;
  /** The record's or correction's id; the nil UUID to take every row at that time. */
  readonly id: string;
}

export interface ExpenseApproved {
  readonly recordId: string;
  readonly approvedAt: string;
}

export interface ExpenseChange {
  readonly recordId: string;
  readonly correctionId: string;
  readonly approvedAt: string;
}

/** An expense entry as it is now: the latest correction's values, else its own. */
export interface AccountingFacts {
  readonly recordId: string;
  readonly jobId: string;
  readonly currency: string;
  readonly amount: string;
  readonly voided: boolean;
  readonly sequence: number;
  readonly correctionId: string | null;
  readonly entryDate: string;
  readonly category: string;
  /** When the entry itself was approved. */
  readonly approvedAt: string;
}

type Row = Record<string, unknown>;

const micros = (column: SQL) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function bounded(count: number): number {
  if (!Number.isInteger(count) || count < 0 || count > MOST) {
    throw new Error("An accounting read asks for at most 500 rows");
  }
  return count;
}

const following = (id: SQL, after: ApprovedAfter | null): SQL =>
  after === null ? sql`` : sql`AND (v.approved_at, ${id}) > (${after.approvedAt}::timestamptz, ${after.id}::uuid)`;

export async function listExpensesApprovedAfter(
  uow: UnitOfWork,
  after: ApprovedAfter | null,
  limit: number,
): Promise<ExpenseApproved[]> {
  // The time is written as text for the page's rows alone, outside the limit.
  const result = await uow.tx.execute(sql`
    SELECT p.record_id, ${micros(sql`p.approved_at`)} AS approved_at
      FROM (
        SELECT v.record_id, v.approved_at
          FROM financial.accounting_expenses AS v
         WHERE v.company_id = ${uow.context.companyId} ${following(sql`v.record_id`, after)}
         ORDER BY v.approved_at, v.record_id LIMIT ${bounded(limit)}) AS p
     ORDER BY p.approved_at, p.record_id`);
  return (result.rows as Row[]).map((row) => ({
    recordId: String(row.record_id),
    approvedAt: String(row.approved_at),
  }));
}

/** Corrections of expense entries, by when each was approved. */
export async function listExpenseChangesAfter(
  uow: UnitOfWork,
  after: ApprovedAfter | null,
  limit: number,
): Promise<ExpenseChange[]> {
  const result = await uow.tx.execute(sql`
    SELECT p.record_id, p.correction_id, ${micros(sql`p.approved_at`)} AS approved_at
      FROM (
        SELECT v.record_id, v.correction_id, v.approved_at
          FROM financial.accounting_expense_changes AS v
         WHERE v.company_id = ${uow.context.companyId} ${following(sql`v.correction_id`, after)}
         ORDER BY v.approved_at, v.correction_id LIMIT ${bounded(limit)}) AS p
     ORDER BY p.approved_at, p.correction_id`);
  return (result.rows as Row[]).map((row) => ({
    recordId: String(row.record_id),
    correctionId: String(row.correction_id),
    approvedAt: String(row.approved_at),
  }));
}

/** Ids that are not the company's expense entries are absent from the answer. */
export async function readAccountingFacts(
  uow: UnitOfWork,
  recordIds: readonly string[],
): Promise<AccountingFacts[]> {
  bounded(recordIds.length);
  if (recordIds.length === 0) return [];
  const ids = sql.join(
    recordIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const result = await uow.tx.execute(sql`
    SELECT v.record_id, v.job_id, v.currency, v.amount::text AS amount, v.voided, v.sequence, v.correction_id,
           v.entry_date::text AS entry_date, v.category, ${micros(sql`v.approved_at`)} AS approved_at
      FROM financial.accounting_expenses AS v
     WHERE v.company_id = ${uow.context.companyId} AND v.record_id IN (${ids})`);
  return (result.rows as Row[]).map((row) => ({
    recordId: String(row.record_id),
    jobId: String(row.job_id),
    currency: String(row.currency),
    amount: String(row.amount),
    voided: row.voided === true,
    sequence: Number(row.sequence),
    correctionId: row.correction_id === null ? null : String(row.correction_id),
    entryDate: String(row.entry_date),
    category: String(row.category),
    approvedAt: String(row.approved_at),
  }));
}
