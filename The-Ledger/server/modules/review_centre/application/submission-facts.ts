import type { UnitOfWork } from "../../../platform";
import { submissionFlags, usageFlags, type FirstHours, type Flag, type FlagFacts, type OverlapRow, type RelatedExpenseFlag, type RelatedExpenseRow } from "../domain/review-flags";
import type {
  IntersectingShift,
  RelatedExpense,
  StoredFile,
  SubmissionHeader,
  TimesheetFacts,
} from "../domain/repositories";
import { authorOf } from "../domain/re-entry";
import type { Jobs, ReviewDependencies } from "./context";
import { reviewToken } from "./review-token";

// What a submission's flags and review token are made of (§4.5, §4.7), gathered the same way for the
// detail and for the approval. No price is read here.

/** `getJobContexts` takes at most this many jobs. */
const JOBS_AT_ONCE = 200;

/** The jobs named, by id. */
export async function jobsOf(jobs: Pick<Jobs, "getJobContexts">, uow: UnitOfWork, jobIds: readonly string[]) {
  const ids = [...new Set(jobIds)];
  const contexts = [];
  for (let from = 0; from < ids.length; from += JOBS_AT_ONCE) {
    contexts.push(...(await jobs.getJobContexts(uow, ids.slice(from, from + JOBS_AT_ONCE))));
  }
  return new Map<string, (typeof contexts)[number]>(contexts.map((job) => [job.jobId, job]));
}

/** Which of the jobs this person manages now. */
export async function managedAmong(
  jobs: Pick<Jobs, "getJobContexts">,
  uow: UnitOfWork,
  userId: string,
  jobIds: readonly string[],
): Promise<string[]> {
  const named = [...(await jobsOf(jobs, uow, jobIds)).values()];
  return named.filter((job) => job.assignedPmId === userId).map((job) => job.jobId);
}

export interface Gathered {
  readonly flagFacts: Partial<FlagFacts>;
  /** The usage flags of a report, which are not made from the header. */
  readonly usage: readonly Flag[];
  readonly files: readonly StoredFile[];
}

// What the flags are made of, from what was read. The detail and the approval read it for one row,
// the advice for a page (`advisory/`).

export function timesheetFlagFacts(
  facts: TimesheetFacts,
  first: FirstHours,
  others: readonly IntersectingShift[],
  managerOf: (jobId: string) => string,
) {
  const overlaps: OverlapRow[] = others.map((other) => ({
    jobId: other.jobId,
    startedAt: other.startedAt,
    endedAt: other.endedAt,
    status: other.status,
    managerId: managerOf(other.jobId),
    submissionId: other.submissionId,
  }));
  return { timesheet: { ...facts, first, overlaps } };
}

export function reportFlagFacts(files: readonly Pick<StoredFile, "uploadedAt">[]) {
  return { filesMissing: files.some((file) => file.uploadedAt === null) };
}

export function expenseFlagFacts(
  expense: { readonly amount: string; readonly assignmentRemovedAt: Date | null },
  files: readonly Pick<StoredFile, "purpose" | "uploadedAt">[],
  related: readonly RelatedExpense[],
) {
  const rows = (test: (other: RelatedExpense) => boolean): RelatedExpenseRow[] =>
    related.filter(test).map(({ submissionId, status, requiresCeo }) => ({ submissionId, status, requiresCeo }));
  const byFlag: Record<RelatedExpenseFlag, RelatedExpenseRow[]> = {
    same_day_expenses: rows((other) => other.sameDay),
    same_cost_other_sender: rows((other) => other.sameCost),
    uncorrected_ceo_expense: rows((other) => other.uncorrectedCeo),
  };
  return {
    expense: {
      amount: expense.amount,
      receiptArrived: files.some((file) => file.purpose === "receipt" && file.uploadedAt !== null),
      assignmentRemovedAt: expense.assignmentRemovedAt,
      related: byFlag,
    },
  };
}

export async function gatherTimesheet(
  deps: Pick<ReviewDependencies, "reviewFacts"> & { readonly jobs: Pick<Jobs, "getJobContexts"> },
  uow: UnitOfWork,
  header: SubmissionHeader,
) {
  const id = header.submissionId;
  const facts = (await deps.reviewFacts.findTimesheets(uow, [id])).get(id)!;
  const first = (await deps.reviewFacts.findFirstHours(uow, [header.shiftId!])).get(header.shiftId!)!;
  const others = (await deps.reviewFacts.listIntersecting(uow, [id])).get(id) ?? [];
  const jobs = await jobsOf(deps.jobs, uow, others.map((other) => other.jobId));
  return {
    facts,
    flagFacts: timesheetFlagFacts(facts, first, others, (jobId) => jobs.get(jobId)!.assignedPmId),
    usage: [] as Flag[],
    files: [] as readonly StoredFile[],
  };
}

export async function gatherReport(
  deps: Pick<ReviewDependencies, "reports" | "files" | "jobs" | "usageCatalogue">,
  uow: UnitOfWork,
  header: SubmissionHeader,
) {
  const report = (await deps.reports.findReport(uow, header.submissionId))!;
  const files = await deps.files.listForSubmission(uow, header.submissionId);
  const shift = (await deps.jobs.getShiftRecord(uow, header.shiftId!))!;
  const workerId = authorOf(header);
  const stockItemIds = report.stockLines.map((line) => line.stockItemId);
  const described = await deps.usageCatalogue.describeUsage(uow, {
    jobId: header.jobId,
    workerId,
    from: shift.startedAt,
    to: shift.endedAt ?? shift.startedAt,
    stockItemIds,
    assetIds: report.equipmentLines.map((line) => line.assetId),
  });
  return {
    report,
    shift,
    workerId,
    stockItemIds,
    described,
    files,
    flagFacts: reportFlagFacts(files),
    usage: usageFlags(
      report.stockLines.map((line, i) => ({ lineNo: i + 1, id: line.stockItemId })),
      report.equipmentLines.map((line, i) => ({ lineNo: i + 1, id: line.assetId })),
      described.stock,
      described.assets,
    ),
  };
}

export async function gatherExpense(
  deps: Pick<ReviewDependencies, "expenses" | "files" | "reviewFacts">,
  uow: UnitOfWork,
  header: SubmissionHeader,
) {
  const expense = (await deps.expenses.findExpense(uow, header.submissionId))!;
  const files = await deps.files.listForSubmission(uow, header.submissionId);
  const id = header.submissionId;
  const related = (await deps.reviewFacts.listRelatedExpenses(uow, [id])).get(id) ?? [];
  return {
    expense,
    receipt: files.find((file) => file.purpose === "receipt") ?? null,
    files,
    flagFacts: expenseFlagFacts(expense, files, related),
    usage: [] as Flag[],
  };
}

export const arrivedFileIds = (files: readonly StoredFile[]) =>
  files.filter((file) => file.uploadedAt !== null).map((file) => file.fileId);

/** Every flag of the submission as this viewer is asked about it, and the token of that. */
export function flagsAndToken(header: SubmissionHeader, viewerId: string, gathered: Gathered) {
  const flags: Flag[] = [
    ...submissionFlags({
      type: header.type,
      submissionId: header.submissionId,
      viewerId,
      offlineQueued: header.offlineQueued,
      arrivedLate: header.arrivedLate,
      workOf: header.workOf,
      isCorrection: header.rejectedSubmissionRef !== null,
      ...gathered.flagFacts,
    }),
    ...gathered.usage,
  ];
  const token = reviewToken({
    submissionId: header.submissionId,
    viewerId,
    arrivedFileIds: arrivedFileIds(gathered.files),
    flags,
  });
  return { flags, token };
}
