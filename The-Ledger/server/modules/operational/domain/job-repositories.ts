import type { Scope } from "./access-policy";
import type { CalendarDate, DateRange } from "./calendar-date";
import type { ClientId, SiteId, UserId } from "./ids";
import type { CancellationReason, ClosureNotes, JobDescription, JobStatus, JobTitle } from "./job";
import type { JobId } from "./job-ids";
import type { JobContextRecord, JobViewRecord } from "./job-records";
import type { RowLock } from "./repositories";
import type { ScheduleBounds } from "./schedule";

// Data access for jobs, under the rules at the head of `repositories.ts`.

export interface NewJob {
  readonly jobId: JobId;
  readonly clientId: ClientId;
  readonly siteId: SiteId;
  readonly title: JobTitle;
  readonly description: JobDescription | null;
  readonly assignedPmId: UserId;
  readonly dates: DateRange;
  readonly createdBy: UserId;
}

export interface JobChange {
  readonly title?: JobTitle;
  readonly description?: JobDescription | null;
  readonly assignedPmId?: UserId;
  readonly dates?: DateRange;
}

/**
 * A status change other than closing. The repository sets `completed_at` on `pending_closure` and
 * clears it on `active`; `cancelled_at` comes from the database clock.
 */
export type JobStatusChange =
  | { readonly status: "scheduled" | "active" | "pending_closure" }
  | { readonly status: "cancelled"; readonly cancelledBy: UserId; readonly reason: CancellationReason | null };

export interface JobFilter {
  readonly status?: JobStatus;
  readonly clientId?: ClientId;
  readonly siteId?: SiteId;
  readonly assignedPmId?: UserId;
  /** Jobs not closed or cancelled whose PM is one of these (`managerUnavailable`, §5.7). */
  readonly unavailablePmIds?: readonly UserId[];
}

/** The sort key of job lists (§6.5). */
export interface JobPosition {
  readonly scheduledDate: CalendarDate;
  readonly jobId: JobId;
}

/** What a worker is told of a site, beyond its address (§4.3). */
export interface SiteDetails {
  readonly jobId: JobId;
  readonly accessNotes: string | null;
  readonly contacts: readonly {
    readonly kind: string;
    readonly name: string;
    readonly role: string | null;
    readonly phone: string | null;
    readonly email: string | null;
  }[];
}

export interface JobRepository<Unit> {
  insertJob(unit: Unit, job: NewJob): Promise<boolean>;
  /** False when no row was there to lock: the command then answers `404`. */
  lockJob(unit: Unit, jobId: JobId, lock: RowLock): Promise<boolean>;
  findJob(unit: Unit, scope: Scope, jobId: JobId): Promise<JobViewRecord | null>;
  listJobs(
    unit: Unit,
    scope: Scope,
    filter: JobFilter,
    after: JobPosition | null,
    limit: number,
  ): Promise<JobViewRecord[]>;
  /**
   * Jobs in the schedule (§4.5, §4.12), each once, in the order of §6.5. With `workerId`, only those
   * of the worker's current assignments.
   */
  listSchedule(
    unit: Unit,
    scope: Scope,
    bounds: ScheduleBounds,
    filter: { readonly assignedPmId?: UserId; readonly workerId?: UserId },
    after: JobPosition | null,
    limit: number,
  ): Promise<JobViewRecord[]>;
  /** The PMs named on jobs that are not closed or cancelled, each once. */
  listJobPmIds(unit: Unit, scope: Scope): Promise<UserId[]>;
  updateJob(unit: Unit, scope: Scope, jobId: JobId, change: JobChange): Promise<void>;
  setJobStatus(unit: Unit, scope: Scope, jobId: JobId, change: JobStatusChange): Promise<void>;
  /** The closure port's write, and the only way to `closed` (§4.9). */
  closeJob(unit: Unit, scope: Scope, jobId: JobId, closedBy: UserId, notes: ClosureNotes | null): Promise<void>;
  /** For the archive of a site (UC3-08): any job in a status other than closed and cancelled. */
  hasOpenJobAtSite(unit: Unit, scope: Scope, siteId: SiteId): Promise<boolean>;
  /**
   * Whether the user manages a job at the site in a status other than closed and cancelled: what
   * lets a PM open another there (§4.3, D-42).
   */
  hasOpenJobManagedBy(unit: Unit, scope: Scope, siteId: SiteId, userId: UserId): Promise<boolean>;
  /** For one page of ids, in no particular order. Unknown ids are absent. */
  readJobContexts(unit: Unit, scope: Scope, jobIds: readonly JobId[]): Promise<JobContextRecord[]>;
  /**
   * The access notes and contacts (removed ones left out) of the sites of those of these jobs that
   * the actor sees and whose work is not finished (`SITE_DETAIL_STATUSES`); the others are absent.
   * One page of jobs, in two reads. No other read gives a worker either.
   */
  readSiteDetails(unit: Unit, scope: Scope, jobIds: readonly JobId[]): Promise<SiteDetails[]>;
  /** Jobs whose PM is this user now; with `statuses`, only those in one of them (§4.9). */
  listManagedJobIds(unit: Unit, scope: Scope, pmId: UserId, statuses?: readonly JobStatus[]): Promise<JobId[]>;
}
