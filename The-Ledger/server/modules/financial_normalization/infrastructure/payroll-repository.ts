import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { PayrollStore, StoredExport } from "../domain/payroll-store";
import {
  correctionRecords,
  correctionRequests,
  payrollExports,
  payrollRecordEntries,
  payrollRecords,
  records,
  timesheetEntries,
} from "./schema";

// The writes, locks and reads of an export (§3.6, §4.9, §4.13, §5.6). Every table of a statement is
// held to the unit's company. An entry's current figures are those of its correction of highest
// sequence, else its own: one definition, for the list, the digest, the checks after the locks and the
// rows written, so that the four cannot differ.

type Row = Record<string, unknown>;
const at = (value: unknown) => new Date(Number(value));
const epoch = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
const micros = (column: SQL) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const money = (value: SQL) => sql`(${value})::numeric(30,2)::text`;
const ids = (values: readonly string[]) => sql`${sql.param([...values])}::uuid[]`;

/** The latest correction of the record `of`, as `c`; no row where there is none. */
const latest = (of: SQL) => sql`LEFT JOIN LATERAL (
  SELECT x.* FROM ${correctionRecords} AS x
   WHERE x.company_id = ${of}.company_id AND x.record_id = ${of}.record_id
   ORDER BY x.sequence DESC LIMIT 1) AS c ON true`;

/** Of the entry `t` with its latest correction `c`: more time worked than from its start to its end. */
const aboveShift = sql`coalesce(c.corrected_worked_seconds, t.worked_seconds)
  > ceil(extract(epoch FROM (t.ended_at - t.started_at)))`;

const waiting = (of: SQL) => sql`EXISTS (SELECT 1 FROM ${correctionRequests} AS w
   WHERE w.company_id = ${of}.company_id AND w.record_id = ${of}.record_id AND w.status = 'pending')`;

/** The record `of` is in no export. */
const unexported = (of: SQL) => sql`NOT EXISTS (SELECT 1 FROM ${payrollRecordEntries} AS done
   WHERE done.company_id = ${of}.company_id AND done.record_id = ${of}.record_id)`;

/** The labour entries of the company that are not voided, as they are now. `where` narrows them. */
const entries = (company: string, where: SQL) => sql`
  SELECT r.record_id, r.worker_id, r.job_id, t.classification, t.work_date,
         coalesce(c.corrected_worked_seconds, t.worked_seconds) AS worked_seconds,
         coalesce(c.corrected_quantity, t.billable_seconds)::bigint AS billable_seconds,
         coalesce(c.corrected_amount, r.amount) AS gross_value,
         coalesce(c.sequence, 0) AS correction_sequence,
         ${aboveShift} AS above_shift,
         ${waiting(sql`r`)} AS waiting
    FROM ${records} AS r
    JOIN ${timesheetEntries} AS t ON t.company_id = r.company_id AND t.record_id = r.record_id
    ${latest(sql`r`)}
   WHERE r.company_id = ${company} AND r.status <> 'voided' AND ${where}`;

/** What an export of the date would take now. */
const due = (periodEnd: string) => sql`t.work_date <= ${periodEnd} AND ${unexported(sql`r`)}`;

/** Count, total, marks and digest over `sel`. An empty selection has a total of 0.00 and a digest too. */
const totalsOfSel = sql`
  SELECT count(*)::int AS entry_count, ${money(sql`coalesce(sum(gross_value), 0)`)} AS gross,
         (count(*) FILTER (WHERE waiting))::int AS pending, (count(*) FILTER (WHERE above_shift))::int AS above,
         encode(sha256(convert_to(coalesce(string_agg(record_id::text || ':' || correction_sequence::text, ','
           ORDER BY record_id), ''), 'UTF8')), 'hex') AS digest
    FROM sel`;

/**
 * Of the claim `e` on the entry `t`: a correction later than the export voids it or changes its worked
 * time or its rate from what they were just before (§4.9). Billable time alone never counts, a change
 * too small to move a penny does, and it stays true when a later correction puts the figures back.
 * `flagsPay` is the same test of one approval.
 */
const correctedAfterExport = sql`EXISTS (SELECT 1 FROM (
    SELECT h.sequence, q.kind, h.corrected_worked_seconds AS worked, h.corrected_unit_value AS rate,
           coalesce(lag(h.corrected_worked_seconds) OVER chain, t.worked_seconds) AS worked_before,
           coalesce(lag(h.corrected_unit_value) OVER chain, t.rate) AS rate_before
      FROM ${correctionRecords} AS h
      JOIN ${correctionRequests} AS q ON q.company_id = h.company_id AND q.request_id = h.request_id
     WHERE h.company_id = e.company_id AND h.record_id = e.record_id
    WINDOW chain AS (ORDER BY h.sequence)) AS f
  WHERE f.sequence > e.correction_sequence
    AND (f.kind = 'void' OR f.worked <> f.worked_before OR f.rate <> f.rate_before))`;

/** Exports chosen by `chosen`, each with its sums and with what is counted now over its entries. */
const exportStatement = (chosen: SQL) => sql`
  WITH x AS (${chosen}),
  -- One pass over the entries of all the chosen exports. Every entry: hours typed above a shift are above
  -- it with no correction (D-33, D-51).
  marks AS (
    SELECT p.export_id, (count(*) FILTER (WHERE ${aboveShift}))::int AS above
      FROM x
      JOIN ${payrollRecords} AS p ON p.company_id = x.company_id AND p.export_id = x.export_id
      JOIN ${payrollRecordEntries} AS e ON e.company_id = p.company_id AND e.payroll_record_id = p.payroll_record_id
      JOIN ${timesheetEntries} AS t ON t.company_id = e.company_id AND t.record_id = e.record_id
      ${latest(sql`e`)}
     GROUP BY p.export_id)
  SELECT x.export_id, x.period_start::text AS period_start, x.period_end::text AS period_end, x.created_by,
         ${epoch(sql`x.created_at`)} AS created_at, ${micros(sql`x.created_at`)} AS position,
         sums.entry_count, sums.gross, asked.pending, coalesce(marks.above, 0) AS above
    FROM x
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(p.entry_count), 0)::int AS entry_count, ${money(sql`coalesce(sum(p.gross_value), 0)`)} AS gross
       FROM ${payrollRecords} AS p WHERE p.company_id = x.company_id AND p.export_id = x.export_id) AS sums
   CROSS JOIN LATERAL (
     -- From the waiting requests, which are few (§3.10); an entry has one at most.
     SELECT count(*)::int AS pending
       FROM ${correctionRequests} AS w
       JOIN ${payrollRecordEntries} AS e ON e.company_id = w.company_id AND e.record_id = w.record_id
       JOIN ${payrollRecords} AS p ON p.company_id = e.company_id AND p.payroll_record_id = e.payroll_record_id
      WHERE w.company_id = x.company_id AND w.status = 'pending' AND p.export_id = x.export_id) AS asked
    LEFT JOIN marks ON marks.export_id = x.export_id
   ORDER BY x.created_at DESC, x.export_id DESC`;

const exportOf = (row: Row): StoredExport & { readonly position: string } => ({
  exportId: String(row.export_id),
  periodStart: String(row.period_start),
  periodEnd: String(row.period_end),
  createdBy: String(row.created_by),
  createdAt: at(row.created_at),
  position: String(row.position),
  entryCount: Number(row.entry_count),
  grossValue: String(row.gross),
  pendingRequests: Number(row.pending),
  hoursAboveShift: Number(row.above),
});

export const payrollRepository: PayrollStore<UnitOfWork> = {
  async listUnexported(uow, periodEnd, page) {
    const after =
      page.after === null
        ? sql``
        : sql`WHERE (work_date, record_id) > (${page.after.workDate}::date, ${page.after.recordId}::uuid)`;
    // One statement: the totals and the page are of one moment, so that the digest covers what is shown.
    const result = await uow.tx.execute(sql`
      WITH sel AS (${entries(uow.context.companyId, due(periodEnd))}),
      totals AS (${totalsOfSel}),
      page AS (SELECT * FROM sel ${after} ORDER BY work_date, record_id LIMIT ${page.limit})
      SELECT totals.*, page.record_id, page.worker_id, page.job_id, page.classification,
             page.work_date::text AS work_date, page.worked_seconds, page.billable_seconds,
             page.gross_value::numeric(30,2)::text AS gross_value, page.waiting, page.above_shift
        FROM totals LEFT JOIN page ON true
       ORDER BY page.work_date, page.record_id`);
    const rows = result.rows as Row[];
    const totals = rows[0]!;
    return {
      entryCount: Number(totals.entry_count),
      grossValue: String(totals.gross),
      selectionDigest: String(totals.digest),
      pendingRequests: Number(totals.pending),
      hoursAboveShift: Number(totals.above),
      entries: rows
        .filter((row) => row.record_id !== null)
        .map((row) => ({
          recordId: String(row.record_id),
          workerId: String(row.worker_id),
          classification: String(row.classification),
          jobId: String(row.job_id),
          workDate: String(row.work_date),
          workedSeconds: Number(row.worked_seconds),
          billableSeconds: Number(row.billable_seconds),
          grossValue: String(row.gross_value),
          requestWaiting: row.waiting === true,
          hoursAboveShift: row.above_shift === true,
        })),
    };
  },

  async lockUnexported(uow, periodEnd) {
    const result = await uow.tx.execute(sql`
      SELECT r.record_id FROM ${records} AS r
        JOIN ${timesheetEntries} AS t ON t.company_id = r.company_id AND t.record_id = r.record_id
       WHERE r.company_id = ${uow.context.companyId} AND r.status <> 'voided' AND ${due(periodEnd)}
       ORDER BY r.record_id
         FOR NO KEY UPDATE OF r`);
    return (result.rows as Row[]).map((row) => String(row.record_id));
  },

  async selectLocked(uow, periodEnd, locked) {
    const result = await uow.tx.execute(sql`
      WITH sel AS (${entries(uow.context.companyId, sql`r.record_id = ANY(${ids(locked)}) AND ${due(periodEnd)}`)})
      SELECT totals.*, (SELECT coalesce(array_agg(record_id::text ORDER BY record_id), '{}') FROM sel) AS record_ids
        FROM (${totalsOfSel}) AS totals`);
    const [row] = result.rows as Row[];
    return {
      entryCount: Number(row!.entry_count),
      grossValue: String(row!.gross),
      selectionDigest: String(row!.digest),
      recordIds: row!.record_ids as string[],
    };
  },

  async insertExport(uow, made) {
    const result = await uow.tx.execute(sql`
      INSERT INTO ${payrollExports} (company_id, export_id, period_start, period_end, created_by)
      VALUES (${uow.context.companyId}, ${made.exportId}, ${made.periodStart}, ${made.periodEnd}, ${made.createdBy})
      ON CONFLICT DO NOTHING RETURNING export_id`);
    return result.rows.length === 1;
  },

  async insertPayroll(uow, exportId, recordIds) {
    const { companyId } = uow.context;
    const chosen = entries(companyId, sql`r.record_id = ANY(${ids(recordIds)})`);
    const made = await uow.tx.execute(sql`
      INSERT INTO ${payrollRecords} (company_id, payroll_record_id, export_id, worker_id, classification,
        worked_seconds, billable_seconds, gross_value, entry_count)
      SELECT ${companyId}, gen_random_uuid(), ${exportId}, n.worker_id, n.classification,
             sum(n.worked_seconds), sum(n.billable_seconds), sum(n.gross_value), count(*)
        FROM (${chosen}) AS n
       GROUP BY n.worker_id, n.classification
      RETURNING payroll_record_id`);
    await uow.tx.execute(sql`
      INSERT INTO ${payrollRecordEntries} (company_id, record_id, payroll_record_id, worked_seconds,
        billable_seconds, gross_value, correction_sequence)
      SELECT ${companyId}, n.record_id, p.payroll_record_id, n.worked_seconds, n.billable_seconds,
             n.gross_value, n.correction_sequence
        FROM (${chosen}) AS n
        JOIN ${payrollRecords} AS p ON p.company_id = ${companyId} AND p.export_id = ${exportId}
         AND p.worker_id = n.worker_id AND p.classification = n.classification`);
    return { payrollRecords: made.rows.length };
  },

  async findExport(uow, exportId) {
    const result = await uow.tx.execute(
      exportStatement(sql`SELECT h.* FROM ${payrollExports} AS h
        WHERE h.company_id = ${uow.context.companyId} AND h.export_id = ${exportId}`),
    );
    const [row] = result.rows as Row[];
    return row === undefined ? null : exportOf(row);
  },

  async findPeriod(uow, exportId) {
    const result = await uow.tx.execute(sql`
      SELECT h.period_start::text AS period_start, h.period_end::text AS period_end FROM ${payrollExports} AS h
       WHERE h.company_id = ${uow.context.companyId} AND h.export_id = ${exportId}`);
    const [row] = result.rows as Row[];
    return row === undefined ? null : { periodStart: String(row.period_start), periodEnd: String(row.period_end) };
  },

  async listExports(uow, page) {
    const after =
      page.after === null
        ? sql``
        : sql`AND (h.created_at, h.export_id) < (${page.after.createdAt}::timestamptz, ${page.after.exportId}::uuid)`;
    const result = await uow.tx.execute(
      exportStatement(sql`SELECT h.* FROM ${payrollExports} AS h WHERE h.company_id = ${uow.context.companyId}
        ${after} ORDER BY h.created_at DESC, h.export_id DESC LIMIT ${page.limit}`),
    );
    return (result.rows as Row[]).map(exportOf);
  },

  async listPayrollRecords(uow, exportId, page) {
    const after =
      page.after === null
        ? sql``
        : sql`AND (h.worker_id, h.classification) > (${page.after.workerId}::uuid, ${page.after.classification})`;
    const result = await uow.tx.execute(sql`
      SELECT p.payroll_record_id, p.worker_id, p.classification, p.worked_seconds, p.billable_seconds,
             ${money(sql`p.gross_value`)} AS gross, p.entry_count, marks.corrected, marks.waiting
        FROM (SELECT h.* FROM ${payrollRecords} AS h
               WHERE h.company_id = ${uow.context.companyId} AND h.export_id = ${exportId} ${after}
               ORDER BY h.worker_id, h.classification LIMIT ${page.limit}) AS p
       CROSS JOIN LATERAL (
         SELECT bool_or(${correctedAfterExport}) AS corrected, bool_or(${waiting(sql`e`)}) AS waiting
           FROM ${payrollRecordEntries} AS e
           JOIN ${timesheetEntries} AS t ON t.company_id = e.company_id AND t.record_id = e.record_id
          WHERE e.company_id = p.company_id AND e.payroll_record_id = p.payroll_record_id) AS marks
       ORDER BY p.worker_id, p.classification`);
    return (result.rows as Row[]).map((row) => ({
      payrollRecordId: String(row.payroll_record_id),
      workerId: String(row.worker_id),
      classification: String(row.classification),
      workedSeconds: Number(row.worked_seconds),
      billableSeconds: Number(row.billable_seconds),
      grossValue: String(row.gross),
      entryCount: Number(row.entry_count),
      correctedSinceExport: row.corrected === true,
      requestWaiting: row.waiting === true,
    }));
  },

  async listFileRecords(uow, exportId, classification) {
    const result = await uow.tx.execute(sql`
      SELECT p.worker_id, p.worked_seconds, p.billable_seconds, ${money(sql`p.gross_value`)} AS gross, p.entry_count,
             array_agg(DISTINCT r.job_id::text) AS job_ids, min(t.work_date)::text AS earliest
        FROM ${payrollRecords} AS p
        JOIN ${payrollRecordEntries} AS e ON e.company_id = p.company_id AND e.payroll_record_id = p.payroll_record_id
        JOIN ${records} AS r ON r.company_id = e.company_id AND r.record_id = e.record_id
        JOIN ${timesheetEntries} AS t ON t.company_id = e.company_id AND t.record_id = e.record_id
       WHERE p.company_id = ${uow.context.companyId} AND p.export_id = ${exportId}
         AND p.classification = ${classification}
       GROUP BY p.company_id, p.payroll_record_id
       ORDER BY p.worker_id`);
    return (result.rows as Row[]).map((row) => ({
      workerId: String(row.worker_id),
      workedSeconds: Number(row.worked_seconds),
      billableSeconds: Number(row.billable_seconds),
      grossValue: String(row.gross),
      entryCount: Number(row.entry_count),
      jobIds: row.job_ids as string[],
      earliestWorkDate: String(row.earliest),
    }));
  },

  async listCorrectedAfterExport(uow, page) {
    const { companyId } = uow.context;
    const conditions: SQL[] = [correctedAfterExport];
    if (page.exportId !== null) conditions.push(sql`p.export_id = ${page.exportId}`);
    if (page.workerId !== null) conditions.push(sql`p.worker_id = ${page.workerId}`);
    if (page.after !== null) {
      conditions.push(sql`(p.worker_id, t.work_date, e.record_id)
        > (${page.after.workerId}::uuid, ${page.after.workDate}::date, ${page.after.recordId}::uuid)`);
    }
    // Driven from the corrected records, which are few (§3.10).
    const result = await uow.tx.execute(sql`
      SELECT p.worker_id, t.work_date::text AS work_date, e.record_id, r.job_id, p.export_id,
             ${money(sql`e.gross_value`)} AS exported_gross,
             ${money(sql`coalesce(c.corrected_amount, r.amount)`)} AS current_gross,
             ${epoch(sql`c.approved_at`)} AS corrected_at
        FROM (SELECT DISTINCT record_id FROM ${correctionRecords} WHERE company_id = ${companyId}) AS d
        JOIN ${payrollRecordEntries} AS e ON e.company_id = ${companyId} AND e.record_id = d.record_id
        JOIN ${payrollRecords} AS p ON p.company_id = e.company_id AND p.payroll_record_id = e.payroll_record_id
        JOIN ${records} AS r ON r.company_id = e.company_id AND r.record_id = e.record_id
        JOIN ${timesheetEntries} AS t ON t.company_id = e.company_id AND t.record_id = e.record_id
        ${latest(sql`e`)}
       WHERE ${sql.join(conditions, sql` AND `)}
       ORDER BY p.worker_id, t.work_date, e.record_id
       LIMIT ${page.limit}`);
    return (result.rows as Row[]).map((row) => ({
      workerId: String(row.worker_id),
      workDate: String(row.work_date),
      recordId: String(row.record_id),
      jobId: String(row.job_id),
      exportId: String(row.export_id),
      exportedGross: String(row.exported_gross),
      currentGross: String(row.current_gross),
      lastCorrectedAt: at(row.corrected_at),
    }));
  },

  async findExportedEntry(uow, recordId) {
    const result = await uow.tx.execute(sql`
      SELECT p.export_id, e.payroll_record_id, ${money(sql`e.gross_value`)} AS gross
        FROM ${payrollRecordEntries} AS e
        JOIN ${payrollRecords} AS p ON p.company_id = e.company_id AND p.payroll_record_id = e.payroll_record_id
       WHERE e.company_id = ${uow.context.companyId} AND e.record_id = ${recordId}`);
    const [row] = result.rows as Row[];
    return row === undefined
      ? null
      : {
          exportId: String(row.export_id),
          payrollRecordId: String(row.payroll_record_id),
          grossValue: String(row.gross),
        };
  },
};
