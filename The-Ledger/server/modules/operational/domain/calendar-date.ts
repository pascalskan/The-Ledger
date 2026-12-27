import { InvalidValueError, type FieldName } from "./errors";

// Job dates are calendar days (`date` columns), held as `YYYY-MM-DD` text, so that text order is date
// order. Arithmetic is in whole UTC days; "today" is the date in Europe/London (§4.12).

declare const dateBrand: unique symbol;
export type CalendarDate = string & { readonly [dateBrand]: "date" };

export const COMPANY_TIME_ZONE = "Europe/London";

/** A job's range counts both ends (§3.6). */
export const JOB_RANGE_MAX_DAYS = 1096;

const DAY_MS = 86_400_000;
const PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Midnight UTC of a day, as days since 1970. `setUTCFullYear` keeps years below 100 as written. */
function toDayNumber(year: number, month: number, day: number): number {
  const time = new Date(0);
  time.setUTCFullYear(year, month - 1, day);
  return time.getTime() / DAY_MS;
}

function fromDayNumber(days: number): CalendarDate {
  return new Date(days * DAY_MS).toISOString().slice(0, 10) as CalendarDate;
}

const FIRST_DAY = toDayNumber(1, 1, 1);
const LAST_DAY = toDayNumber(9999, 12, 31);

export function parseCalendarDate(field: FieldName, raw: unknown): CalendarDate {
  const match = typeof raw === "string" ? PATTERN.exec(raw) : null;
  if (match) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    // A day that does not exist, 30 February say, comes back as another date.
    if (year >= 1 && fromDayNumber(toDayNumber(year, month, day)) === raw) return raw as CalendarDate;
  }
  throw new InvalidValueError(field, "format", "Enter a date as YYYY-MM-DD.");
}

function dayNumber(date: CalendarDate): number {
  return toDayNumber(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)));
}

/** Kept within the years 0001 to 9999. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  return fromDayNumber(Math.min(LAST_DAY, Math.max(FIRST_DAY, dayNumber(date) + days)));
}

/** How many days from `from` to `to`, both counted. Zero or less when `to` is before `from`. */
export function daysCovered(from: CalendarDate, to: CalendarDate): number {
  return dayNumber(to) - dayNumber(from) + 1;
}

const LONDON = new Intl.DateTimeFormat("en-GB", {
  timeZone: COMPANY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The date in the company's time zone at a moment. */
export function companyDate(moment: Date): CalendarDate {
  const parts = LONDON.formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}` as CalendarDate;
}

/** A job with no end date is a one-day job. */
export interface DateRange {
  readonly start: CalendarDate;
  readonly end: CalendarDate | null;
}

export const lastDay = (range: DateRange): CalendarDate => range.end ?? range.start;

/** The end is not before the start, and the range is at most 1,096 days (§3.6). */
export function parseJobDates(start: unknown, end: unknown): DateRange {
  const from = parseCalendarDate("scheduledDate", start);
  if (end === null || end === undefined) return { start: from, end: null };
  const to = parseCalendarDate("scheduledEndDate", end);
  const days = daysCovered(from, to);
  if (days < 1) {
    throw new InvalidValueError("scheduledEndDate", "out_of_range", "The end date is before the start date.");
  }
  if (days > JOB_RANGE_MAX_DAYS) {
    throw new InvalidValueError("scheduledEndDate", "out_of_range", "A job may cover at most 1,096 days.");
  }
  return { start: from, end: to };
}

export function sharesADay(a: DateRange, b: DateRange): boolean {
  return a.start <= lastDay(b) && b.start <= lastDay(a);
}
