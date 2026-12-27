import { addDays, daysCovered, JOB_RANGE_MAX_DAYS, parseCalendarDate, sharesADay, type CalendarDate, type DateRange } from "./calendar-date";
import { InvalidValueError } from "./errors";
import { isOverdue, type JobStatus } from "./job";

// The schedule's window (§4.5, §4.12, §6): a view over jobs, not a table. `/schedule` and
// `/workers/me/jobs` share it. `today` is `companyDate` of the request's moment.

export const SCHEDULE_STATUSES = ["scheduled", "active", "pending_closure"] as const satisfies readonly JobStatus[];

/** Both ends counted, as a job's range is. */
export const SCHEDULE_MAX_DAYS = 62;

export interface ScheduleWindow {
  readonly from: CalendarDate;
  readonly to: CalendarDate;
}

export function parseScheduleWindow(from: unknown, to: unknown): ScheduleWindow {
  const window = { from: parseCalendarDate("from", from), to: parseCalendarDate("to", to) };
  const days = daysCovered(window.from, window.to);
  if (days < 1) throw new InvalidValueError("to", "out_of_range", "The end date is before the start date.");
  if (days > SCHEDULE_MAX_DAYS) {
    throw new InvalidValueError("to", "out_of_range", "Choose at most 62 days.");
  }
  return window;
}

const holdsToday = (window: ScheduleWindow, today: CalendarDate): boolean =>
  window.from <= today && today <= window.to;

/**
 * Whether a job belongs in the window: it is shown for its status and either its dates share a day
 * with the window, or the window holds today and it is overdue. One entry per job.
 */
export function isInSchedule(
  job: { readonly status: JobStatus; readonly dates: DateRange },
  window: ScheduleWindow,
  today: CalendarDate,
): boolean {
  if (!(SCHEDULE_STATUSES as readonly JobStatus[]).includes(job.status)) return false;
  if (sharesADay(job.dates, { start: window.from, end: window.to })) return true;
  return holdsToday(window, today) && isOverdue(job.status, job.dates, today);
}

/**
 * What the two branches of the query need (§4.5): jobs that start in `[startsFrom, startsTo]` and end
 * on or after `endsFrom`; and, `withOverdue`, every overdue job, those ending before `today`.
 */
export interface ScheduleBounds {
  readonly startsFrom: CalendarDate;
  readonly startsTo: CalendarDate;
  readonly endsFrom: CalendarDate;
  readonly today: CalendarDate;
  readonly withOverdue: boolean;
}

export function scheduleBounds(window: ScheduleWindow, today: CalendarDate): ScheduleBounds {
  return {
    // No job is longer than 1,096 days, so none that starts earlier reaches the window.
    startsFrom: addDays(window.from, -(JOB_RANGE_MAX_DAYS - 1)),
    startsTo: window.to,
    endsFrom: window.from,
    today,
    withOverdue: holdsToday(window, today),
  };
}
