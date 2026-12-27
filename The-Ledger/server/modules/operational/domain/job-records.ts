import type { CalendarDate } from "./calendar-date";
import type { ClientId, SiteId, UserId } from "./ids";
import type { JobStatus } from "./job";
import type { JobId } from "./job-ids";
import type { AddressFields } from "./site";

// What the job repository reads (§3.6). No record holds money or a staff name (§4.4, D-19).

export interface JobRecord {
  readonly jobId: JobId;
  readonly clientId: ClientId;
  readonly siteId: SiteId;
  readonly title: string;
  readonly description: string | null;
  readonly status: JobStatus;
  readonly assignedPmId: UserId;
  readonly scheduledDate: CalendarDate;
  readonly scheduledEndDate: CalendarDate | null;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
  readonly closedBy: UserId | null;
  readonly closureNotes: string | null;
  readonly cancelledAt: Date | null;
  readonly cancelledBy: UserId | null;
  readonly cancellationReason: string | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A job with what its views show of the client and site (§6.3), read in the same query. */
export interface JobViewRecord extends JobRecord {
  readonly clientName: string;
  readonly siteName: string;
  readonly siteAddress: AddressFields;
}

/** What `getJobContext` answers (§4.9). */
export interface JobContextRecord {
  readonly jobId: JobId;
  readonly title: string;
  readonly status: JobStatus;
  readonly siteId: SiteId;
  readonly assignedPmId: UserId;
  readonly completedAt: Date | null;
}
