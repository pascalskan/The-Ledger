import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusalError, type RefusalCode } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place.

// A null message is the refusal's own: asking and deciding are told apart.
const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string | null]>> = {
  OWN_RECORD: [403, null],
  ID_IN_USE: [409, "That id is already in use."],
  CORRECTION_PENDING: [409, "A correction of this record is already waiting."],
  // Said by the thrower: an export is of many records.
  RECORD_CHANGED: [409, null],
  ALREADY_DECIDED: [409, "This request has already been decided."],
  OVERLAP_NOT_CONFIRMED: [409, "Confirm the hours that overlap these."],
  COST_NOT_CONFIRMED: [409, "Confirm the costs that match this one."],
  NOTHING_TO_EXPORT: [409, "There is nothing to export up to that date."],
  ALREADY_VOIDED: [422, "This record is already voided."],
  BILLABLE_OUT_OF_RANGE: [422, "Billable time cannot be more than the time worked."],
};

/** A value the domain refused came from the caller; anything else passes unchanged. */
export function toRouteError(error: unknown): unknown {
  if (error instanceof InvalidValueError) return new ValidationError(undefined, { [error.field]: [error.message] });
  if (!(error instanceof RefusalError)) return error;
  const [status, message] = REFUSALS[error.code];
  return new AppError(error.code, status, message ?? error.message, error.details);
}
