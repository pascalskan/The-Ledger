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
  milestone: { idField: "milestoneId", statuses: MILESTONE_STATUSES, finished: "completed", dates: ["targetDate", "completedDate"] },
  deliverable: { idField: "deliverableId", statuses: DELIVERABLE_STATUSES, finished: "approved", dates: ["issuedDate"] },
} as const);

export type JobItemDate<K extends JobItemKind = JobItemKind> = (typeof JOB_ITEMS)[K]["dates"][number];
export type JobItemStatus<K extends JobItemKind = JobItemKind> = (typeof JOB_ITEMS)[K]["statuses"][number];

declare const itemIdBrand: unique symbol;
export type JobItemId = string & { readonly [itemIdBrand]: "jobItemId" };

export const parseJobItemId = (field: FieldName, raw: unknown): JobItemId =>
  parseUserId(field, raw) as string as JobItemId;

export const parseJobItemStatus = <K extends JobItemKind>(kind: K, raw: unknown): JobItemStatus<K> =>
  parseCode<JobItemStatus<K>>("status", raw, JOB_ITEMS[kind].statuses as readonly JobItemStatus<K>[]);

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

/** Every date of the list, and none of the other's: one left out does not compile, nor one too many. */
export type JobItemDates<K extends JobItemKind = JobItemKind> = Readonly<Record<JobItemDate<K>, CalendarDate | null>>;

export interface JobItemRecord<K extends JobItemKind = JobItemKind> {
  readonly itemId: JobItemId;
  readonly jobId: JobId;
  readonly createdBy: UserId;
  readonly title: string;
  readonly description: string | null;
  readonly status: JobItemStatus<K>;
  readonly dates: JobItemDates<K>;
  readonly removedAt: Date | null;
}

export interface NewJobItem<K extends JobItemKind = JobItemKind> {
  readonly itemId: JobItemId;
  readonly jobId: JobId;
  readonly createdBy: UserId;
  readonly title: JobItemTitle;
  readonly description: JobItemDescription | null;
  readonly status: JobItemStatus<K>;
  readonly dates: JobItemDates<K>;
}

/** A field left out is kept; `null` clears it. */
export interface JobItemChange<K extends JobItemKind = JobItemKind> {
  readonly title?: JobItemTitle;
  readonly description?: JobItemDescription | null;
  readonly status?: JobItemStatus<K>;
  readonly dates?: Partial<JobItemDates<K>>;
}

/** One list's rows. Items reach who reaches every job: a worker's scope finds none. */
export interface JobItemRepository<Unit, K extends JobItemKind> {
  find(unit: Unit, scope: Scope, itemId: JobItemId): Promise<JobItemRecord<K> | null>;
  /** The row, locked `FOR NO KEY UPDATE` after the job's lock (§4.10). */
  lock(unit: Unit, scope: Scope, itemId: JobItemId): Promise<JobItemRecord<K> | null>;
  /** A job's items, removed ones included, in id order (§6.5). */
  list(unit: Unit, scope: Scope, jobId: JobId, after: JobItemId | null, limit: number): Promise<JobItemRecord<K>[]>;
  /** Every item of the job neither finished nor removed, in id order: what closing must name (§4.9). */
  listUnfinishedIds(unit: Unit, scope: Scope, jobId: JobId): Promise<JobItemId[]>;
  /** False when the id is taken in the company. */
  insert(unit: Unit, item: NewJobItem<K>): Promise<boolean>;
  /** The row as written. */
  update(unit: Unit, scope: Scope, itemId: JobItemId, change: JobItemChange<K>): Promise<JobItemRecord<K>>;
  /** The row as written. */
  remove(unit: Unit, scope: Scope, itemId: JobItemId, removedBy: UserId): Promise<JobItemRecord<K>>;
}
