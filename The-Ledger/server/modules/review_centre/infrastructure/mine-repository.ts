import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { IssueStatus, IssueType, ObservationType, Severity, SubmissionStatus, SubmissionType } from "../domain/codes";
import { RESOLVED_ISSUE_OPEN_MS } from "../domain/issue";
import type {
  EquipmentLine,
  ExpenseContent,
  FilePurpose,
  MineRepository,
  MyIssueRow,
  MySubmissionRow,
  MyTimesheet,
  Observation,
  ReportContent,
  StockLine,
  StoredFile,
} from "../domain/repositories";
import {
  expenseSubmissions,
  files,
  issueLogs,
  rejections,
  reportEquipmentLines,
  reportQaObservations,
  reportStockLines,
  reportSubmissions,
  submissions,
  timesheetSubmissions,
} from "./schema";

// The sender's own rows (Q4-04, Q4-06), newest first by the order of §3.12. A page's content and files
// are read by set, one statement for each table. Nothing of a timesheet's price is read here.

const micros = (column: SQL) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const epoch = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
const date = (value: unknown) => new Date(Number(value));
const optionalDate = (value: unknown) => (value === null ? null : date(value));
const all = (conditions: readonly (SQL | null)[]) =>
  sql.join(conditions.filter((c): c is SQL => c !== null), sql` AND `);

/** Rows of one owner column, grouped by it. */
function byId<T>(rows: readonly T[], idOf: (row: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const id = idOf(row);
    grouped.set(id, [...(grouped.get(id) ?? []), row]);
  }
  return grouped;
}

async function filesWhere(uow: UnitOfWork, column: typeof files.submissionId | typeof files.issueId, ids: readonly string[]) {
  if (ids.length === 0) return [] as StoredFile[];
  const rows = await uow.tx
    .select()
    .from(files)
    .where(and(eq(files.companyId, uow.context.companyId), inArray(column, [...ids])))
    .orderBy(asc(files.position), asc(files.fileId));
  return rows.map(({ companyId: _company, erasedAt: _erased, purpose, ...row }) => ({
    ...row,
    purpose: purpose as FilePurpose,
  }));
}

async function reportsOf(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, ReportContent>> {
  if (ids.length === 0) return new Map();
  const { companyId } = uow.context;
  const of = [...ids];
  const reports = await uow.tx
    .select({ submissionId: reportSubmissions.submissionId, workSummary: reportSubmissions.workSummary })
    .from(reportSubmissions)
    .where(and(eq(reportSubmissions.companyId, companyId), inArray(reportSubmissions.submissionId, of)));
  const stock = await uow.tx
    .select()
    .from(reportStockLines)
    .where(and(eq(reportStockLines.companyId, companyId), inArray(reportStockLines.submissionId, of)))
    .orderBy(asc(reportStockLines.lineNo));
  const equipment = await uow.tx
    .select()
    .from(reportEquipmentLines)
    .where(and(eq(reportEquipmentLines.companyId, companyId), inArray(reportEquipmentLines.submissionId, of)))
    .orderBy(asc(reportEquipmentLines.lineNo));
  const observations = await uow.tx
    .select()
    .from(reportQaObservations)
    .where(and(eq(reportQaObservations.companyId, companyId), inArray(reportQaObservations.submissionId, of)))
    .orderBy(asc(reportQaObservations.observationNo));
  const stockBy = byId(stock, (l) => l.submissionId);
  const equipmentBy = byId(equipment, (l) => l.submissionId);
  const observationBy = byId(observations, (o) => o.submissionId);
  return new Map(
    reports.map((r) => [
      r.submissionId,
      {
        workSummary: r.workSummary,
        stockLines: (stockBy.get(r.submissionId) ?? []).map(
          (l): StockLine => ({ stockItemId: l.stockItemId, quantity: l.quantity, unit: l.unit, notes: l.notes }),
        ),
        equipmentLines: (equipmentBy.get(r.submissionId) ?? []).map(
          (l): EquipmentLine => ({ assetId: l.assetId, durationMinutes: l.durationMinutes, notes: l.notes }),
        ),
        observations: (observationBy.get(r.submissionId) ?? []).map(
          (o): Observation => ({ observationType: o.observationType as ObservationType, description: o.description }),
        ),
      },
    ]),
  );
}

async function expensesOf(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, ExpenseContent>> {
  if (ids.length === 0) return new Map();
  const rows = await uow.tx
    .select()
    .from(expenseSubmissions)
    .where(
      and(eq(expenseSubmissions.companyId, uow.context.companyId), inArray(expenseSubmissions.submissionId, [...ids])),
    );
  return new Map(
    rows.map(({ companyId: _company, submissionId, category, receiptOverrideReason: _reason, ...rest }) => [
      submissionId,
      { ...rest, category: category as ExpenseContent["category"] },
    ]),
  );
}

async function timesheetsOf(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, MyTimesheet>> {
  if (ids.length === 0) return new Map();
  const rows = await uow.tx
    .select({
      submissionId: timesheetSubmissions.submissionId,
      startedAt: timesheetSubmissions.startedAt,
      endedAt: timesheetSubmissions.endedAt,
      breakMinutes: timesheetSubmissions.breakMinutes,
      workedSeconds: timesheetSubmissions.workedSeconds,
      notes: timesheetSubmissions.notes,
      pmClosed: timesheetSubmissions.pmClosed,
    })
    .from(timesheetSubmissions)
    .where(
      and(
        eq(timesheetSubmissions.companyId, uow.context.companyId),
        inArray(timesheetSubmissions.submissionId, [...ids]),
      ),
    );
  return new Map(rows.map(({ submissionId, ...row }) => [submissionId, row]));
}

export const mineRepository: MineRepository<UnitOfWork> = {
  async listSubmissions(uow, actorId, filter, after, limit) {
    const result = await uow.tx.execute(
      sql`SELECT s.submission_id AS "submissionId", s.submission_type AS "type", s.job_id AS "jobId",
                 s.shift_id AS "shiftId", s.status, ${epoch(sql`s.opened_at`)} AS "openedAt",
                 ${epoch(sql`s.submitted_at`)} AS "submittedAt",
                 s.rejected_submission_ref AS "rejectedSubmissionRef", r.reason AS "rejectionReason",
                 ${micros(sql`s.submitted_at`)} AS "at"
            FROM ${submissions} AS s
            LEFT JOIN ${rejections} AS r ON r.company_id = s.company_id AND r.submission_id = s.submission_id
           WHERE ${all([
             sql`s.company_id = ${uow.context.companyId}`,
             sql`(s.submitter_id = ${actorId} OR (s.work_of = ${actorId} AND s.status = 'rejected'))`,
             filter.submissionId === undefined ? null : sql`s.submission_id = ${filter.submissionId}`,
             filter.type === null ? null : sql`s.submission_type = ${filter.type}`,
             filter.status === null ? null : sql`s.status = ${filter.status}`,
             filter.jobId === null ? null : sql`s.job_id = ${filter.jobId}`,
             after === null
               ? null
               : sql`(s.submitted_at, s.submission_id) < (${after.at}::timestamptz, ${after.id}::uuid)`,
           ])}
           ORDER BY s.submitted_at DESC, s.submission_id DESC
           LIMIT ${limit}`,
    );
    return (result.rows as unknown as Record<string, unknown>[]).map(
      (r): MySubmissionRow => ({
        submissionId: r.submissionId as string,
        type: r.type as SubmissionType,
        jobId: r.jobId as string,
        shiftId: r.shiftId as string | null,
        status: r.status as SubmissionStatus,
        openedAt: optionalDate(r.openedAt),
        submittedAt: date(r.submittedAt),
        rejectedSubmissionRef: r.rejectedSubmissionRef as string | null,
        rejectionReason: r.rejectionReason as string | null,
        position: { at: r.at as string, id: r.submissionId as string },
      }),
    );
  },

  async contentsOf(uow, rows) {
    const idsOf = (type: SubmissionType) => rows.filter((r) => r.type === type).map((r) => r.submissionId);
    const declared = await filesWhere(uow, files.submissionId, rows.map((r) => r.submissionId));
    return {
      timesheets: await timesheetsOf(uow, idsOf("timesheet")),
      reports: await reportsOf(uow, idsOf("report")),
      expenses: await expensesOf(uow, idsOf("expense")),
      files: byId(declared, (f) => f.submissionId!),
    };
  },

  async listIssues(uow, actorId, filter, after, limit) {
    // The stored `resolved` reads as `closed` once it is more than 7 days old (domain/issue.ts).
    const stale = sql`i.resolved_at < statement_timestamp() - make_interval(secs => ${RESOLVED_ISSUE_OPEN_MS / 1000})`;
    const ofStatus = (status: IssueStatus): SQL => {
      if (status === "resolved") return sql`(i.status = 'resolved' AND NOT ${stale})`;
      if (status === "closed") return sql`(i.status = 'closed' OR (i.status = 'resolved' AND ${stale}))`;
      return sql`i.status = ${status}`;
    };
    const result = await uow.tx.execute(
      sql`SELECT i.issue_id AS "issueId", i.job_id AS "jobId", i.site_id AS "siteId", i.reported_by AS "reportedBy",
                 i.issue_type AS "issueType", i.severity, i.title, i.description, i.cost_request AS "costRequest",
                 i.status, i.resolution_note AS "resolutionNote", i.close_reason AS "closeReason",
                 ${epoch(sql`i.created_at`)} AS "createdAt", ${epoch(sql`i.captured_at`)} AS "capturedAt",
                 ${epoch(sql`i.assignment_removed_at`)} AS "assignmentRemovedAt",
                 ${epoch(sql`i.acknowledged_at`)} AS "acknowledgedAt", i.acknowledged_by AS "acknowledgedBy",
                 ${epoch(sql`i.in_progress_at`)} AS "inProgressAt", i.in_progress_by AS "inProgressBy",
                 ${epoch(sql`i.resolved_at`)} AS "resolvedAt", i.resolved_by AS "resolvedBy",
                 ${epoch(sql`i.closed_at`)} AS "closedAt", i.closed_by AS "closedBy",
                 i.offline_queued AS "offlineQueued", i.device_id AS "deviceId",
                 ${micros(sql`i.created_at`)} AS "at"
            FROM ${issueLogs} AS i
           WHERE ${all([
             sql`i.company_id = ${uow.context.companyId}`,
             sql`i.reported_by = ${actorId}`,
             filter.issueId === undefined ? null : sql`i.issue_id = ${filter.issueId}`,
             filter.status === null ? null : ofStatus(filter.status),
             filter.jobId === null ? null : sql`i.job_id = ${filter.jobId}`,
             after === null ? null : sql`(i.created_at, i.issue_id) < (${after.at}::timestamptz, ${after.id}::uuid)`,
           ])}
           ORDER BY i.created_at DESC, i.issue_id DESC
           LIMIT ${limit}`,
    );
    return (result.rows as unknown as Record<string, unknown>[]).map(({ at, ...r }): MyIssueRow => {
      const row = r as unknown as Omit<MyIssueRow, "position">;
      return {
        ...row,
        issueType: r.issueType as IssueType,
        severity: r.severity as Severity,
        status: r.status as IssueStatus,
        createdAt: date(r.createdAt),
        capturedAt: optionalDate(r.capturedAt),
        assignmentRemovedAt: optionalDate(r.assignmentRemovedAt),
        acknowledgedAt: optionalDate(r.acknowledgedAt),
        inProgressAt: optionalDate(r.inProgressAt),
        resolvedAt: optionalDate(r.resolvedAt),
        closedAt: optionalDate(r.closedAt),
        position: { at: at as string, id: r.issueId as string },
      };
    });
  },

  async filesOfIssues(uow, issueIds) {
    return byId(await filesWhere(uow, files.issueId, issueIds), (f) => f.issueId!);
  },
};
