import { and, asc, eq, inArray } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ClosureRepository, UnfinishedIssue } from "../domain/closure-repository";
import { issueLogs } from "./schema";

export const closureRepository: ClosureRepository<UnitOfWork> = {
  async listUnfinishedIssues(uow, jobId) {
    const rows = await uow.tx
      .select({
        issueId: issueLogs.issueId,
        severity: issueLogs.severity,
        status: issueLogs.status,
        title: issueLogs.title,
      })
      .from(issueLogs)
      .where(
        and(
          eq(issueLogs.companyId, uow.context.companyId),
          eq(issueLogs.jobId, jobId),
          inArray(issueLogs.status, ["open", "acknowledged", "in_progress"]),
        ),
      )
      .orderBy(asc(issueLogs.createdAt), asc(issueLogs.issueId));
    return rows as UnfinishedIssue[];
  },
};
