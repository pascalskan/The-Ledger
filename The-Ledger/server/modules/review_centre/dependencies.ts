import { userAuthorityPort, type ModuleDeps } from "../../platform";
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
import type { ReviewDependencies } from "./application/context";
import { createPendingSubmissions } from "./application/pending-submissions";
import { createShiftEnded } from "./application/shift-timesheet";
import { noUsageCatalogue, type UsageCatalogue } from "./application/usage-catalogue";
import { expenseRepository } from "./infrastructure/expense-repository";
import { fileRepository } from "./infrastructure/file-repository";
import { intakeRepository } from "./infrastructure/intake-repository";
import { issueRepository } from "./infrastructure/issue-repository";
import { limitNoticeRepository } from "./infrastructure/limit-notice-repository";
import { mineRepository } from "./infrastructure/mine-repository";
import { reportRepository } from "./infrastructure/report-repository";
import { submissionRepository } from "./infrastructure/submission-repository";
import { timesheetRepository } from "./infrastructure/timesheet-repository";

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
    notices: limitNoticeRepository,
    mine: mineRepository,
  } satisfies ReviewDependencies);
}
