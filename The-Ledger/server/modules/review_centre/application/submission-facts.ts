import type { UnitOfWork } from "../../../platform";
import { submissionFlags, usageFlags, type Flag, type FlagFacts, type OverlapRow, type RelatedExpenseFlag, type RelatedExpenseRow } from "../domain/review-flags";
import type { StoredFile, SubmissionHeader } from "../domain/repositories";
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

export interface Gathered {
  readonly flagFacts: Partial<FlagFacts>;
  /** The usage flags of a report, which are not made from the header. */
  readonly usage: readonly Flag[];
  readonly files: readonly StoredFile[];
}

export async function gatherTimesheet(
  deps: Pick<ReviewDependencies, "reviewFacts"> & { readonly jobs: Pick<Jobs, "getJobContexts"> },
  uow: UnitOfWork,
  header: SubmissionHeader,
) {
  const facts = (await deps.reviewFacts.findTimesheet(uow, header.submissionId))!;
  const first = (await deps.reviewFacts.findFirstHours(uow, header.shiftId!))!;
  const others = await deps.reviewFacts.listIntersecting(uow, header.submissionId);
  const jobs = await jobsOf(deps.jobs, uow, others.map((other) => other.jobId));
  const overlaps: OverlapRow[] = others.map((other) => ({
    jobId: other.jobId,
    startedAt: other.startedAt,
    endedAt: other.endedAt,
    status: other.status,
    managerId: jobs.get(other.jobId)!.assignedPmId,
    submissionId: other.submissionId,
  }));
  return {
    facts,
    flagFacts: { timesheet: { ...facts, first, overlaps } },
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
    flagFacts: { filesMissing: files.some((file) => file.uploadedAt === null) },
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
  const related = await deps.reviewFacts.listRelatedExpenses(uow, header.submissionId);
  const rows = (test: (other: (typeof related)[number]) => boolean): RelatedExpenseRow[] =>
    related.filter(test).map(({ submissionId, status, requiresCeo }) => ({ submissionId, status, requiresCeo }));
  const receipt = files.find((file) => file.purpose === "receipt") ?? null;
  const byFlag: Record<RelatedExpenseFlag, RelatedExpenseRow[]> = {
    same_day_expenses: rows((other) => other.sameDay),
    same_cost_other_sender: rows((other) => other.sameCost),
    uncorrected_ceo_expense: rows((other) => other.uncorrectedCeo),
  };
  return {
    expense,
    receipt,
    files,
    flagFacts: {
      expense: {
        amount: expense.amount,
        receiptArrived: receipt !== null && receipt.uploadedAt !== null,
        assignmentRemovedAt: expense.assignmentRemovedAt,
        related: byFlag,
      },
    },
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
