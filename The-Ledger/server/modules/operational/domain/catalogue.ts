// The audit entry types and event types this module owns (Phase 3 spec §7, §8), those of part 3.1.
// The use cases name them from here, so a type cannot be written that was not registered. None is
// about a job.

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
