// The audit entry types and event types this module owns (Phase 3 spec §7, §8). The use cases name
// them from here, so a type cannot be written that was not registered. A row about a job says
// `jobRequired: true`.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  siteCreated: { type: "site_created", jobRequired: false },
  siteUpdated: { type: "site_updated", jobRequired: false },
  siteStatusChanged: { type: "site_status_changed", jobRequired: false },
  sitePmReassigned: { type: "site_pm_reassigned", jobRequired: false },
  siteArchived: { type: "site_archived", jobRequired: false },
  workerCreated: { type: "worker_created", jobRequired: false },
  workerClassificationChanged: { type: "worker_classification_changed", jobRequired: false },
  clientCreated: { type: "client_created", jobRequired: false },
  clientUpdated: { type: "client_updated", jobRequired: false },
  clientStatusChanged: { type: "client_status_changed", jobRequired: false },
  workerRateChanged: { type: "worker_rate_changed", jobRequired: false },
  workerProfileUpdated: { type: "worker_profile_updated", jobRequired: false },
  pmProfileUpdated: { type: "pm_profile_updated", jobRequired: false },
  submissionLimitLifted: { type: "submission_limit_lifted", jobRequired: false },
  jobCreated: { type: "job_created", jobRequired: true },
  jobCreatedAtSite: { type: "job_created_at_site", jobRequired: true },
  jobUpdated: { type: "job_updated", jobRequired: true },
  jobScheduleUpdated: { type: "job_schedule_updated", jobRequired: true },
  jobScheduled: { type: "job_scheduled", jobRequired: true },
  jobPendingClosure: { type: "job_pending_closure", jobRequired: true },
  jobReopened: { type: "job_reopened", jobRequired: true },
  jobPmReassigned: { type: "job_pm_reassigned", jobRequired: true },
  jobWorkerAssigned: { type: "job_worker_assigned", jobRequired: true },
  jobWorkerRemoved: { type: "job_worker_removed", jobRequired: true },
  jobAssignmentRateChanged: { type: "job_assignment_rate_changed", jobRequired: true },
  schedulingConflictOverride: { type: "scheduling_conflict_override", jobRequired: true },
  jobCancelled: { type: "job_cancelled", jobRequired: true },
  jobClosed: { type: "job_closed", jobRequired: true },
  jobMilestoneChanged: { type: "job_milestone_changed", jobRequired: true },
  jobDeliverableChanged: { type: "job_deliverable_changed", jobRequired: true },
  jobClosureBlocked: { type: "job_closure_blocked", jobRequired: true },
  jobAcknowledgedItems: { type: "job_acknowledged_items", jobRequired: true },
  rateRequested: { type: "rate_requested", jobRequired: true },
  rateRequestApproved: { type: "rate_request_approved", jobRequired: true },
  rateRequestDeclined: { type: "rate_request_declined", jobRequired: true },
  rateRequestWithdrawn: { type: "rate_request_withdrawn", jobRequired: true },
  jobCancellationRequested: { type: "job_cancellation_requested", jobRequired: true },
  jobCancellationApproved: { type: "job_cancellation_approved", jobRequired: true },
  jobCancellationDeclined: { type: "job_cancellation_declined", jobRequired: true },
  jobCancellationWithdrawn: { type: "job_cancellation_withdrawn", jobRequired: true },
  jobActivated: { type: "job_activated", jobRequired: true },
  shiftStarted: { type: "shift_started", jobRequired: true },
  shiftEndedTimesheetCreated: { type: "shift_ended_timesheet_created", jobRequired: true },
  shiftPmClosed: { type: "shift_pm_closed", jobRequired: true },
  shiftRecordedManually: { type: "shift_recorded_manually", jobRequired: true },
  lateHoursHeld: { type: "late_hours_held", jobRequired: true },
  lateHoursAccepted: { type: "late_hours_accepted", jobRequired: true },
  lateHoursDeclined: { type: "late_hours_declined", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  clientCreated: { type: "ClientCreated", jobRequired: false },
  siteCreated: { type: "SiteCreated", jobRequired: false },
  siteStatusChanged: { type: "SiteStatusChanged", jobRequired: false },
  siteArchived: { type: "SiteArchived", jobRequired: false },
  jobCreated: { type: "JobCreated", jobRequired: true },
  jobPendingClosure: { type: "JobPendingClosure", jobRequired: true },
  workerAssignedToJob: { type: "WorkerAssignedToJob", jobRequired: true },
  workerRemovedFromJob: { type: "WorkerRemovedFromJob", jobRequired: true },
  schedulingConflictDetected: { type: "SchedulingConflictDetected", jobRequired: true },
  schedulingConflictOverridden: { type: "SchedulingConflictOverridden", jobRequired: true },
  jobClosed: { type: "JobClosed", jobRequired: true },
  jobCancelled: { type: "JobCancelled", jobRequired: true },
  jobActivated: { type: "JobActivated", jobRequired: true },
  shiftStarted: { type: "ShiftStarted", jobRequired: true },
  shiftEnded: { type: "ShiftEnded", jobRequired: true },
} as const satisfies Record<string, Registration>;

type Names<Catalogue extends Record<string, Registration>> = {
  readonly [Key in keyof Catalogue]: Catalogue[Key]["type"];
};

const namesOf = <Catalogue extends Record<string, Registration>>(catalogue: Catalogue) =>
  Object.fromEntries(Object.entries(catalogue).map(([key, { type }]) => [key, type])) as Names<Catalogue>;

export const AUDIT_TYPES = namesOf(AUDIT_CATALOGUE);
export const EVENT_TYPES = namesOf(EVENT_CATALOGUE);
