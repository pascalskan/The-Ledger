import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, SiteArchivedError, type RefusalCode } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string]>> = {
  ID_IN_USE: [409, "That id is already in use."],
  PROFILE_EXISTS: [409, "This person already has a profile. Change its classification or rate instead."],
  OWN_PAY: [403, "You cannot change your own pay."],
  NOT_ELIGIBLE: [422, "That person or client cannot be used for this."],
  INVALID_TRANSITION: [422, "This cannot be done in its current state."],
};

/** The fields a domain value may be refused for in a request; any other is a fault of ours. */
const FIELDS: ReadonlySet<string> = new Set([
  "accessNotes",
  "address.city",
  "address.country",
  "address.postcode",
  "address.street",
  "assignedPmId",
  "billingAddress",
  "classification",
  "clientId",
  "contactId",
  "email",
  "kind",
  "latitude",
  "longitude",
  "name",
  "paymentTermsDays",
  "phone",
  "profileLabel",
  "rate",
  "role",
  "siteId",
  "siteType",
  "status",
  "userId",
]);

/** Anything else, an `AppError` of the platform's or a port's included, passes unchanged. */
export function toHttpError(error: unknown): unknown {
  if (error instanceof RefusedError) {
    const [status, message] = REFUSALS[error.code];
    return new AppError(error.code, status, message);
  }
  if (error instanceof SiteArchivedError) return new AppError("SITE_ARCHIVED", 422, error.message);
  if (error instanceof InvalidValueError && FIELDS.has(error.field)) {
    return new ValidationError(undefined, { [error.field]: [error.message] });
  }
  return error;
}

/** A route's handler, with every refusal mapped. */
export const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      next(toHttpError(error));
    }
  };
