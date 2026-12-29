import type { LimitCode } from "./repositories";
import { InvalidValueError, RefusedError } from "./errors";
import type {
  EquipmentLine,
  ExpenseContent,
  NewFile,
  NewIssue,
  Observation,
  StockLine,
} from "./repositories";

// The rules of intake that need no store (§4.5): the job's state, the grace period, the latest date a
// cost may carry, and what "the same content" means for a repeated id.

export type IntakeKind = "report" | "expense" | "issue";

const isFinished = (status: string): boolean => status === "closed" || status === "cancelled";

/** The job-state table of §4.5 for a new item: only an expense is taken on a finished job (D-35). */
export function takesNew(kind: IntakeKind, status: string): boolean {
  return status !== "draft" && (kind === "expense" || !isFinished(status));
}

/** The same table as a refusal. Answers whether the item is a late cost. */
export function intakeJobState(kind: IntakeKind, status: string): boolean {
  if (status === "draft") throw new RefusedError("JOB_NOT_ACTIVE");
  if (!takesNew(kind, status)) throw new RefusedError("JOB_NOT_OPEN");
  return isFinished(status);
}

/**
 * The grace period (D-34), by the database's clock: the server's arrival time counts, never the
 * phone's. `null`, assigned now or never removed, sets no limit.
 */
export function assertWithinGrace(removal: { readonly itemsUntil: Date } | null, now: Date): void {
  if (removal !== null && now.getTime() > removal.itemsUntil.getTime()) {
    throw new RefusedError("GRACE_PERIOD_ENDED");
  }
}

// No company time zone is stored: a date is taken up to today where the day begins first (OQ4-22).
const FURTHEST_ZONE_MS = 14 * 60 * 60 * 1000;

/** Whether `YYYY-MM-DD` text is a day of the calendar: the database has no year 0. */
export function isCalendarDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000")) return false;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day);
}

export function assertDateIncurred(dateIncurred: string, now: Date): void {
  const latest = new Date(now.getTime() + FURTHEST_ZONE_MS).toISOString().slice(0, 10);
  if (dateIncurred > latest) {
    throw new InvalidValueError("dateIncurred", "out_of_range", "The date cannot be in the future.");
  }
}

// "Content" is what the client chose and the server stores. Not `capturedAt`, `offlineQueued`,
// `deviceId`, nor anything the server derives. Both sides of a comparison are written by the same
// function, so their keys are in one order.

type FileFacts = Pick<NewFile, "fileId" | "purpose" | "observationNo" | "contentType" | "byteSize" | "copiedFromFileId">;

const filesContent = (files: readonly FileFacts[]) =>
  files
    // The type and size of a carried file are the source's, which the sender does not state.
    .map((f) =>
      f.copiedFromFileId === null
        ? [f.fileId, f.purpose, f.observationNo, f.contentType, f.byteSize, null]
        : [f.fileId, f.purpose, f.observationNo, null, null, f.copiedFromFileId],
    )
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

export interface ReportFacts {
  readonly jobId: string;
  readonly shiftId: string | null;
  readonly rejectedSubmissionRef: string | null;
  readonly workSummary: string;
  readonly stockLines: readonly Omit<StockLine, "unit">[];
  readonly equipmentLines: readonly EquipmentLine[];
  readonly observations: readonly Observation[];
  readonly files: readonly FileFacts[];
}

export const reportFingerprint = (r: ReportFacts): string =>
  JSON.stringify([
    r.jobId,
    r.shiftId,
    r.rejectedSubmissionRef,
    r.workSummary,
    r.stockLines.map((l) => [l.stockItemId, l.quantity, l.notes]),
    r.equipmentLines.map((l) => [l.assetId, l.durationMinutes, l.notes]),
    r.observations.map((o) => [o.observationType, o.description]),
    filesContent(r.files),
  ]);

export interface ExpenseFacts extends Omit<ExpenseContent, "assignmentRemovedAt"> {
  readonly jobId: string;
  readonly rejectedSubmissionRef: string | null;
  readonly files: readonly FileFacts[];
}

export const expenseFingerprint = (e: ExpenseFacts): string =>
  JSON.stringify([
    e.jobId,
    e.rejectedSubmissionRef,
    e.amount,
    e.currency,
    e.category,
    e.dateIncurred,
    e.description,
    e.billableToClient,
    e.sourceIssueId,
    filesContent(e.files),
  ]);

export type IssueFacts = Pick<
  NewIssue,
  "jobId" | "issueType" | "severity" | "title" | "description" | "costRequest"
> & { readonly files: readonly FileFacts[] };

export const issueFingerprint = (i: IssueFacts): string =>
  JSON.stringify([i.jobId, i.issueType, i.severity, i.title, i.description, i.costRequest, filesContent(i.files)]);

/** The codes of a refusal that name one job (§4.15). */
export const isJobLimit = (code: LimitCode): boolean => code.startsWith("job_");
