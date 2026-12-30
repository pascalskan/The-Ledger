import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { SubmissionStatus, SubmissionType } from "../domain/codes";
import { lineageOf, type ShiftSubmission } from "../domain/correction";
import {
  lineageKey,
  type MineRepository,
  type MyIssueRow,
  type MySubmissionRow,
  type MyTimesheet,
  type StoredExpense,
} from "../domain/repositories";
import { expensesByIds } from "./expense-repository";
import { fileRepository, listFilesWhere } from "./file-repository";
import { readsAs, toStored } from "./issue-repository";
import { reportsByIds } from "./report-repository";
import { counts } from "./header";
import { files, issueLogs, rejections, submissions, timesheetSubmissions } from "./schema";
import { date, epoch, micros, optionalDate } from "./sql-time";

// The sender's own rows (Q4-04, Q4-06), newest first by the order of §3.12. A page's content and files
// are read by set, one statement for each table. Nothing of a timesheet's price is read here.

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

/** The sender's expenses without the reviewer's override reason, which is not theirs to see. */
async function expensesOf(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, Omit<StoredExpense, "receiptOverrideReason">>> {
  const stored = await expensesByIds(uow, ids);
  return new Map([...stored].map(([id, { receiptOverrideReason: _reason, ...expense }]) => [id, expense]));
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
  // Own rows and re-entries of the actor's work are read as two branches, each on the index that gives
  // its order (§3.12): one condition with OR has none, and a long history would be sorted for every
  // page. No row is in both, since `work_of` is never the submitter.
  async listSubmissions(uow, actorId, filter, after, limit) {
    const branch = (whose: SQL) =>
      sql`(SELECT submission_id, submission_type, job_id, shift_id, status, opened_at, submitted_at,
                  rejected_submission_ref, company_id, submitter_id, work_of, opened_by, is_direct
             FROM ${submissions}
            WHERE ${all([
              sql`company_id = ${uow.context.companyId}`,
              whose,
              filter.submissionId === undefined ? null : sql`submission_id = ${filter.submissionId}`,
              filter.type === null ? null : sql`submission_type = ${filter.type}`,
              filter.status === null ? null : sql`status = ${filter.status}`,
              filter.jobId === null ? null : sql`job_id = ${filter.jobId}`,
              after === null ? null : sql`(submitted_at, submission_id) < (${after.at}::timestamptz, ${after.id}::uuid)`,
            ])}
            ORDER BY submitted_at DESC, submission_id DESC
            LIMIT ${limit})`;
    const result = await uow.tx.execute(
      sql`SELECT s.submission_id AS "submissionId", s.submission_type AS "type", s.job_id AS "jobId",
                 s.shift_id AS "shiftId", s.status, ${epoch(sql`s.opened_at`)} AS "openedAt",
                 ${epoch(sql`s.submitted_at`)} AS "submittedAt",
                 s.rejected_submission_ref AS "rejectedSubmissionRef", r.reason AS "rejectionReason",
                 s.submitter_id AS "submitterId", coalesce(s.work_of, s.submitter_id) AS "authorId",
                 s.opened_by AS "openedBy", s.is_direct AS "isDirect",
                 ${micros(sql`s.submitted_at`)} AS "at"
            FROM (${branch(sql`submitter_id = ${actorId}`)}
                   UNION ALL
                  ${branch(sql`work_of = ${actorId} AND status = 'rejected'`)}) AS s
            LEFT JOIN ${rejections} AS r ON r.company_id = s.company_id AND r.submission_id = s.submission_id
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
        submitterId: r.submitterId as string,
        authorId: r.authorId as string,
        openedBy: r.openedBy as string | null,
        isDirect: r.isDirect as boolean,
      }),
    );
  },

  async contentsOf(uow, rows) {
    const idsOf = (type: SubmissionType) => rows.filter((r) => r.type === type).map((r) => r.submissionId);
    const ids = rows.map((r) => r.submissionId);
    const declared = ids.length === 0 ? [] : await listFilesWhere(uow, inArray(files.submissionId, ids));
    return {
      timesheets: await timesheetsOf(uow, idsOf("timesheet")),
      reports: await reportsByIds(uow, idsOf("report")),
      expenses: await expensesOf(uow, idsOf("expense")),
      files: byId(declared, (f) => f.submissionId!),
    };
  },

  async correctionFacts(uow, rows) {
    const { companyId } = uow.context;
    const shiftIds = [...new Set(rows.flatMap((r) => (r.shiftId === null ? [] : [r.shiftId])))];
    const grouped = new Map<string, ShiftSubmission[]>();
    if (shiftIds.length > 0) {
      const result = await uow.tx.execute(
        sql`SELECT shift_id AS "shiftId", submission_type AS "type", submission_id AS "submissionId", status
              FROM ${submissions}
             WHERE company_id = ${companyId} AND shift_id = ANY(${sql.param(shiftIds)}::uuid[])
             ORDER BY submitted_at DESC, submission_id DESC`,
      );
      for (const row of result.rows as unknown as (ShiftSubmission & { shiftId: string; type: SubmissionType })[]) {
        const key = lineageKey(row.shiftId, row.type);
        grouped.set(key, [...(grouped.get(key) ?? []), row]);
      }
    }
    const ids = rows.filter((r) => r.type === "expense").map((r) => r.submissionId);
    const corrected =
      ids.length === 0
        ? []
        : (
            await uow.tx.execute(
              sql`SELECT DISTINCT rejected_submission_ref AS "id" FROM ${submissions}
                   WHERE company_id = ${companyId} AND rejected_submission_ref = ANY(${sql.param(ids)}::uuid[])
                     AND ${counts(sql`status`)}`,
            )
          ).rows;
    return {
      lineages: new Map([...grouped].map(([key, found]) => [key, lineageOf(found)])),
      corrected: new Set((corrected as unknown as { id: string }[]).map((r) => r.id)),
    };
  },

  async listIssues(uow, actorId, filter, after, limit) {
    const rows = await uow.tx
      .select({ issue: issueLogs, position: sql<string>`${micros(sql`${issueLogs.createdAt}`)}` })
      .from(issueLogs)
      .where(
        and(
          eq(issueLogs.companyId, uow.context.companyId),
          eq(issueLogs.reportedBy, actorId),
          filter.issueId === undefined ? undefined : eq(issueLogs.issueId, filter.issueId),
          filter.status === null ? undefined : readsAs(filter.status, filter.now),
          filter.jobId === null ? undefined : eq(issueLogs.jobId, filter.jobId),
          after === null
            ? undefined
            : sql`(${issueLogs.createdAt}, ${issueLogs.issueId}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(issueLogs.createdAt), desc(issueLogs.issueId))
      .limit(limit);
    return rows.map((row): MyIssueRow => ({ ...toStored(row.issue), position: { at: row.position, id: row.issue.issueId } }));
  },

  async filesOfIssues(uow, issueIds) {
    return byId(await fileRepository.listForIssues(uow, issueIds), (f) => f.issueId!);
  },
};
