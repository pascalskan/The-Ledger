// The refusals of §6.4 that the domain raises for jobs, assignment, the schedule, special rates,
// requests and shifts (`errors.ts` holds the value and site refusals). The API layer maps the code to its
// status. Messages are fixed British English and never hold a refused value or an amount.

const MESSAGES = {
  FORBIDDEN: "You are not allowed to do this.",
  OWN_PAY: "Nobody may act on their own pay. Ask someone else to do this.",
  NOT_FOUND: "Not found.",
  ID_IN_USE: "This id is already in use.",
  INVALID_TRANSITION: "The job's status does not allow this.",
  JOB_NOT_OPEN: "This job is closed or cancelled.",
  NOT_ASSIGNED: "This worker is not assigned to the job.",
  NOT_ELIGIBLE: "This person or client cannot be chosen.",
  SITE_NOT_ACTIVE: "A job can only be opened at an active site.",
  SHIFT_IN_PROGRESS: "A shift is still in progress.",
  PENDING_SUBMISSIONS: "Items are still waiting for review.",
  REASON_REQUIRED: "Give a reason.",
  NO_ASSIGNED_WORKER: "Assign a worker first.",
  LAST_WORKER: "A scheduled job keeps at least one worker.",
  UNRESOLVED_LOSSES: "Cancelling would lose work that has not been acknowledged.",
  SCHEDULING_CONFLICT: "A worker is already booked on another job on these dates.",
  REQUEST_PENDING: "A request of yours is already waiting.",
  REQUEST_NOT_PENDING: "This request has already been decided.",
  REQUEST_BLOCKED: "This request can no longer be approved.",
  RATE_CHANGED: "The rate has changed since you looked. Check it and try again.",
  REQUEST_NOT_NEEDED: "You can cancel this job yourself.",
  REQUEST_LIMIT: "Too many requests. Try again later.",
  SHIFT_LIMIT: "Too many shift records. Try again later.",
  SHIFT_KEY_REUSED: "This shift id is already used by another record.",
  SHIFT_ALREADY_OPEN: "A shift is already in progress.",
  SHIFT_ALREADY_ENDED: "This shift has already ended.",
  TIME_IN_FUTURE: "The time is in the future. Check the clock on the device.",
  INVALID_INTERVAL: "The end must be after the start, and the break shorter than the shift.",
  ALREADY_DECIDED: "These hours have already been decided.",
} as const;

export type RefusalCode = keyof typeof MESSAGES;

export class RefusalError extends Error {
  override readonly name = "RefusalError";
  /** `details` is what §6.4 lists for the code, and nothing else. */
  constructor(
    readonly code: RefusalCode,
    readonly details?: unknown,
  ) {
    super(MESSAGES[code]);
  }
}
