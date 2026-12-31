import type * as identity from "../../identity";
import type * as operational from "../../operational";
import type * as tenant from "../../tenant";

// The other modules' public functions that the client's reads and the staff's text use.

export type Operational = Pick<
  typeof operational,
  | "countClientJobs"
  | "countClientSites"
  | "getClientJob"
  | "getClientSummary"
  | "getJobOwner"
  | "isJobManager"
  | "listClientJobCrew"
  | "listClientJobDeliverables"
  | "listClientJobMilestones"
  | "listClientJobs"
  | "listClientSiteRefs"
  | "listClientSites"
  | "listManagedJobCrew"
  | "listUpcomingClientJobs"
  | "lockJobForSubmission"
>;

export type People = Pick<typeof identity, "getDisplayNames" | "getUserContext" | "getUserContexts">;

export type CompanyContacts = Pick<typeof tenant, "getCompanyContact">;
