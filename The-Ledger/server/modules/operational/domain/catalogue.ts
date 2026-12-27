// The audit entry types and event types this module owns (Phase 3 spec §7, §8). The use cases name
// them from here, so a type cannot be written that was not registered. `JOB_*` are about a job, so
// they are registered with `jobRequired`.

export const AUDIT_TYPES = {
  siteCreated: "site_created",
  siteUpdated: "site_updated",
  siteStatusChanged: "site_status_changed",
  sitePmReassigned: "site_pm_reassigned",
  siteArchived: "site_archived",
  workerCreated: "worker_created",
  workerClassificationChanged: "worker_classification_changed",
  clientCreated: "client_created",
  clientUpdated: "client_updated",
  clientStatusChanged: "client_status_changed",
  workerRateChanged: "worker_rate_changed",
  workerProfileUpdated: "worker_profile_updated",
  pmProfileUpdated: "pm_profile_updated",
} as const;

export const EVENT_TYPES = {
  clientCreated: "ClientCreated",
  siteCreated: "SiteCreated",
  siteStatusChanged: "SiteStatusChanged",
  siteArchived: "SiteArchived",
} as const;

export const JOB_AUDIT_TYPES = {
  jobCreated: "job_created",
  jobCreatedAtSite: "job_created_at_site",
  jobUpdated: "job_updated",
  jobScheduleUpdated: "job_schedule_updated",
  jobScheduled: "job_scheduled",
  jobPendingClosure: "job_pending_closure",
  jobReopened: "job_reopened",
  jobPmReassigned: "job_pm_reassigned",
  jobWorkerAssigned: "job_worker_assigned",
  jobWorkerRemoved: "job_worker_removed",
  jobAssignmentRateChanged: "job_assignment_rate_changed",
  schedulingConflictOverride: "scheduling_conflict_override",
  jobCancelled: "job_cancelled",
  jobClosed: "job_closed",
  jobClosureBlocked: "job_closure_blocked",
  rateRequested: "rate_requested",
  rateRequestApproved: "rate_request_approved",
  rateRequestDeclined: "rate_request_declined",
  rateRequestWithdrawn: "rate_request_withdrawn",
  jobCancellationRequested: "job_cancellation_requested",
  jobCancellationApproved: "job_cancellation_approved",
  jobCancellationDeclined: "job_cancellation_declined",
  jobCancellationWithdrawn: "job_cancellation_withdrawn",
} as const;

export const JOB_EVENT_TYPES = {
  jobCreated: "JobCreated",
  jobPendingClosure: "JobPendingClosure",
  workerAssignedToJob: "WorkerAssignedToJob",
  workerRemovedFromJob: "WorkerRemovedFromJob",
  schedulingConflictDetected: "SchedulingConflictDetected",
  schedulingConflictOverridden: "SchedulingConflictOverridden",
  jobClosed: "JobClosed",
  jobCancelled: "JobCancelled",
} as const;
