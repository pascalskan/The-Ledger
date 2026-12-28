import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, SiteArchivedError, type FieldName, type RefusalCode } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string]>> = {
  ID_IN_USE: [409, "That id is already in use."],
  NOT_ELIGIBLE: [422, "That person or client cannot be used for this."],
  PROFILE_EXISTS: [409, "This person already has a profile. Change its classification or rate instead."],
  OWN_PAY: [403, "You cannot change your own pay."],
  INVALID_TRANSITION: [422, "This cannot be done in its current state."],
  FORBIDDEN: [403, "You do not have permission to do that."],
  NOT_FOUND: [404, "The requested resource was not found."],
  JOB_NOT_OPEN: [422, "This job is closed or cancelled."],
  NOT_ASSIGNED: [422, "This worker is not assigned to the job."],
  SITE_HAS_OPEN_JOBS: [422, "This site still has open jobs."],
  SITE_NOT_ACTIVE: [422, "A job can only be opened at an active site."],
  SHIFT_IN_PROGRESS: [422, "A shift is still in progress."],
  PENDING_SUBMISSIONS: [422, "Items are still waiting for review."],
  ISSUE_UNACKNOWLEDGED: [422, "A safety or critical problem on this job has not been acknowledged."],
  REASON_REQUIRED: [422, "Give a reason."],
  NO_ASSIGNED_WORKER: [422, "Assign a worker first."],
  LAST_WORKER: [422, "A scheduled job keeps at least one worker."],
  UNRESOLVED_LOSSES: [409, "Cancelling would lose work that has not been acknowledged."],
  SCHEDULING_CONFLICT: [409, "A worker is already booked on another job on these dates."],
  REQUEST_PENDING: [409, "A request of yours is already waiting."],
  REQUEST_NOT_PENDING: [409, "This request has already been decided."],
  REQUEST_BLOCKED: [409, "This request can no longer be approved."],
  RATE_CHANGED: [409, "The rate has changed since you looked. Check it and try again."],
  REQUEST_NOT_NEEDED: [422, "You can cancel this job yourself."],
  REQUEST_LIMIT: [429, "Too many requests. Try again later."],
  SHIFT_LIMIT: [429, "Too many shift records. Try again later."],
  SHIFT_KEY_REUSED: [409, "This shift id is already used by another record."],
  SHIFT_ALREADY_OPEN: [409, "A shift is already in progress."],
  SHIFT_ALREADY_ENDED: [409, "This shift has already ended."],
  TIME_IN_FUTURE: [422, "The time is in the future. Check the clock on the device."],
  INVALID_INTERVAL: [422, "The end must be after the start, and the break shorter than the shift."],
  ALREADY_DECIDED: [409, "These hours have already been decided."],
};

/** Every field a domain value may be refused for: the type makes a name left out fail to compile. */
const FIELDS: Readonly<Record<FieldName, true>> = {
  accessNotes: true,
  acknowledged: true,
  acknowledgedLosses: true,
  amount: true,
  "address.city": true,
  "address.country": true,
  "address.postcode": true,
  "address.street": true,
  assignedPmId: true,
  assignmentId: true,
  billingAddress: true,
  breakMinutes: true,
  classification: true,
  clientId: true,
  closureNotes: true,
  completedDate: true,
  confirmedOverlaps: true,
  contactId: true,
  cursor: true,
  deliverableId: true,
  description: true,
  deviceId: true,
  email: true,
  endedAt: true,
  from: true,
  graceDays: true,
  issuedDate: true,
  jobId: true,
  kind: true,
  latitude: true,
  liftId: true,
  longitude: true,
  milestoneId: true,
  name: true,
  normalRateId: true,
  note: true,
  notes: true,
  overrideConflicts: true,
  paymentTermsDays: true,
  phone: true,
  profileLabel: true,
  rate: true,
  reason: true,
  requestId: true,
  role: true,
  scheduledDate: true,
  scheduledEndDate: true,
  shiftId: true,
  siteId: true,
  siteType: true,
  specialRateRowId: true,
  startedAt: true,
  status: true,
  targetDate: true,
  title: true,
  to: true,
  userId: true,
  workerId: true,
};

/** Anything else, an `AppError` of the platform's or a port's included, passes unchanged. */
export function toHttpError(error: unknown): unknown {
  if (error instanceof RefusedError) {
    const [status, message] = REFUSALS[error.code];
    return new AppError(error.code, status, message, error.details);
  }
  if (error instanceof SiteArchivedError) return new AppError("SITE_ARCHIVED", 422, error.message);
  if (error instanceof InvalidValueError && Object.hasOwn(FIELDS, error.field)) {
    return new ValidationError(undefined, { [error.field]: [error.message] });
  }
  return error;
}

/** A port's method, refusing as the platform's errors: its caller is another module's (§4.9). */
export const asPort =
  <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await work(...args);
    } catch (error) {
      throw toHttpError(error);
    }
  };

/** A route's handler, with every refusal mapped. */
export const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      // The limits' refusals say when to try again; the platform sets the header for none of them (§4.6).
      const wait = error instanceof RefusedError ? error.details?.retryAfterSeconds : undefined;
      if (typeof wait === "number") res.setHeader("Retry-After", String(wait));
      next(toHttpError(error));
    }
  };
