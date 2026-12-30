import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, type FieldName, type RefusalCode } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place. An implementation of a port is
// wrapped in `asPort`: its caller is another module, which would answer 500 for them.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string]>> = {
  SUBMISSION_LIMIT_REACHED: [429, "Too many items from this account. Try again later."],
  FORBIDDEN: [403, "You do not have permission to do that."],
  NOT_FOUND: [404, "The requested resource was not found."],
  OWN_SUBMISSION: [403, "You cannot review your own submission."],
  CEO_REQUIRED: [403, "Only the CEO can decide this."],
  SHIFT_NOT_FOUND: [404, "That shift was not found."],
  ISSUE_NOT_FOUND: [404, "That problem report was not found."],
  SUBMISSION_KEY_REUSED: [409, "That id has already been used for something else."],
  FILE_ID_IN_USE: [409, "That file id has already been used."],
  OVERLAP_NOT_CONFIRMED: [409, "These hours overlap other hours. Check and confirm them."],
  TIMESHEET_EXISTS: [409, "There is already a timesheet for this shift."],
  REPORT_EXISTS: [409, "There is already a report for this shift."],
  CORRECTION_EXISTS: [409, "This has already been corrected."],
  ALREADY_DECIDED: [409, "This has already been decided."],
  REVIEW_STARTED: [409, "Review has started, so it cannot be withdrawn."],
  UNFINISHED_ITEMS: [409, "There are unfinished items that have not been confirmed."],
  CORRECT_THE_RECORD: [409, "This has become a money record. Correct the record instead."],
  CONTENT_CHANGED: [409, "This has changed since you opened it. Check it again."],
  OPEN_REQUIRED: [409, "Open it before approving."],
  ISSUE_UNACKNOWLEDGED: [422, "A safety or critical problem on this job has not been acknowledged."],
  GRACE_PERIOD_ENDED: [422, "The time for sending this has passed. Speak to your manager."],
  HOURS_ABOVE_LIMIT: [422, "That is more time than can be sent for this shift."],
  JOB_NOT_OPEN: [422, "This job is closed or cancelled."],
  JOB_NOT_ACTIVE: [422, "This job has not started."],
  SHIFT_NOT_ENDED: [422, "That shift has not ended."],
  CORRECTION_REQUIRED: [422, "Send this as a correction of the rejected one."],
  CORRECTION_NOT_ALLOWED: [422, "This cannot be corrected."],
  USAGE_NOT_AVAILABLE: [422, "One of the stock items or assets is not known."],
  RECEIPT_REASON_REQUIRED: [422, "Say why there is no receipt."],
  REASON_REQUIRED: [422, "Give a reason."],
  BILLABLE_OUT_OF_RANGE: [422, "Billable time cannot be more than the time worked."],
  LOCATION_NOT_AVAILABLE: [422, "Choose a stock location that can be used."],
  LOCATION_NOT_ALLOWED: [422, "That store is another manager's. Choose another location."],
  INVALID_TRANSITION: [422, "This cannot be done in its current state."],
  SHIFT_IN_PROGRESS: [422, "A shift is still in progress."],
  UPLOAD_CLOSED: [422, "Files can no longer be added to this."],
  UPLOAD_MISSING: [422, "The file has not arrived."],
  UPLOAD_MISMATCH: [422, "The file is not what was declared."],
  APPROVAL_UNAVAILABLE: [503, "Approval is not available yet."],
  FILES_UNAVAILABLE: [503, "Files are not available. Try again later."],
};

/** Every field a domain value may be refused for: the type makes a name left out fail to compile. */
const FIELDS: Readonly<Record<FieldName, true>> = {
  amount: true,
  category: true,
  changes: true,
  currency: true,
  issueStatus: true,
  issueType: true,
  observationType: true,
  reason: true,
  receiptOverrideReason: true,
  billableAdjustmentReason: true,
  resolutionNote: true,
  severity: true,
  submissionType: true,
  workedSeconds: true,
  breakMinutes: true,
  dateIncurred: true,
  description: true,
  deviceId: true,
  notes: true,
  quantity: true,
  title: true,
  workSummary: true,
};

/**
 * Anything else passes unchanged: an `AppError`, a database error, and a value the domain refused
 * that came from the server's own facts, which is a fault of ours.
 */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof RefusedError)) return error;
  const [status, message] = REFUSALS[error.code];
  return new AppError(error.code, status, message, error.details);
}

/** For a route, where a value the domain refuses is what the caller sent. */
export function toRouteError(error: unknown): unknown {
  if (error instanceof InvalidValueError && Object.hasOwn(FIELDS, error.field)) {
    return new ValidationError(undefined, { [error.field]: [error.message] });
  }
  return toHttpError(error);
}

export const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      // The limits' refusals say when to try again; the platform sets the header for none of them (§4.15).
      const wait = error instanceof RefusedError ? error.details?.retryAfterSeconds : undefined;
      if (typeof wait === "number") res.setHeader("Retry-After", String(wait));
      next(toRouteError(error));
    }
  };

export const asPort =
  <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await work(...args);
    } catch (error) {
      throw toHttpError(error);
    }
  };
