import type { CalendarDate } from "./calendar-date";
import type { ClientStatus } from "./client";
import type { JobStatus } from "./job";
import type { SiteStatus, SiteType } from "./site";

// What the portal module may read of this one (Phase 6a §4.1, §4.4). Each shape is built by naming
// its columns: access notes, descriptions, closure notes, cancellation reasons, rates, contacts,
// money and the client's own commercial details are in none of them. A field named `internal…` is a
// staff user id, for looking a name up or routing, and never goes to a client.

export interface ClientSummary {
  readonly clientId: string;
  readonly name: string;
  readonly status: ClientStatus;
  readonly switchOffs: number;
}

export interface ClientSite {
  readonly siteId: string;
  readonly name: string;
  readonly address: { readonly street: string; readonly city: string; readonly postcode: string; readonly country: string };
  readonly siteType: SiteType;
  readonly status: SiteStatus;
}

export interface ClientSiteRef {
  readonly siteId: string;
  readonly status: SiteStatus;
  readonly internalManagerUserId: string | null;
}

export interface ClientJob {
  readonly jobId: string;
  readonly title: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly scheduledDate: CalendarDate;
  readonly scheduledEndDate: CalendarDate | null;
  readonly status: JobStatus;
  readonly internalManagerUserId: string;
}

export interface ClientJobCount {
  readonly status: JobStatus;
  readonly count: number;
}

export interface JobCrewMember {
  readonly jobId: string;
  readonly internalWorkerUserId: string;
  /** A shift of theirs on this job is open now. */
  readonly onSite: boolean;
}

export interface ClientMilestone {
  readonly title: string;
  readonly status: string;
  readonly targetDate: CalendarDate | null;
  readonly completedDate: CalendarDate | null;
}

/** Whose a job is, for the portal's staff use cases: they take the client and site from the job. */
export interface JobOwner {
  readonly jobId: string;
  readonly siteId: string;
  readonly clientId: string;
  readonly status: JobStatus;
  readonly internalManagerUserId: string;
}

export interface SiteOwner {
  readonly siteId: string;
  readonly clientId: string;
  readonly status: SiteStatus;
  readonly internalManagerUserId: string | null;
}

export interface ClientDeliverable {
  readonly title: string;
  readonly status: string;
  readonly issuedDate: CalendarDate | null;
}

/** Which of a client's sites: all of them, or only these. A list with nothing in it is no site. */
export type SiteSelection = "all" | readonly string[];

export interface ClientSiteFilter {
  readonly clientId: string;
  readonly siteIds: SiteSelection;
  readonly statuses: readonly SiteStatus[];
}

export interface ClientJobFilter {
  readonly clientId: string;
  readonly siteIds: SiteSelection;
  readonly statuses: readonly JobStatus[];
  /** Only these jobs of those, when given. An empty list is no job. */
  readonly jobIds?: readonly string[];
}

export interface JobPosition {
  readonly scheduledDate: string;
  readonly jobId: string;
}

/** A worker now assigned to jobs of one manager, and those jobs. */
export interface ManagedCrewMember {
  readonly internalWorkerUserId: string;
  readonly jobIds: readonly string[];
}

/** Every filter arrives checked: ids are ids, and no list is empty. */
export interface PortalReadRepository<Unit> {
  readClient(unit: Unit, clientId: string): Promise<ClientSummary | null>;
  readClientNames(unit: Unit, clientIds: readonly string[]): Promise<{ clientId: string; name: string }[]>;
  readSiteNames(unit: Unit, siteIds: readonly string[]): Promise<{ siteId: string; name: string }[]>;
  readJobOwner(unit: Unit, jobId: string): Promise<JobOwner | null>;
  readSiteOwner(unit: Unit, siteId: string): Promise<SiteOwner | null>;
  listSites(unit: Unit, filter: ClientSiteFilter, after: string | null, limit: number): Promise<ClientSite[]>;
  listSiteRefs(unit: Unit, clientId: string, siteIds: SiteSelection): Promise<ClientSiteRef[]>;
  countSites(unit: Unit, filter: ClientSiteFilter): Promise<number>;
  listJobs(unit: Unit, filter: ClientJobFilter, after: JobPosition | null, limit: number): Promise<ClientJob[]>;
  /** Jobs whose last day is `from` or later, in the list's order. */
  listJobsFrom(unit: Unit, filter: ClientJobFilter, from: CalendarDate, limit: number): Promise<ClientJob[]>;
  countJobs(unit: Unit, filter: ClientJobFilter): Promise<ClientJobCount[]>;
  listManagedSiteIds(unit: Unit, userId: string): Promise<string[]>;
  /** By worker; `workerId` null for all of them. */
  listManagedCrew(
    unit: Unit,
    managerId: string,
    statuses: readonly JobStatus[],
    workerId: string | null,
    limit: number,
  ): Promise<ManagedCrewMember[]>;
  listCrew(unit: Unit, clientId: string, jobIds: readonly string[]): Promise<JobCrewMember[]>;
  listMilestones(unit: Unit, clientId: string, jobId: string): Promise<ClientMilestone[]>;
  listDeliverables(unit: Unit, clientId: string, jobId: string): Promise<ClientDeliverable[]>;
}
