import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { IssueStatus, IssueType, Severity } from "../domain/codes";
import type { IssueRepository } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { issueLogs } from "./schema";

// T4-10 with its photos: written in one transaction. A row is born `open`.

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
    if (row === undefined) return null;
    const { companyId: _company, createdXact: _xact, issueType, severity, status, ...rest } = row;
    return {
      ...rest,
      issueType: issueType as IssueType,
      severity: severity as Severity,
      status: status as IssueStatus,
    };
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
