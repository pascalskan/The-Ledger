import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import { IdentityValueError, InvalidValueError, RefusedError, type RefusalCode } from "../application/refusals";

// The portal's refusals as the errors of §6.3, in this one place.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string, code?: string]>> = {
  CLIENT_HAS_ACCOUNT: [409, "This client already has a portal account."],
  ADDRESS_IN_USE: [409, "That e-mail address cannot be used."],
  ACCOUNT_DEACTIVATED: [409, "This portal account is deactivated."],
  STEP_NOT_ALLOWED: [409, "This cannot be done at this stage."],
  CLIENT_INACTIVE: [422, "This client is inactive, so no link can be sent."],
  TOO_MANY_ATTEMPTS: [429, "Too many links have been requested for this address. Try again later."],
  ADDRESS_CHANGE_OVER_LIMIT: [
    429,
    "Too many links have been requested for that address, so nothing was changed. Try again later.",
    "TOO_MANY_ATTEMPTS",
  ],
  PASSWORD_CLEARED_NO_LINK: [
    429,
    "The password was cleared and the account signed out, but no link could be requested yet. Send a link later.",
    "TOO_MANY_ATTEMPTS",
  ],
  // Requests (M3).
  ID_IN_USE: [409, "That id has already been used."],
  ALREADY_LINKED: [409, "A job is already linked."],
  EMERGENCY_UNAVAILABLE: [422, "Emergency requests are not available. Contact the company directly."],
  RATE_LIMITED: [429, "Too many requests have been made. Please try again later."],
  // Documents (M4a).
  CONTENT_CHANGED: [409, "This report has been corrected since you looked at it. Look again."],
  NOT_SHAREABLE: [422, "This cannot be shared with the client."],
  SIGN_IN_BLOCKED: [429, "Too many attempts. Try again later.", "TOO_MANY_ATTEMPTS"],
  // Identity's sentences, so that both surfaces say the same.
  INVALID_CREDENTIALS: [401, "The e-mail address or password is not correct."],
  UNAUTHENTICATED: [401, "Your session has ended. Sign in again."],
  REFRESH_SUPERSEDED: [409, "This request was overtaken. Try again."],
  INVALID_LINK: [400, "This link is not valid or has expired."],
  TENANT_SUSPENDED: [403, "This account is suspended."],
  TENANT_TERMINATED: [403, "This account has been closed."],
};

/** Sets `Retry-After` on the answers that carry one. Anything unknown passes unchanged. */
export function toHttpError(error: unknown, res: Pick<Response, "setHeader">): unknown {
  if (error instanceof RefusedError) {
    const [status, message, code = error.code] = REFUSALS[error.code];
    if (error.retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(error.retryAfterSeconds));
    return new AppError(code, status, message);
  }
  if (error instanceof InvalidValueError || error instanceof IdentityValueError) {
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
      next(toHttpError(error, res));
    }
  };
