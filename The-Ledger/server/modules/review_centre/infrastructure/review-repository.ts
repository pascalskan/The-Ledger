import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { SubmissionStatus, SubmissionType } from "../domain/codes";
import type { ReviewRepository, SubmissionHeader, SubmissionPage } from "../domain/repositories";
import { lockSubmissionRow } from "./header";
import { files, rejections, submissions, timesheetSubmissions } from "./schema";

// The headers as a reviewer reads them, and the writes of a decision (§4.2). No price is read here.

const columns = {
  submissionId: submissions.submissionId,
  type: submissions.submissionType,
  jobId: submissions.jobId,
  submitterId: submissions.submitterId,
  shiftId: submissions.shiftId,
  status: submissions.status,
  requiresCeo: submissions.requiresCeo,
  rejectedSubmissionRef: submissions.rejectedSubmissionRef,
  capturedAt: submissions.capturedAt,
  offlineQueued: submissions.offlineQueued,
  submittedAt: submissions.submittedAt,
  position: sql<string>`to_char(${submissions.submittedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  openedAt: submissions.openedAt,
  openedBy: submissions.openedBy,
  decidedAt: submissions.decidedAt,
  decidedBy: submissions.decidedBy,
  withdrawnAt: submissions.withdrawnAt,
  arrivedLate: submissions.arrivedLate,
  workOf: submissions.workOf,
  isDirect: submissions.isDirect,
  heldShiftId: timesheetSubmissions.heldShiftId,
};

function selectHeaders(uow: UnitOfWork) {
  return uow.tx
    .select(columns)
    .from(submissions)
    .leftJoin(
      timesheetSubmissions,
      and(
        eq(timesheetSubmissions.companyId, submissions.companyId),
        eq(timesheetSubmissions.submissionId, submissions.submissionId),
      ),
    );
}

const ofCompany = (uow: UnitOfWork) => eq(submissions.companyId, uow.context.companyId);
const byId = (uow: UnitOfWork, submissionId: string) =>
  and(ofCompany(uow), eq(submissions.submissionId, submissionId));

type Row = Awaited<ReturnType<typeof selectHeaders>>[number];
const header = (row: Row): SubmissionHeader => ({
  ...row,
  type: row.type as SubmissionType,
  status: row.status as SubmissionStatus,
});

export function jobsCondition({ jobs }: Pick<SubmissionPage, "jobs">): SQL | undefined {
  if (jobs.kind === "company") return undefined;
  return or(
    inArray(submissions.jobId, [...jobs.all]),
    and(eq(submissions.arrivedLate, true), inArray(submissions.jobId, [...jobs.lateOnly])),
  );
}

/** Raw rows of the two walks of a chain, from the row itself towards what it corrects and its corrections. */
const walk = (companyId: string, submissionId: string): SQL => sql`
  WITH RECURSIVE older AS (
    SELECT s.submission_id, s.rejected_submission_ref FROM ${submissions} AS s
     WHERE s.company_id = ${companyId} AND s.submission_id = ${submissionId}
    UNION
    SELECT p.submission_id, p.rejected_submission_ref FROM ${submissions} AS p
      JOIN older ON p.submission_id = older.rejected_submission_ref
     WHERE p.company_id = ${companyId}
  ), newer AS (
    SELECT s.submission_id FROM ${submissions} AS s
     WHERE s.company_id = ${companyId} AND s.submission_id = ${submissionId}
    UNION
    SELECT c.submission_id FROM ${submissions} AS c
      JOIN newer ON c.rejected_submission_ref = newer.submission_id
     WHERE c.company_id = ${companyId}
  )
  SELECT submission_id FROM older UNION SELECT submission_id FROM newer`;

export const reviewRepository: ReviewRepository<UnitOfWork> = {
  async findFile(uow, fileId) {
    const [row] = await uow.tx
      .select({
        submissionId: files.submissionId,
        issueId: files.issueId,
        contentType: files.contentType,
        storageKey: files.storageKey,
      })
      .from(files)
      .where(and(eq(files.companyId, uow.context.companyId), eq(files.fileId, fileId)));
    return row ?? null;
  },

  async findHeader(uow, submissionId) {
    const [row] = await selectHeaders(uow).where(byId(uow, submissionId));
    return row === undefined ? null : header(row);
  },

  // Two statements: the lock names the header alone, and the read after it sees what was committed
  // while this waited.
  async lockHeader(uow, submissionId) {
    await lockSubmissionRow(uow, submissionId);
    const [row] = await selectHeaders(uow).where(byId(uow, submissionId));
    return row === undefined ? null : header(row);
  },

  async listPage(uow, page) {
    const newest = page.order === "newest";
    const after =
      page.after === null
        ? undefined
        : newest
          ? sql`(${submissions.submittedAt}, ${submissions.submissionId}) < (${page.after.position}::timestamptz, ${page.after.id}::uuid)`
          : sql`(${submissions.submittedAt}, ${submissions.submissionId}) > (${page.after.position}::timestamptz, ${page.after.id}::uuid)`;
    const order = newest ? desc : asc;
    const rows = await selectHeaders(uow)
      .where(
        and(
          ofCompany(uow),
          page.statuses === null ? undefined : inArray(submissions.status, [...page.statuses]),
          page.type === null ? undefined : eq(submissions.submissionType, page.type),
          page.jobId === null ? undefined : eq(submissions.jobId, page.jobId),
          page.submitterId === null ? undefined : eq(submissions.submitterId, page.submitterId),
          jobsCondition(page),
          after,
        ),
      )
      .orderBy(order(submissions.submittedAt), order(submissions.submissionId))
      .limit(page.limit);
    return rows.map(header);
  },

  async listHeaders(uow, submissionIds) {
    if (submissionIds.length === 0) return [];
    const rows = await selectHeaders(uow)
      // One array parameter, whatever the number of ids.
      .where(and(ofCompany(uow), sql`${submissions.submissionId} = ANY(${sql.param([...submissionIds])}::uuid[])`))
      .orderBy(asc(submissions.submittedAt), asc(submissions.submissionId));
    return rows.map(header);
  },

  async listLateJobIds(uow) {
    const rows = await uow.tx
      .selectDistinct({ jobId: submissions.jobId })
      .from(submissions)
      .where(and(ofCompany(uow), eq(submissions.status, "pending_review"), eq(submissions.arrivedLate, true)));
    return rows.map((row) => row.jobId);
  },

  async listChain(uow, submissionId) {
    const { companyId } = uow.context;
    const rows = await uow.tx
      .select({
        submissionId: submissions.submissionId,
        jobId: submissions.jobId,
        status: submissions.status,
        submittedAt: submissions.submittedAt,
      })
      .from(submissions)
      .where(and(ofCompany(uow), sql`${submissions.submissionId} IN (${walk(companyId, submissionId)})`))
      .orderBy(asc(submissions.submittedAt), asc(submissions.submissionId));
    return rows.map((row) => ({ ...row, status: row.status as SubmissionStatus }));
  },

  async findRejectionReason(uow, submissionId) {
    const [row] = await uow.tx
      .select({ reason: rejections.reason })
      .from(rejections)
      .where(and(eq(rejections.companyId, uow.context.companyId), eq(rejections.submissionId, submissionId)));
    return row?.reason ?? null;
  },

  async markOpened(uow, submissionId, openedBy) {
    await uow.tx
      .update(submissions)
      .set({ openedAt: sql`clock_timestamp()`, openedBy })
      .where(byId(uow, submissionId));
  },

  async markRejected(uow, submissionId, decidedBy, reason) {
    await uow.tx.execute(
      sql`INSERT INTO ${rejections} (company_id, submission_id, reason)
          VALUES (${uow.context.companyId}, ${submissionId}, ${reason})`,
    );
    await uow.tx
      .update(submissions)
      .set({ status: "rejected", decidedAt: sql`clock_timestamp()`, decidedBy })
      .where(byId(uow, submissionId));
  },

  async markWithdrawn(uow, submissionId) {
    await uow.tx
      .update(submissions)
      .set({ status: "withdrawn", withdrawnAt: sql`clock_timestamp()` })
      .where(byId(uow, submissionId));
  },

  async markApproved(uow, submissionId, decidedBy, at) {
    const [row] = await uow.tx
      .update(submissions)
      .set({ status: "approved", decidedAt: at ?? sql`clock_timestamp()`, decidedBy })
      .where(byId(uow, submissionId))
      .returning({ decidedAt: submissions.decidedAt });
    if (!row?.decidedAt) throw new Error("No submission was approved");
    return row.decidedAt;
  },

  async findApprovedHere(uow, submissionId, actorId) {
    const [row] = await uow.tx
      .select({
        submissionId: submissions.submissionId,
        type: submissions.submissionType,
        jobId: submissions.jobId,
        workerId: submissions.authorId,
        approvedBy: submissions.decidedBy,
        approvedAt: submissions.decidedAt,
        arrivedLate: submissions.arrivedLate,
        isDirect: submissions.isDirect,
      })
      .from(submissions)
      .where(
        and(
          byId(uow, submissionId),
          eq(submissions.status, "approved"),
          eq(submissions.decidedBy, actorId),
          sql`${submissions.decidedXact} = pg_current_xact_id()`,
        ),
      );
    if (row === undefined) return null;
    return {
      ...row,
      type: row.type as SubmissionType,
      // A direct cost's author column holds who added it, who is no worker of it.
      workerId: row.isDirect ? null : row.workerId,
      approvedBy: row.approvedBy!,
      approvedAt: row.approvedAt!,
    };
  },

  async listSubmittersInReview(uow, userIds) {
    if (userIds.length === 0) return [];
    const ids = [...userIds];
    const rows = await uow.tx
      .selectDistinct({ submitterId: submissions.submitterId, workOf: submissions.workOf })
      .from(submissions)
      .where(
        and(
          ofCompany(uow),
          eq(submissions.status, "pending_review"),
          or(inArray(submissions.submitterId, ids), inArray(submissions.workOf, ids)),
        ),
      );
    const waiting = new Set(rows.flatMap((row) => [row.submitterId, row.workOf]));
    return ids.filter((id) => waiting.has(id));
  },
};
