import type { PendingSubmissions, ShiftEnded } from "../operational";
import { getJobContext } from "../operational";
import { asPort } from "./api/errors";
import { createPendingSubmissions } from "./application/pending-submissions";
import { createShiftEnded } from "./application/shift-timesheet";
import { issueRepository } from "./infrastructure/issue-repository";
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
