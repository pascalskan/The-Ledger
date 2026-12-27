import type { Scope } from "./access-policy";
import type { CalendarDate } from "./calendar-date";
import type { FieldName } from "./errors";
import { parseUserId, type UserId } from "./ids";
import type { JobId } from "./job-ids";
import { parseCode, cleanText } from "./text-rule";

// Milestones and deliverables of a job (§3.9, §5.6, D-08, OQ3-25): two lists of the same shape. A
// status is a label that gates nothing and may change in any direction; "approved" is no approval in
// the doctrine's sense. Both may be shown to a client later, so neither holds internal notes.

export const MILESTONE_STATUSES = ["upcoming", "in_progress", "completed", "delayed"] as const;
export const DELIVERABLE_STATUSES = ["pending", "submitted", "approved"] as const;

export type JobItemKind = "milestone" | "deliverable";

/** What differs between the two lists. A date is given by the caller, never derived. */
export const JOB_ITEMS = Object.freeze({
  milestone: { idField: "milestoneId", statuses: MILESTONE_STATUSES, dates: ["targetDate", "completedDate"] },
  deliverable: { idField: "deliverableId", statuses: DELIVERABLE_STATUSES, dates: ["issuedDate"] },
} as const);

export type JobItemDate = (typeof JOB_ITEMS)[JobItemKind]["dates"][number];
export type JobItemStatus = (typeof JOB_ITEMS)[JobItemKind]["statuses"][number];

declare const itemIdBrand: unique symbol;
export type JobItemId = string & { readonly [itemIdBrand]: "jobItemId" };

export const parseJobItemId = (field: FieldName, raw: unknown): JobItemId =>
  parseUserId(field, raw) as string as JobItemId;

export const parseJobItemStatus = (kind: JobItemKind, raw: unknown): JobItemStatus =>
  parseCode<JobItemStatus>("status", raw, JOB_ITEMS[kind].statuses);

export class JobItemTitle {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("title", raw, { max: 200 });
    Object.freeze(this);
  }
}

export class JobItemDescription {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("description", raw, { max: 4000, multiline: true });
    Object.freeze(this);
  }
}

/** A date of the other list's is absent. */
export type JobItemDates = Readonly<Partial<Record<JobItemDate, CalendarDate | null>>>;

export interface JobItemRecord {
  readonly itemId: JobItemId;
  readonly jobId: JobId;
  readonly createdBy: UserId;
  readonly title: string;
  readonly description: string | null;
  readonly status: JobItemStatus;
  readonly dates: JobItemDates;
  readonly removedAt: Date | null;
}

export interface NewJobItem {
  readonly itemId: JobItemId;
  readonly jobId: JobId;
  readonly createdBy: UserId;
  readonly title: JobItemTitle;
  readonly description: JobItemDescription | null;
  readonly status: JobItemStatus;
  readonly dates: JobItemDates;
}

/** A field left out is kept; `null` clears it. */
export interface JobItemChange {
  readonly title?: JobItemTitle;
  readonly description?: JobItemDescription | null;
  readonly status?: JobItemStatus;
  readonly dates?: JobItemDates;
}

/** One list's rows. Items reach who reaches every job: a worker's scope finds none. */
export interface JobItemRepository<Unit> {
  find(unit: Unit, scope: Scope, itemId: JobItemId): Promise<JobItemRecord | null>;
  /** `FOR NO KEY UPDATE`; false if there is none. Taken after the job's lock (§4.10). */
  lock(unit: Unit, itemId: JobItemId): Promise<boolean>;
  /** A job's items, removed ones included, in id order (§6.5). */
  list(unit: Unit, scope: Scope, jobId: JobId, after: JobItemId | null, limit: number): Promise<JobItemRecord[]>;
  /** False when the id is taken in the company. */
  insert(unit: Unit, item: NewJobItem): Promise<boolean>;
  update(unit: Unit, scope: Scope, itemId: JobItemId, change: JobItemChange): Promise<void>;
  remove(unit: Unit, scope: Scope, itemId: JobItemId, removedBy: UserId): Promise<void>;
}
