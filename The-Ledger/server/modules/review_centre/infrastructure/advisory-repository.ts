import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { AnalyticsRepository, DecisionScope, PageFacts } from "../domain/advisory-reads";
import type { SubmissionType } from "../domain/codes";
import type { StoredFile } from "../domain/repositories";
import { expensesByIds } from "./expense-repository";
import { listFilesWhere } from "./file-repository";
import { intakeRepository } from "./intake-repository";
import { reviewFactsRepository } from "./review-facts-repository";
import { jobsCondition } from "./review-repository";
import { files, submissions, timesheetSubmissions } from "./schema";

// What the advice and the counts read (Q4-09, Q4-10). Reads only, and no price.

const readClock = (uow: UnitOfWork) => intakeRepository.now(uow);

export const pageFactsRepository: PageFacts<UnitOfWork> = {
  findTimesheets: reviewFactsRepository.findTimesheets,
  findFirstHours: reviewFactsRepository.findFirstHours,
  listIntersecting: reviewFactsRepository.listIntersecting,
  listRelatedExpenses: reviewFactsRepository.listRelatedExpenses,
  findExpenses: expensesByIds,
  async listFiles(uow, submissionIds) {
    const grouped = new Map<string, StoredFile[]>();
    if (submissionIds.length === 0) return grouped;
    for (const file of await listFilesWhere(uow, inArray(files.submissionId, [...submissionIds]))) {
      grouped.set(file.submissionId!, [...(grouped.get(file.submissionId!) ?? []), file]);
    }
    return grouped;
  },
  readClock,
};

/** The decisions of the window, on the index of `decided_at`. */
const decisions = (uow: UnitOfWork, { since, decidedBy }: DecisionScope) =>
  and(
    eq(submissions.companyId, uow.context.companyId),
    gte(submissions.decidedAt, since),
    decidedBy === null ? undefined : eq(submissions.decidedBy, decidedBy),
  );

const count = sql<number>`count(*)::int`;

export const analyticsRepository: AnalyticsRepository<UnitOfWork> = {
  async countPending(uow, jobs) {
    const rows = await uow.tx
      .select({ type: submissions.submissionType, count })
      .from(submissions)
      .where(
        and(
          eq(submissions.companyId, uow.context.companyId),
          eq(submissions.status, "pending_review"),
          jobsCondition({ jobs }),
        ),
      )
      .groupBy(submissions.submissionType);
    return new Map(rows.map((row) => [row.type as SubmissionType, row.count]));
  },

  async listDecidedJobIds(uow, scope) {
    const rows = await uow.tx.selectDistinct({ jobId: submissions.jobId }).from(submissions).where(decisions(uow, scope));
    return rows.map((row) => row.jobId);
  },

  // Two statements: the counts by type and outcome, and the median over the same rows but for hours
  // accepted late and for a direct cost approved as it was added, the one approval of a direct cost
  // that was never opened. Those are decided as they are stored, so they never waited here; a late cost does.
  async summariseDecisions(uow, scope, jobIds) {
    const where = and(decisions(uow, scope), jobIds === null ? undefined : inArray(submissions.jobId, [...jobIds]));
    const counts = await uow.tx
      .select({ type: submissions.submissionType, outcome: submissions.status, count })
      .from(submissions)
      .where(where)
      .groupBy(submissions.submissionType, submissions.status);
    const [median] = await uow.tx
      .select({
        hours: sql<number | null>`(percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM ${submissions.decidedAt} - ${submissions.submittedAt})) / 3600)::float8`,
      })
      .from(submissions)
      .where(
        and(
          where,
          sql`NOT EXISTS (SELECT 1 FROM ${timesheetSubmissions} AS t
                WHERE t.company_id = ${uow.context.companyId} AND t.submission_id = ${submissions.submissionId}
                  AND t.held_shift_id IS NOT NULL)`,
          sql`NOT (${submissions.isDirect} AND ${submissions.status} = 'approved' AND ${submissions.openedAt} IS NULL)`,
        ),
      );
    return {
      counts: counts.map((row) => ({
        type: row.type as SubmissionType,
        outcome: row.outcome as "approved" | "rejected",
        count: row.count,
      })),
      medianHours: median!.hours,
    };
  },

  readClock,
};
