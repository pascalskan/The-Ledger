import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { ISSUE_STATUSES, SUBMISSION_STATUSES, SUBMISSION_TYPES } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import { issueStatusAt } from "../domain/issue";
import { canCorrect } from "../domain/correction";
import { reviewStarted } from "../domain/submission";
import { lineageKey, type MyContents, type MyIssueRow, type MySubmissionRow, type StoredFile } from "../domain/repositories";
import { actorWith, ANYONE, type ReviewDependencies } from "./context";
import { fieldsOf } from "./fields";
import { blocks, fileRef } from "./issue-view";

// Q4-04 and Q4-06 (§5.4, §6.3): the sender's own submissions and problems. No rate, billable time,
// value, flag, reviewer or decision time is read or answered.

const uuid = z.string().uuid();
// A time the database would refuse is an invalid cursor, not a fault: 30 February and the year 0 too.
const microsecondText = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/)
  .refine((at) => {
    const toMillis = `${at.slice(0, 23)}Z`;
    const time = new Date(toMillis);
    return !at.startsWith("0000") && !Number.isNaN(time.getTime()) && time.toISOString() === toMillis;
  });
const cursor = z.strictObject({ at: microsecondText, id: uuid });
const paging = { limit: z.unknown().optional(), cursor: z.unknown().optional() };
const submissionQuery = z.strictObject({
  type: z.enum(SUBMISSION_TYPES).optional(),
  status: z.enum(SUBMISSION_STATUSES).optional(),
  jobId: uuid.optional(),
  ...paging,
});
const issueQuery = z.strictObject({
  status: z.enum(ISSUE_STATUSES).optional(),
  jobId: uuid.optional(),
  ...paging,
});

const fileRefs = (files: readonly StoredFile[]) => files.map(fileRef);

/** Whether withdrawing would change it: pending and no review started (§4.2). */
function canWithdraw(row: MySubmissionRow): boolean {
  return row.status === "pending_review" && !reviewStarted(row);
}

function contentOf(row: MySubmissionRow, contents: MyContents) {
  const files = contents.files.get(row.submissionId) ?? [];
  if (row.type === "timesheet") return contents.timesheets.get(row.submissionId)!;
  if (row.type === "expense") {
    const { assignmentRemovedAt: _removed, ...expense } = contents.expenses.get(row.submissionId)!;
    return { ...expense, isDirect: row.isDirect, receipt: fileRefs(files)[0] ?? null };
  }
  const report = contents.reports.get(row.submissionId)!;
  return {
    workSummary: report.workSummary,
    stockLines: report.stockLines.map(({ unit: _unit, ...line }) => line),
    equipmentLines: report.equipmentLines,
    observations: report.observations.map((o, i) => ({
      type: o.observationType,
      description: o.description,
      photos: fileRefs(files.filter((f) => f.observationNo === i + 1)),
    })),
    photos: fileRefs(files.filter((f) => f.purpose === "report_photo")),
  };
}

function submissionView(row: MySubmissionRow, contents: MyContents, correctable: boolean) {
  return {
    ...contentOf(row, contents),
    submissionId: row.submissionId,
    type: row.type,
    jobId: row.jobId,
    shiftId: row.shiftId,
    status: row.status,
    submittedAt: row.submittedAt,
    rejectedSubmissionRef: row.rejectedSubmissionRef,
    rejectionReason: row.rejectionReason,
    canWithdraw: canWithdraw(row),
    canCorrect: correctable,
  };
}

export type MySubmissionView = ReturnType<typeof submissionView>;

/**
 * Of an entry a manager made of the actor's work, only the files that came from the actor: a photo the
 * manager took may show where the manager was (§4.16, D-38).
 */
async function ownFilesOnly(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actorId: string,
  rows: readonly MySubmissionRow[],
  contents: MyContents,
): Promise<MyContents> {
  const entered = rows.filter((row) => row.submitterId !== actorId);
  const ids = entered.flatMap((row) => contents.files.get(row.submissionId) ?? []).map((file) => file.fileId);
  if (ids.length === 0) return contents;
  const mine = await deps.files.fromSender(uow, ids, actorId);
  const files = new Map(contents.files);
  for (const { submissionId } of entered) {
    files.set(submissionId, (files.get(submissionId) ?? []).filter((file) => mine.has(file.fileId)));
  }
  return { ...contents, files };
}

/** The views of a page, with whether each can be corrected now, its facts read by set. */
async function submissionViews(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actorId: string,
  rows: readonly MySubmissionRow[],
): Promise<MySubmissionView[]> {
  const contents = await ownFilesOnly(deps, uow, actorId, rows, await deps.mine.contentsOf(uow, rows));
  const { lineages, corrected } = await deps.mine.correctionFacts(uow, rows);
  const jobStatus = new Map<string, string>();
  for (const block of blocks([...new Set(rows.map((row) => row.jobId))])) {
    for (const job of await deps.jobs.getJobContexts(uow, block)) jobStatus.set(job.jobId, job.status);
  }
  return rows.map((row) =>
    submissionView(
      row,
      contents,
      canCorrect(row, {
        ownWork: row.authorId === actorId,
        jobStatus: jobStatus.get(row.jobId)!,
        lineage: row.shiftId === null ? null : (lineages.get(lineageKey(row.shiftId, row.type)) ?? null),
        corrected: corrected.has(row.submissionId),
      }),
    ),
  );
}

function issueView(row: MyIssueRow, files: readonly StoredFile[], now: Date) {
  return {
    issueId: row.issueId,
    jobId: row.jobId,
    issueType: row.issueType,
    severity: row.severity,
    title: row.title,
    description: row.description,
    costRequest: row.costRequest,
    status: issueStatusAt(row, now),
    resolutionNote: row.resolutionNote,
    photos: fileRefs(files),
  };
}

export type MyIssueView = ReturnType<typeof issueView>;

/** One of the actor's own, or 404. */
export async function readMySubmission(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actorId: string,
  submissionId: string,
): Promise<MySubmissionView> {
  const none = { type: null, status: null, jobId: null, submissionId };
  const [row] = await deps.mine.listSubmissions(uow, actorId, none, null, 1);
  if (row === undefined) throw new RefusedError("NOT_FOUND");
  return (await submissionViews(deps, uow, actorId, [row]))[0]!;
}

export async function readMyIssue(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actorId: string,
  issueId: string,
): Promise<MyIssueView> {
  const now = await deps.intake.now(uow);
  const [row] = await deps.mine.listIssues(uow, actorId, { status: null, now, jobId: null, issueId }, null, 1);
  if (row === undefined) throw new RefusedError("NOT_FOUND");
  const files = await deps.mine.filesOfIssues(uow, [issueId]);
  return issueView(row, files.get(issueId) ?? [], now);
}

/** Every `:param` is a UUID, else `400` (Phase 3 §6). */
export const knownId = (field: "submissionId" | "issueId", raw: unknown): string =>
  fieldsOf(z.object({ [field]: uuid }), { [field]: raw })[field]!.toLowerCase();

export async function getMySubmission(deps: ReviewDependencies, context: ExecutionContext, id: unknown) {
  const actor = actorWith(context, ANYONE);
  const submissionId = knownId("submissionId", id);
  return deps.run(context, (uow) => readMySubmission(deps, uow, actor.userId, submissionId));
}

export async function getMyIssue(deps: ReviewDependencies, context: ExecutionContext, id: unknown) {
  const actor = actorWith(context, ANYONE);
  const issueId = knownId("issueId", id);
  return deps.run(context, (uow) => readMyIssue(deps, uow, actor.userId, issueId));
}

export async function listMySubmissions(
  deps: ReviewDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<MySubmissionView>> {
  const actor = actorWith(context, ANYONE);
  const filter = fieldsOf(submissionQuery, query);
  const { limit, cursor: from } = parsePageQuery(query);
  const after = from === undefined ? null : decodeCursor(from, cursor);
  return deps.run(context, async (uow) => {
    const rows = await deps.mine.listSubmissions(
      uow,
      actor.userId,
      { type: filter.type ?? null, status: filter.status ?? null, jobId: filter.jobId ?? null },
      after,
      limit + 1,
    );
    const page = buildPage(rows, limit, (row) => ({ ...row.position }));
    return { data: await submissionViews(deps, uow, actor.userId, page.data), pagination: page.pagination };
  });
}

export async function listMyIssues(
  deps: ReviewDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<MyIssueView>> {
  const actor = actorWith(context, ANYONE);
  const filter = fieldsOf(issueQuery, query);
  const { limit, cursor: from } = parsePageQuery(query);
  const after = from === undefined ? null : decodeCursor(from, cursor);
  return deps.run(context, async (uow) => {
    // One clock for the filter and the view, so that they agree at the border.
    const now = await deps.intake.now(uow);
    const rows = await deps.mine.listIssues(
      uow,
      actor.userId,
      { status: filter.status ?? null, now, jobId: filter.jobId ?? null },
      after,
      limit + 1,
    );
    const page = buildPage(rows, limit, (row) => ({ ...row.position }));
    const files = await deps.mine.filesOfIssues(uow, page.data.map((row) => row.issueId));
    return {
      data: page.data.map((row) => issueView(row, files.get(row.issueId) ?? [], now)),
      pagination: page.pagination,
    };
  });
}
