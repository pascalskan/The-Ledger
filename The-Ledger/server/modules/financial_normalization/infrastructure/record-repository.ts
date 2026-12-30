import { sql, type SQL } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import type { NewRecords, RecordRef, RecordRepository } from "../domain/repositories";
import type { RecordType } from "../domain/values";
import { expenseEntries, invoiceLineItems, records, timesheetEntries } from "./schema";

// T5-1 to 3 and T5-6 at an approval. Each insert is `INSERT … SELECT` from the frozen rows of the
// submission (§3.9): JavaScript's dates drop microseconds, and an amount read back and sent again
// could differ. The approved rows are the Review Centre's, named in the SQL only and only read.

/** Every row inserted, or a fault: a source row that is missing must not pass for an empty one. */
export async function insertRows(uow: UnitOfWork, statement: SQL, expected: number): Promise<Record<string, unknown>[]> {
  const result = await uow.tx.execute(statement);
  if (result.rows.length !== expected) throw new Error("A financial record was not written from its source");
  return result.rows;
}

export const headerColumns = sql`(company_id, record_id, record_type, job_id, submission_id,
  line_no, worker_id, amount, currency, approved_by, approved_at)`;

export const recordRepository: RecordRepository<UnitOfWork> = {
  async listOfSubmission(uow, submissionId) {
    const rows = await uow.tx
      .select({ recordType: records.recordType, recordId: records.recordId })
      .from(records)
      .where(tenantWhere(records, uow.context, sql`${records.submissionId} = ${submissionId}`))
      .orderBy(records.recordType, records.lineNo);
    return rows.map((row): RecordRef => ({ recordType: row.recordType as RecordType, recordId: row.recordId }));
  },

  async insertTimesheetHeader(uow, made: NewRecords, recordId) {
    await insertRows(
      uow,
      sql`INSERT INTO ${records} ${headerColumns}
          SELECT s.company_id, ${recordId}::uuid, 'timesheet_entry', s.job_id, s.submission_id, 0,
                 ${made.workerId}::uuid, p.gross_value, p.rate_currency, s.decided_by, s.decided_at
            FROM review.submissions AS s
            JOIN review.timesheet_pricing AS p ON p.company_id = s.company_id AND p.submission_id = s.submission_id
           WHERE s.company_id = ${uow.context.companyId} AND s.submission_id = ${made.submissionId}
          RETURNING record_id`,
      1,
    );
  },

  async insertTimesheetEntry(uow, entry) {
    const [row] = await insertRows(
      uow,
      sql`INSERT INTO ${timesheetEntries} (company_id, record_id, shift_id, started_at, ended_at, work_date,
            break_minutes, worked_seconds, billable_seconds, rate, rate_source, classification, pm_closed,
            billable_adjustment_reason)
          SELECT s.company_id, ${entry.recordId}::uuid, s.shift_id, t.started_at, t.ended_at,
                 (t.started_at AT TIME ZONE 'Europe/London')::date, t.break_minutes, t.worked_seconds,
                 p.billable_seconds, p.rate, p.rate_source, ${entry.classification}, t.pm_closed,
                 p.billable_adjustment_reason
            FROM review.submissions AS s
            JOIN review.timesheet_submissions AS t ON t.company_id = s.company_id AND t.submission_id = s.submission_id
            JOIN review.timesheet_pricing AS p ON p.company_id = s.company_id AND p.submission_id = s.submission_id
           WHERE s.company_id = ${uow.context.companyId} AND s.submission_id = ${entry.submissionId}
          RETURNING work_date::text AS work_date`,
      1,
    );
    return String(row!.work_date);
  },

  async insertExpenseHeaders(uow, made: NewRecords, entryId, lineId) {
    const wanted = [sql`(${entryId}::uuid, 'expense_entry')`];
    if (lineId !== null) wanted.push(sql`(${lineId}::uuid, 'invoice_line_item')`);
    await insertRows(
      uow,
      sql`INSERT INTO ${records} ${headerColumns}
          SELECT s.company_id, v.record_id, v.record_type, s.job_id, s.submission_id, 0,
                 ${made.workerId}::uuid, e.amount, e.currency, s.decided_by, s.decided_at
            FROM review.submissions AS s
            JOIN review.expense_submissions AS e ON e.company_id = s.company_id AND e.submission_id = s.submission_id
           CROSS JOIN (VALUES ${sql.join(wanted, sql`, `)}) AS v (record_id, record_type)
           WHERE s.company_id = ${uow.context.companyId} AND s.submission_id = ${made.submissionId}
          RETURNING record_id`,
      wanted.length,
    );
  },

  async insertExpenseEntry(uow, entry) {
    const [row] = await insertRows(
      uow,
      sql`INSERT INTO ${expenseEntries} (company_id, record_id, category, date_incurred, description,
            billable_to_client, receipt_file_id, receipt_override_reason, direct_reason)
          SELECT e.company_id, ${entry.recordId}::uuid, e.category, e.date_incurred, e.description,
                 e.billable_to_client, ${entry.receiptFileId}::uuid, e.receipt_override_reason, e.direct_reason
            FROM review.expense_submissions AS e
           WHERE e.company_id = ${uow.context.companyId} AND e.submission_id = ${entry.submissionId}
          RETURNING billable_to_client`,
      1,
    );
    return row!.billable_to_client === true;
  },

  async insertInvoiceLine(uow, line) {
    await insertRows(
      uow,
      sql`INSERT INTO ${invoiceLineItems} (company_id, record_id, source_record_id, description)
          SELECT e.company_id, ${line.recordId}::uuid, ${line.sourceRecordId}::uuid, e.description
            FROM review.expense_submissions AS e
           WHERE e.company_id = ${uow.context.companyId} AND e.submission_id = ${line.submissionId}
          RETURNING record_id`,
      1,
    );
  },
};
