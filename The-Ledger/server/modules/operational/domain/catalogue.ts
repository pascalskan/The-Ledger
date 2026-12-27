// The audit entry types and event types this module owns (Phase 3 spec §7, §8), those of part 3.1.
// The use cases name them from here, so a type cannot be written that was not registered. Part 3.2 adds rows;
// a row about a job says `jobRequired: true`.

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
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  clientCreated: { type: "ClientCreated", jobRequired: false },
  siteCreated: { type: "SiteCreated", jobRequired: false },
  siteStatusChanged: { type: "SiteStatusChanged", jobRequired: false },
  siteArchived: { type: "SiteArchived", jobRequired: false },
} as const satisfies Record<string, Registration>;

type Names<Catalogue extends Record<string, Registration>> = {
  readonly [Key in keyof Catalogue]: Catalogue[Key]["type"];
};

const namesOf = <Catalogue extends Record<string, Registration>>(catalogue: Catalogue) =>
  Object.fromEntries(Object.entries(catalogue).map(([key, { type }]) => [key, type])) as Names<Catalogue>;

export const AUDIT_TYPES = namesOf(AUDIT_CATALOGUE);
export const EVENT_TYPES = namesOf(EVENT_CATALOGUE);
