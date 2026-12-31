import { userAuthorityPort, type ExecutionContext, type ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContexts, listActiveUsers } from "../identity";
import { jobClosurePort, type PendingSubmissions, type ShiftEnded } from "../operational";
import {
  getJobContext,
  getJobContexts,
  getLastRemoval,
  getLimitLiftedAt,
  getShiftRecord,
  isJobManager,
  listManagedJobIds,
  lockJobForSubmission,
  wasEverAssigned,
} from "../operational";
import { asPort } from "./api/errors";
import { approvalEffectsPort } from "./application/approval-effects";
import { unfinishedAssetsPort } from "./application/unfinished-assets";
import { unfinishedCorrectionsPort } from "./application/unfinished-corrections";
import { createClosure } from "./application/closure";
import type { ReviewDependencies } from "./application/context";
import { createAnalytics } from "./application/advisory/analytics";
import { createPriorities } from "./application/advisory/priorities";
import { createDirectCosts } from "./application/add-direct-cost";
import { createApproval } from "./application/approval";
import { createItemCorrections } from "./application/item-correction";
import { createLateAcceptance } from "./application/late-hours";
import { createPublicReads } from "./application/public-reads";
import { createSharedReports } from "./application/shared-reports";
import type { FileDependencies } from "./application/files";
import { createReviewCommands } from "./application/review-commands";
import { createReviewReads, type ReviewReads } from "./application/review-reads";
import { managedAmong } from "./application/submission-facts";
import { createPendingSubmissions } from "./application/pending-submissions";
import { submitTimesheet } from "./application/timesheet-correction";
import { createShiftEnded } from "./application/shift-timesheet";
import type { UsageCatalogue } from "./application/usage-catalogue";
import { closureRepository } from "./infrastructure/closure-repository";
import { analyticsRepository, pageFactsRepository } from "./infrastructure/advisory-repository";
import { expenseRepository } from "./infrastructure/expense-repository";
import { fileRepository } from "./infrastructure/file-repository";
import { intakeRepository } from "./infrastructure/intake-repository";
import { issueRepository } from "./infrastructure/issue-repository";
import { itemCorrectionRepository } from "./infrastructure/item-correction-repository";
import { limitNoticeRepository } from "./infrastructure/limit-notice-repository";
import { mineRepository } from "./infrastructure/mine-repository";
import { pricingRepository } from "./infrastructure/pricing-repository";
import { reportRepository } from "./infrastructure/report-repository";
import { reviewFactsRepository } from "./infrastructure/review-facts-repository";
import { reviewRepository } from "./infrastructure/review-repository";
import { sharedReportRepository } from "./infrastructure/shared-report-repository";
import { submissionRepository } from "./infrastructure/submission-repository";
import { timesheetRepository } from "./infrastructure/timesheet-repository";
import { uploadRepository } from "./infrastructure/upload-repository";
import { warningRepository } from "./infrastructure/warning-repository";
import { workerTimeRepository } from "./infrastructure/worker-time-repository";

// The providers of the two ports of Operational that this module implements, both also made in the
// worker. The shift end's takes the two ports its binding `uses`, which only a late acceptance calls
// (§4.8, §4.17).

export function createShiftEndedProvider(deps: ModuleDeps): ShiftEnded {
  const admitLate = createLateAcceptance({
    authority: deps.ports.get(userAuthorityPort),
    effects: deps.ports.find(approvalEffectsPort) ?? null,
    reviews: reviewRepository,
    reviewFacts: reviewFactsRepository,
    workerTime: workerTimeRepository,
    jobs: { getJobContexts },
    pricing: pricingRepository,
  });
  const port = createShiftEnded({ admitLate, timesheets: timesheetRepository, jobs: { getJobContext } });
  return Object.freeze({ onShiftEnded: asPort(port.onShiftEnded) });
}

export function createPendingSubmissionsProvider(): PendingSubmissions {
  const port = createPendingSubmissions(submissionRepository, issueRepository);
  return Object.freeze({
    countForJob: asPort(port.countForJob),
    lossesForJob: asPort(port.lossesForJob),
    unacknowledgedSeriousIssues: asPort(port.unacknowledgedSeriousIssues),
  });
}

/** The public functions for Phase 5 (§4.7). */
export const publicReads = createPublicReads({ workerTime: workerTimeRepository, users: { listActiveUsers } });
export const sharedReports = createSharedReports({ shared: sharedReportRepository });

/** What the use cases of the routes are given. Called while the routers are built. */
export function createReviewDependencies(
  deps: ModuleDeps,
  usageCatalogue: UsageCatalogue,
): ReviewDependencies {
  return Object.freeze({
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    users: { getDisplayNames, getUserContexts, listActiveUsers },
    usageCatalogue,
    reviews: reviewRepository,
    reviewFacts: reviewFactsRepository,
    jobs: {
      lockJobForSubmission,
      getJobContexts,
      isJobManager,
      listManagedJobIds,
      getJobContext,
      getShiftRecord,
      wasEverAssigned,
      getLastRemoval,
      getLimitLiftedAt,
    },
    intake: intakeRepository,
    reports: reportRepository,
    expenses: expenseRepository,
    issues: issueRepository,
    files: fileRepository,
    warnings: warningRepository,
    notices: limitNoticeRepository,
    mine: mineRepository,
    workerTime: workerTimeRepository,
  } satisfies ReviewDependencies);
}

/** UC4-02: the one route that copies a price. */
export function createTimesheetCorrection(shared: ReviewDependencies) {
  const pricing = { findPrice: pricingRepository.findPrice };
  const deps = { ...shared, timesheets: timesheetRepository, pricing };
  return (context: ExecutionContext, body: unknown) => submitTimesheet(deps, context, body);
}

/** What the file use cases take beside the shared set: the store, and a log for a delete that fails. */
export function createFileDependencies(deps: ModuleDeps, shared: ReviewDependencies): FileDependencies {
  return Object.freeze({ ...shared, storage: deps.fileStorage, uploads: uploadRepository, logger: deps.logger });
}

/**
 * The reading and deciding of submissions. The price of a timesheet is handed here to the reviewer's
 * view and to the approval, and its read alone to a worker's correction above: to nothing else of the
 * routes (§4.4).
 */
export function createReviewUseCases(deps: ModuleDeps, shared: ReviewDependencies) {
  const effects = deps.ports.find(approvalEffectsPort) ?? null;
  const reads = createReviewReads({
    ...shared,
    pricing: pricingRepository,
    storage: deps.fileStorage,
    corrections: itemCorrectionRepository,
    approvalAvailable: effects !== null,
  });
  return Object.freeze({
    reads,
    // Open and reject are given no price.
    commands: createReviewCommands({ ...shared, reads }),
    approval: createApproval({ ...shared, reads, pricing: pricingRepository, effects }),
    corrections: createItemCorrections({ ...shared, corrections: itemCorrectionRepository }),
    directCosts: createDirectCosts({ ...shared, reads, effects }),
  });
}

/** Previewing and confirming a job's financial closure, the only use of Operational's closure port (§4.9). */
export function createClosureUseCases(deps: ModuleDeps, shared: ReviewDependencies, reads: ReturnType<typeof createReviewReads>) {
  return createClosure({
    ...shared,
    closure: deps.ports.get(jobClosurePort),
    submissions: submissionRepository,
    closing: closureRepository,
    reads,
    equipment: deps.ports.find(unfinishedAssetsPort) ?? null,
    waitingCorrections: deps.ports.find(unfinishedCorrectionsPort) ?? null,
  });
}

/** The advice and the counts: given the queue's own page and scope, and no price. */
export function createAdvisory(shared: ReviewDependencies, reads: Pick<ReviewReads, "queuePage" | "pendingJobs">) {
  return Object.freeze({
    ...createPriorities({ run: shared.run, queuePage: reads.queuePage, facts: pageFactsRepository }),
    ...createAnalytics({
      run: shared.run,
      pendingJobs: reads.pendingJobs,
      managedAmong: (uow, userId, jobIds) => managedAmong(shared.jobs, uow, userId, jobIds),
      analytics: analyticsRepository,
    }),
  });
}
