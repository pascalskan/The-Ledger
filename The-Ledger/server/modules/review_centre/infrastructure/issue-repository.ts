import { and, asc, desc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { IssueStatus, IssueType, Severity } from "../domain/codes";
import { RESOLVED_ISSUE_OPEN_MS } from "../domain/issue";
import type { IssueChange, IssueRepository, StoredIssue } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { expenseSubmissions, issueLogs, submissions } from "./schema";

// T4-10 with its photos: written in one transaction. A row is born `open`.

type Stored = typeof issueLogs.$inferSelect;

export function toStored(row: Stored): StoredIssue {
  const { companyId: _company, createdXact: _xact, issueType, severity, status, ...rest } = row;
  return {
    ...rest,
    issueType: issueType as IssueType,
    severity: severity as Severity,
    status: status as IssueStatus,
  };
}

/** The columns a step writes: the stamp of its status, and the note or reason that goes with it. */
function stampOf(change: IssueChange) {
  const now = sql`clock_timestamp()`;
  switch (change.to) {
    case "acknowledged":
      return { acknowledgedAt: now, acknowledgedBy: change.by };
    case "in_progress":
      return { inProgressAt: now, inProgressBy: change.by };
    case "resolved":
      return { resolvedAt: now, resolvedBy: change.by, resolutionNote: change.resolutionNote };
    case "closed":
      return { closedAt: now, closedBy: change.by, closeReason: change.closeReason };
  }
}

/**
 * The status as it reads at `now` (§4.2): the rule of `issueStatusAt`, asked of the database. The one
 * form of it: every list that filters by status uses it, with the clock its answer is read against.
 */
export function readsAs(status: IssueStatus, now: Date): SQL | undefined {
  // To the millisecond, as the domain reads the stamp.
  const resolved = sql`date_trunc('milliseconds', ${issueLogs.resolvedAt})`;
  const cutoff = sql`${new Date(now.getTime() - RESOLVED_ISSUE_OPEN_MS).toISOString()}::timestamptz`;
  if (status === "closed") {
    return or(eq(issueLogs.status, "closed"), and(eq(issueLogs.status, "resolved"), lt(resolved, cutoff)));
  }
  if (status === "resolved") return and(eq(issueLogs.status, "resolved"), gte(resolved, cutoff));
  return eq(issueLogs.status, status);
}

export const issueRepository: IssueRepository<UnitOfWork> = {
  async insertIssue(uow, i) {
    const result = await uow.tx.execute(
      sql`INSERT INTO ${issueLogs}
            (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description,
             cost_request, captured_at, offline_queued, device_id, assignment_removed_at)
          VALUES (${uow.context.companyId}, ${i.issueId}, ${i.jobId}, ${i.siteId}, ${i.reportedBy}, ${i.issueType},
                  ${i.severity}, ${i.title}, ${i.description}, ${i.costRequest},
                  ${i.capturedAt?.toISOString() ?? null}, ${i.offlineQueued}, ${i.deviceId},
                  ${i.assignmentRemovedAt?.toISOString() ?? null})
          ON CONFLICT DO NOTHING`,
    );
    if (result.rowCount !== 1) return "id_taken";
    const owner = { submissionId: null, issueId: i.issueId, uploadedBy: i.reportedBy };
    return (await insertFiles(uow, owner, i.files)) ? "inserted" : "file_id_taken";
  },

  async findIssue(uow, issueId) {
    const [row] = await uow.tx
      .select()
      .from(issueLogs)
      .where(and(eq(issueLogs.companyId, uow.context.companyId), eq(issueLogs.issueId, issueId)));
    return row === undefined ? null : toStored(row);
  },

  async readClock(uow) {
    const result = await uow.tx.execute(sql`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms`);
    return new Date(Number((result.rows[0] as { ms: number }).ms));
  },

  async lockIssue(uow, issueId) {
    const [row] = await uow.tx
      .select()
      .from(issueLogs)
      .where(and(eq(issueLogs.companyId, uow.context.companyId), eq(issueLogs.issueId, issueId)))
      .for("no key update");
    return row === undefined ? null : toStored(row);
  },

  async changeStatus(uow, issueId, change) {
    const [row] = await uow.tx
      .update(issueLogs)
      .set({ status: change.to, ...stampOf(change) })
      .where(and(eq(issueLogs.companyId, uow.context.companyId), eq(issueLogs.issueId, issueId)))
      .returning();
    // The caller holds the row's lock.
    return toStored(row!);
  },

  async listIssues(uow, filter) {
    if (filter.jobIds?.length === 0) return [];
    const rows = await uow.tx
      .select({
        issue: issueLogs,
        position: sql<string>`to_char(${issueLogs.createdAt} AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(issueLogs)
      .where(
        and(
          eq(issueLogs.companyId, uow.context.companyId),
          // One array parameter, whatever the number of jobs.
          filter.jobIds === null ? undefined : sql`${issueLogs.jobId} = ANY(${sql.param([...filter.jobIds])}::uuid[])`,
          filter.status === null ? undefined : readsAs(filter.status, filter.now),
          filter.severity === null ? undefined : eq(issueLogs.severity, filter.severity),
          filter.reporterId === null ? undefined : eq(issueLogs.reportedBy, filter.reporterId),
          filter.after === null
            ? undefined
            : sql`(${issueLogs.createdAt}, ${issueLogs.issueId}) < (${filter.after.createdAt}::timestamptz, ${filter.after.issueId}::uuid)`,
        ),
      )
      .orderBy(desc(issueLogs.createdAt), desc(issueLogs.issueId))
      .limit(filter.limit);
    return rows.map((row) => ({ ...toStored(row.issue), position: row.position }));
  },

  async listExpenseLinks(uow, issueIds) {
    if (issueIds.length === 0) return [];
    const rows = await uow.tx
      .select({
        issueId: expenseSubmissions.sourceIssueId,
        submissionId: expenseSubmissions.submissionId,
        jobId: submissions.jobId,
      })
      .from(expenseSubmissions)
      .innerJoin(
        submissions,
        and(
          eq(submissions.companyId, expenseSubmissions.companyId),
          eq(submissions.submissionId, expenseSubmissions.submissionId),
        ),
      )
      .where(
        and(
          eq(expenseSubmissions.companyId, uow.context.companyId),
          inArray(expenseSubmissions.sourceIssueId, [...issueIds]),
        ),
      )
      .orderBy(asc(expenseSubmissions.submissionId));
    // The condition on the issue ids leaves no null.
    return rows.map((row) => ({ ...row, issueId: row.issueId! }));
  },

  async listUnacknowledgedSerious(uow, jobId) {
    const rows = await uow.tx
      .select({ issueId: issueLogs.issueId })
      .from(issueLogs)
      .where(
        and(
          eq(issueLogs.companyId, uow.context.companyId),
          eq(issueLogs.jobId, jobId),
          eq(issueLogs.status, "open"),
          inArray(issueLogs.severity, ["safety", "critical"]),
        ),
      )
      .orderBy(asc(issueLogs.createdAt), asc(issueLogs.issueId));
    return rows.map((row) => row.issueId);
  },
};
