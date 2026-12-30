import { InvalidValueError, type FieldName } from "./errors";

// The module's value objects (§4.1, §4.2): its lists of codes, copied from the frozen domains, and the
// two kinds of date. Dates are UK dates (§4.9).

export const RECORD_TYPES = [
  "timesheet_entry",
  "expense_entry",
  "inventory_mutation",
  "equipment_usage_record",
  "invoice_line_item",
] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const RECORD_STATUSES = ["normalized", "voided", "adjusted"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const CORRECTION_KINDS = ["void", "adjustment"] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];

export const REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const EXPENSE_CATEGORIES = [
  "travel",
  "accommodation",
  "materials",
  "tools_equipment",
  "subcontractor",
  "meals_subsistence",
  "communication",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const COST_MODELS = ["per_hour", "per_use"] as const;
export type CostModel = (typeof COST_MODELS)[number];

/** A worker's two classifications. A subcontractor is an expense category, never a worker. */
export const CLASSIFICATIONS = ["employee", "contractor"] as const;
export const RATE_SOURCES = ["worker_profile", "job_assignment_override"] as const;
/** The only one until D-07. */
export const INCLUSION_STATUSES = ["pending_inclusion"] as const;

/** The status says what the latest correction did (§4.1). */
export const statusAfter = (kind: CorrectionKind): RecordStatus => (kind === "void" ? "voided" : "adjusted");

/** A voided record is already zero: only an adjustment, which puts it back, applies to it (§4.1). */
export const canVoid = (status: RecordStatus): boolean => status !== "voided";

/** A calendar date as `YYYY-MM-DD` that exists. */
export function parseDate(field: FieldName, raw: unknown): string {
  const match = typeof raw === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  if (match !== null) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const at = new Date(Date.UTC(year, month - 1, day));
    if (year >= 1 && at.getUTCMonth() === month - 1 && at.getUTCDate() === day) return match[0];
  }
  throw new InvalidValueError(field, "format", "Enter a date as YYYY-MM-DD.");
}

const londonDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The date in the UK at an instant: a shift's work date is that of its start (§4.9). */
export function workDate(instant: Date): string {
  const parts = Object.fromEntries(londonDate.formatToParts(instant).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The latest date a cost may be dated: today at UTC+14, as Phase 4 takes it (§4.7). */
export const latestExpenseDate = (now: Date): string =>
  new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);

/** The two dates of an export (§4.9): the end not before the start, nor after today in the UK. */
export interface Period {
  readonly start: string;
  readonly end: string;
}

export function parsePeriod(periodStart: unknown, periodEnd: unknown, now: Date): Period {
  const start = parseDate("periodStart", periodStart);
  const end = parseDate("periodEnd", periodEnd);
  if (end < start) throw new InvalidValueError("periodEnd", "out_of_range", "The period ends before it starts.");
  if (end > workDate(now)) throw new InvalidValueError("periodEnd", "out_of_range", "The period ends in the future.");
  return { start, end };
}
