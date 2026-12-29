import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import type { SubmissionStatus } from "../domain/codes";
import type { ReviewFactsRepository, TimesheetFacts } from "../domain/repositories";
import { counts } from "./header";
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

async function findTimesheets(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, TimesheetFacts>> {
  if (ids.length === 0) return new Map();
  const rows = await uow.tx
    .select(facts)
    .from(timesheetSubmissions)
    .where(
      and(
        eq(timesheetSubmissions.companyId, uow.context.companyId),
        inArray(timesheetSubmissions.submissionId, [...ids]),
      ),
    );
  return new Map(rows.map((row) => [row.submissionId, row]));
}

/** Rows by the key each names, which is left out of the row. The order is the statement's. */
function byKey<Row extends Record<Key, string>, Key extends keyof Row & string>(rows: readonly Row[], key: Key) {
  const grouped = new Map<string, Omit<Row, Key>[]>();
  for (const row of rows) {
    const { [key]: of, ...rest } = row;
    const list = grouped.get(of) ?? [];
    list.push(rest);
    grouped.set(of, list);
  }
  return grouped;
}

export const reviewFactsRepository: ReviewFactsRepository<UnitOfWork> = {
  findTimesheets,

  async findTimesheet(uow, submissionId) {
    return (await findTimesheets(uow, [submissionId])).get(submissionId) ?? null;
  },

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

  async findFirstHours(uow, shiftIds) {
    if (shiftIds.length === 0) return new Map();
    const rows = await uow.tx
      .selectDistinctOn([submissions.shiftId], {
        shiftId: submissions.shiftId,
        submissionId: timesheetSubmissions.submissionId,
        workedSeconds: timesheetSubmissions.workedSeconds,
        breakMinutes: timesheetSubmissions.breakMinutes,
      })
      .from(submissions)
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .where(
        and(
          eq(submissions.companyId, uow.context.companyId),
          inArray(submissions.shiftId, [...shiftIds]),
          eq(submissions.submissionType, "timesheet"),
        ),
      )
      .orderBy(submissions.shiftId, asc(submissions.submittedAt), asc(submissions.submissionId));
    return new Map(rows.map(({ shiftId, ...row }) => [shiftId!, row]));
  },

  async listIntersecting(uow, submissionIds) {
    if (submissionIds.length === 0) return new Map();
    const { companyId } = uow.context;
    // The shifts with any timesheet in the time of each row asked for, then the latest of each, then
    // whether that one is: one statement for however many rows.
    const own = alias(submissions, "own");
    const ownHours = alias(timesheetSubmissions, "own_hours");
    const header = alias(submissions, "h");
    const hours = alias(timesheetSubmissions, "t");
    const near = uow.tx
      .selectDistinct({
        ownId: sql<string>`${ownHours.submissionId}`.as("own_id"),
        ownStartedAt: sql<Date>`${ownHours.startedAt}`.as("own_started_at"),
        ownEndedAt: sql<Date>`${ownHours.endedAt}`.as("own_ended_at"),
        shiftId: sql<string>`${header.shiftId}`.as("near_shift_id"),
      })
      .from(ownHours)
      .innerJoin(own, and(eq(own.companyId, ownHours.companyId), eq(own.submissionId, ownHours.submissionId)))
      .innerJoin(
        hours,
        and(
          eq(hours.companyId, ownHours.companyId),
          eq(hours.workerId, ownHours.workerId),
          intersects(hours.startedAt, hours.endedAt, ownHours.startedAt, ownHours.endedAt),
        ),
      )
      .innerJoin(header, and(eq(header.companyId, hours.companyId), eq(header.submissionId, hours.submissionId)))
      .where(
        and(
          eq(ownHours.companyId, companyId),
          inArray(ownHours.submissionId, [...submissionIds]),
          ne(header.shiftId, own.shiftId),
        ),
      )
      .as("near");
    const latest = await uow.tx
      .selectDistinctOn([near.ownId, submissions.shiftId], {
        ownId: near.ownId,
        submissionId: submissions.submissionId,
        jobId: submissions.jobId,
        status: submissions.status,
        startedAt: timesheetSubmissions.startedAt,
        endedAt: timesheetSubmissions.endedAt,
        intersects: intersects(
          timesheetSubmissions.startedAt,
          timesheetSubmissions.endedAt,
          near.ownStartedAt,
          near.ownEndedAt,
        ),
      })
      .from(near)
      .innerJoin(
        submissions,
        and(
          eq(submissions.companyId, companyId),
          eq(submissions.shiftId, near.shiftId),
          eq(submissions.submissionType, "timesheet"),
        ),
      )
      .innerJoin(timesheetSubmissions, headerOfFacts)
      .orderBy(near.ownId, submissions.shiftId, desc(submissions.submittedAt), desc(submissions.submissionId));
    const rows = latest
      .filter((row) => row.intersects)
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (a.submissionId < b.submissionId ? -1 : 1))
      .map(({ intersects: _, ...row }) => ({ ...row, status: row.status as SubmissionStatus }));
    return byKey(rows, "ownId");
  },

  async listRelatedExpenses(uow, submissionIds, { sameAuthorOnly = false } = {}) {
    if (submissionIds.length === 0) return new Map();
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
                         AND c.rejected_submission_ref = ${submissions.submissionId} AND ${counts(sql`c.status`)}
                         AND c.job_id = ${submissions.jobId})
      AND NOT (${submissions.status} = 'withdrawn' AND EXISTS (SELECT 1 FROM ${submissions} AS r
                WHERE r.company_id = ${companyId}
                  AND r.rejected_submission_ref = ${submissions.rejectedSubmissionRef}
                  AND ${counts(sql`r.status`)} AND r.requires_ceo AND r.job_id = ${submissions.jobId})))`;
    const rows = await uow.tx
      .select({
        ownId: own.submissionId,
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
          // A page's advice names no other sender's cost, and reads none.
          sameAuthorOnly ? eq(submissions.authorId, own.authorId) : undefined,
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
          inArray(own.submissionId, [...submissionIds]),
          sql`(${sameDay} OR ${sameCost} OR ${uncorrectedCeo})`,
        ),
      )
      .orderBy(own.submissionId, asc(submissions.submittedAt), asc(submissions.submissionId));
    return byKey(
      rows.map((row) => ({ ...row, status: row.status as SubmissionStatus })),
      "ownId",
    );
  },
};
