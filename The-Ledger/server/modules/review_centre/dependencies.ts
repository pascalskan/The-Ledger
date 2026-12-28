import { userAuthorityPort, type ExecutionContext, type ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContexts, listActiveUsers } from "../identity";
import type { PendingSubmissions, ShiftEnded } from "../operational";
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
import type { ReviewDependencies } from "./application/context";
import type { FileDependencies } from "./application/files";
import { createReviewCommands } from "./application/review-commands";
import { createReviewReads } from "./application/review-reads";
import { createPendingSubmissions } from "./application/pending-submissions";
import { submitTimesheet } from "./application/timesheet-correction";
import { createShiftEnded } from "./application/shift-timesheet";
import { noUsageCatalogue, type UsageCatalogue } from "./application/usage-catalogue";
import { expenseRepository } from "./infrastructure/expense-repository";
import { fileRepository } from "./infrastructure/file-repository";
import { intakeRepository } from "./infrastructure/intake-repository";
import { issueRepository } from "./infrastructure/issue-repository";
import { limitNoticeRepository } from "./infrastructure/limit-notice-repository";
import { mineRepository } from "./infrastructure/mine-repository";
import { pricingRepository } from "./infrastructure/pricing-repository";
import { reportRepository } from "./infrastructure/report-repository";
import { reviewFactsRepository } from "./infrastructure/review-facts-repository";
import { reviewRepository } from "./infrastructure/review-repository";
import { submissionRepository } from "./infrastructure/submission-repository";
import { timesheetRepository } from "./infrastructure/timesheet-repository";
import { uploadRepository } from "./infrastructure/upload-repository";
import { warningRepository } from "./infrastructure/warning-repository";

// The providers of the two ports of Operational that this module implements. Neither uses a port, so
// neither takes the platform's dependencies: both are also made in the worker.

export function createShiftEndedProvider(): ShiftEnded {
  const port = createShiftEnded({ timesheets: timesheetRepository, jobs: { getJobContext } });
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

/** What the use cases of the routes are given. Called while the routers are built. */
export function createReviewDependencies(
  deps: ModuleDeps,
  usageCatalogue: UsageCatalogue = noUsageCatalogue,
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
  } satisfies ReviewDependencies);
}

/** UC4-02: the one route that copies a price. */
export function createTimesheetCorrection(shared: ReviewDependencies) {
  const deps = { ...shared, timesheets: timesheetRepository, pricing: pricingRepository };
  return (context: ExecutionContext, body: unknown) => submitTimesheet(deps, context, body);
}

/** What the file use cases take beside the shared set: the store, and a log for a delete that fails. */
export function createFileDependencies(deps: ModuleDeps, shared: ReviewDependencies): FileDependencies {
  return Object.freeze({ ...shared, storage: deps.fileStorage, uploads: uploadRepository, logger: deps.logger });
}

/**
 * The reading and deciding of submissions. The price of a timesheet is handed to the reviewer's view
 * here and to nothing else of the routes (§4.4).
 */
export function createReviewUseCases(deps: ModuleDeps, shared: ReviewDependencies) {
  const reading = {
    ...shared,
    pricing: pricingRepository,
    storage: deps.fileStorage,
    approvalAvailable: deps.ports.find(approvalEffectsPort) !== undefined,
  };
  const reads = createReviewReads(reading);
  return Object.freeze({ reads, commands: createReviewCommands({ ...shared, reads }) });
}
