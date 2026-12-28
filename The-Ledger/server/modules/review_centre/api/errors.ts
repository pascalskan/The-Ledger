import { AppError } from "../../../platform";
import { RefusedError, type RefusalCode } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place. An implementation of a port is
// wrapped in it: its caller is another module, which would answer 500 for them.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string]>> = {
  FORBIDDEN: [403, "You do not have permission to do that."],
  NOT_FOUND: [404, "The requested resource was not found."],
  OWN_SUBMISSION: [403, "You cannot review your own submission."],
  CEO_REQUIRED: [403, "Only the CEO can decide this."],
  ALREADY_DECIDED: [409, "This has already been decided."],
  REVIEW_STARTED: [409, "Review has started, so it cannot be withdrawn."],
  OPEN_REQUIRED: [409, "Open it before approving."],
  INVALID_TRANSITION: [422, "This cannot be done in its current state."],
  REASON_REQUIRED: [422, "Give a reason."],
  JOB_NOT_OPEN: [422, "The job is not open."],
};

/**
 * Anything else passes unchanged: an `AppError`, a database error, and a value the domain refused
 * that came from the server's own facts, which is a fault of ours.
 */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof RefusedError)) return error;
  const [status, message] = REFUSALS[error.code];
  return new AppError(error.code, status, message);
}

export const asPort =
  <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await work(...args);
    } catch (error) {
      throw toHttpError(error);
    }
  };
