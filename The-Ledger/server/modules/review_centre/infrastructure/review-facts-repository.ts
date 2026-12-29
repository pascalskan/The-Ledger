import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import type { SubmissionStatus } from "../domain/codes";
import type { ReviewFactsRepository, TimesheetFacts } from "../domain/repositories";
import { expenseSubmissions, submissions, timesheetSubmissions } from "./schema";
import { headerOfFacts, intersects } from "./worker-time-repository";

// The facts the flags and a timesheet's detail are made of (§4.5). No price is read here.

const facts = {
  submissionId: timesheetSubmissions.submissionId,
  workerId: timesheetSubmissions.workerId,
  startedAt: timesheetSubmissions.startedAt,
  endedAt: timesheetSubmissions.endedAt,
  breakMinutes: timesheetSubmissions.breakMinutes,
  workedSeconds: timesheetSubmissions.workedSeconds,
  notes: timesheetSubmissions.notes,
  pmClosed: timesheetSubmissions.pmClosed,
  pmClosedBy: timesheetSubmissions.pmClosedBy,
  pmCloseReason: timesheetSubmissions.pmCloseReason,
  recordedBy: timesheetSubmissions.recordedBy,
  startReceivedAt: timesheetSubmissions.startReceivedAt,
  endReceivedAt: timesheetSubmissions.endReceivedAt,
  heldShiftId: timesheetSubmissions.heldShiftId,
  startsBeforeAssignment: timesheetSubmissions.startsBeforeAssignment,
  endsAfterRemoval: timesheetSubmissions.endsAfterRemoval,
  endsAfterCompletion: timesheetSubmissions.endsAfterCompletion,
};

const theTimesheet = (uow: UnitOfWork, submissionId: string) =>
  and(
    eq(timesheetSubmissions.companyId, uow.context.companyId),
    eq(timesheetSubmissions.submissionId, submissionId),
  );

async function findTimesheet(uow: UnitOfWork, submissionId: string): Promise<TimesheetFacts | null> {
  const [row] = await uow.tx.select(facts).from(timesheetSubmissions).where(theTimesheet(uow, submissionId));
  return row ?? null;
}

export const reviewFactsRepository: ReviewFactsRepository<UnitOfWork> = {
  findTimesheet,

  async listTimesheetsOfJob(uow, jobId) {
    return uow.tx
      .select({
        submissionId: submissions.submissionId,
        submitterId: submissions.submitterId,
        workOf: submissions.workOf,
        heldShiftId: timesheetSubmissions.heldShiftId,
      })
      .from(submissions)
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .where(and(eq(submissions.companyId, uow.context.companyId), eq(submissions.jobId, jobId)))
      .orderBy(asc(submissions.submittedAt), asc(submissions.submissionId));
  },

  async findFirstHours(uow, shiftId) {
    const [row] = await uow.tx
      .select({
        submissionId: timesheetSubmissions.submissionId,
        workedSeconds: timesheetSubmissions.workedSeconds,
        breakMinutes: timesheetSubmissions.breakMinutes,
      })
      .from(submissions)
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .where(
        and(
          eq(submissions.companyId, uow.context.companyId),
          eq(submissions.shiftId, shiftId),
          eq(submissions.submissionType, "timesheet"),
        ),
      )
      .orderBy(asc(submissions.submittedAt), asc(submissions.submissionId))
      .limit(1);
    return row ?? null;
  },

  async listIntersecting(uow, submissionId) {
    const { companyId } = uow.context;
    const [own] = await uow.tx
      .select({
        shiftId: submissions.shiftId,
        workerId: timesheetSubmissions.workerId,
        startedAt: timesheetSubmissions.startedAt,
        endedAt: timesheetSubmissions.endedAt,
      })
      .from(submissions)
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .where(and(eq(submissions.companyId, companyId), eq(submissions.submissionId, submissionId)));
    if (own === undefined || own.shiftId === null) return [];

    // The shifts with any timesheet in the time, then the latest of each, then whether that one is.
    const header = alias(submissions, "h");
    const hours = alias(timesheetSubmissions, "t");
    const near = uow.tx
      .select({ shiftId: header.shiftId })
      .from(hours)
      .innerJoin(header, and(eq(header.companyId, hours.companyId), eq(header.submissionId, hours.submissionId)))
      .where(
        and(
          eq(hours.companyId, companyId),
          eq(hours.workerId, own.workerId),
          intersects(hours.startedAt, hours.endedAt, own.startedAt, own.endedAt),
          ne(header.shiftId, own.shiftId),
        ),
      );
    const latest = await uow.tx
      .selectDistinctOn([submissions.shiftId], {
        submissionId: submissions.submissionId,
        jobId: submissions.jobId,
        status: submissions.status,
        startedAt: timesheetSubmissions.startedAt,
        endedAt: timesheetSubmissions.endedAt,
        intersects: intersects(timesheetSubmissions.startedAt, timesheetSubmissions.endedAt, own.startedAt, own.endedAt),
      })
      .from(submissions)
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .where(
        and(
          eq(submissions.companyId, companyId),
          eq(submissions.submissionType, "timesheet"),
          inArray(submissions.shiftId, near),
        ),
      )
      .orderBy(submissions.shiftId, desc(submissions.submittedAt), desc(submissions.submissionId));
    return latest
      .filter((row) => row.intersects)
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (a.submissionId < b.submissionId ? -1 : 1))
      .map(({ intersects: _, ...row }) => ({ ...row, status: row.status as SubmissionStatus }));
  },

  async listRelatedExpenses(uow, submissionId) {
    const { companyId } = uow.context;
    const own = alias(submissions, "own");
    const ownCost = alias(expenseSubmissions, "own_cost");
    const sameAuthor = sql`${submissions.authorId} = ${own.authorId}`;
    const sameDate = sql`${expenseSubmissions.dateIncurred} = ${ownCost.dateIncurred}`;
    const sameDay = sql<boolean>`(${sameAuthor} AND ${sameDate})`;
    const sameCost = sql<boolean>`(${submissions.authorId} <> ${own.authorId} AND ${sameDate}
      AND ${expenseSubmissions.amount} = ${ownCost.amount} AND ${expenseSubmissions.currency} = ${ownCost.currency}
      AND ${submissions.status} IN ('pending_review', 'approved'))`;
    const uncorrectedCeo = sql<boolean>`(${sameAuthor} AND ${submissions.requiresCeo}
      AND ${submissions.status} IN ('rejected', 'withdrawn')
      AND NOT EXISTS (SELECT 1 FROM ${submissions} AS c
                       WHERE c.company_id = ${companyId}
                         AND c.rejected_submission_ref = ${submissions.submissionId} AND c.status <> 'withdrawn'
                         AND c.job_id = ${submissions.jobId})
      AND NOT (${submissions.status} = 'withdrawn' AND EXISTS (SELECT 1 FROM ${submissions} AS r
                WHERE r.company_id = ${companyId}
                  AND r.rejected_submission_ref = ${submissions.rejectedSubmissionRef}
                  AND r.status <> 'withdrawn' AND r.requires_ceo AND r.job_id = ${submissions.jobId})))`;
    const rows = await uow.tx
      .select({
        submissionId: submissions.submissionId,
        status: submissions.status,
        requiresCeo: submissions.requiresCeo,
        sameDay,
        sameCost,
        uncorrectedCeo,
      })
      .from(own)
      .innerJoin(ownCost, and(eq(ownCost.companyId, own.companyId), eq(ownCost.submissionId, own.submissionId)))
      .innerJoin(
        submissions,
        and(
          eq(submissions.companyId, own.companyId),
          eq(submissions.jobId, own.jobId),
          // Also what lets the partial index of §3.12 serve this.
          eq(submissions.submissionType, "expense"),
          ne(submissions.submissionId, own.submissionId),
        ),
      )
      .innerJoin(
        expenseSubmissions,
        and(
          eq(expenseSubmissions.companyId, submissions.companyId),
          eq(expenseSubmissions.submissionId, submissions.submissionId),
        ),
      )
      .where(
        and(
          eq(own.companyId, companyId),
          eq(own.submissionId, submissionId),
          sql`(${sameDay} OR ${sameCost} OR ${uncorrectedCeo})`,
        ),
      )
      .orderBy(asc(submissions.submittedAt), asc(submissions.submissionId));
    return rows.map((row) => ({ ...row, status: row.status as SubmissionStatus }));
  },
};
