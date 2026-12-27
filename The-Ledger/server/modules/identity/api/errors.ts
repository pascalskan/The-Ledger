import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import {
  InvalidValueError,
  LastActiveCeoError,
  NotArchivedError,
  NotInvitedError,
  OperatorOnlyError,
  RefusedError,
  UserDeactivatedError,
  type RefusalCode,
} from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place.

/** `CEO_EXISTS` is the script's alone. */
const REFUSALS: Readonly<Record<Exclude<RefusalCode, "CEO_EXISTS">, readonly [status: number, message: string]>> = {
  INVALID_CREDENTIALS: [401, "The e-mail address or password is not correct."],
  TOO_MANY_ATTEMPTS: [429, "Too many attempts. Try again later."],
  TENANT_SUSPENDED: [403, "This account is suspended."],
  TENANT_TERMINATED: [403, "This account has been closed."],
  EMAIL_NOT_SET_UP: [503, "Sign-in codes cannot be sent yet, so site workers cannot sign in."],
  EMAIL_CODE_WAIT: [
    429,
    "Please wait before asking for another code. A code already sent works for 10 minutes, in the screen where you " +
      "asked for it. If you did not ask for these, someone else may know your password.",
  ],
  EMAIL_UNAVAILABLE: [
    503,
    "We could not send your sign-in code. Wait a minute and try again. A code that arrives from this attempt will not work.",
  ],
  INVALID_CHALLENGE: [401, "Sign in again."],
  CODE_EXPIRED: [403, "That code has expired. Ask for a new one."],
  CODE_INCORRECT: [403, "That code is not right. Wait for a new code and try again."],
  CODE_REQUIRED: [403, "Enter a code from your authenticator app."],
  PASSWORD_REQUIRED: [403, "Enter your password to continue."],
  PASSWORD_INCORRECT: [403, "That password is not correct."],
  RECOVERY_WAIT: [
    403,
    "You recently replaced your authenticator using a recovery code. This action is not allowed for 24 hours.",
  ],
  TWO_FACTOR_LOCKED: [429, "Too many wrong codes. Use a recovery code, or ask for two-factor sign-in to be reset."],
  UNAUTHENTICATED: [401, "Your session has ended. Sign in again."],
  REFRESH_SUPERSEDED: [409, "This request was overtaken. Try again."],
  INVALID_LINK: [400, "This link is not valid or has expired."],
  ADDRESS_IN_USE: [409, "That e-mail address cannot be used."],
  ADDRESS_ARCHIVED: [409, "That address belongs to an archived account. Reactivate that account instead."],
  INVITATION_LIMIT: [429, "Too many links have been requested for this address. Try again later."],
  ACCOUNT_LIMIT: [429, "Too many accounts have been created today. Try again later."],
};

/** The sentences for a code that was e-mailed (§6.4). */
const EMAILED: Partial<Record<RefusalCode, string>> = {
  CODE_INCORRECT: "That code is not right. Check the e-mail, or ask for a new code.",
  TOO_MANY_ATTEMPTS:
    "Too many wrong codes. Try again later. If that was not you, someone else may know your password: use Forgot " +
    "password on the sign-in page.",
};

/** The fields a domain value may be refused for in a request; any other is a fault of ours. */
const FIELDS: ReadonlySet<string> = new Set(["displayName", "email", "password", "role"]);

const CONFLICTS = [
  [LastActiveCeoError, "LAST_ACTIVE_CEO", 409],
  [UserDeactivatedError, "USER_DEACTIVATED", 409],
  [NotArchivedError, "NOT_ARCHIVED", 409],
  [NotInvitedError, "NOT_INVITED", 409],
  [OperatorOnlyError, "OPERATOR_ONLY", 403],
] as const;

/** Sets `Retry-After` on the answers that carry one. Anything unknown passes unchanged. */
export function toHttpError(error: unknown, res: Pick<Response, "setHeader">): unknown {
  if (error instanceof RefusedError) {
    if (error.code === "CEO_EXISTS") return error;
    const [status, message] = REFUSALS[error.code];
    if (error.retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(error.retryAfterSeconds));
    const details = error.code === "ADDRESS_ARCHIVED" ? { userId: error.userId } : undefined;
    return new AppError(error.code, status, (error.emailCode && EMAILED[error.code]) || message, details);
  }
  if (error instanceof InvalidValueError && FIELDS.has(error.field)) {
    return new ValidationError(undefined, { [error.field]: [error.message] });
  }
  for (const [type, code, status] of CONFLICTS) {
    if (error instanceof type) return new AppError(code, status, error.message);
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
