import { describe, expect, it } from "vitest";
import { AppError } from "../../../platform";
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
import { toHttpError } from "./errors";

// Every row of the map of §6.4, without a database.

/** What an error becomes, with the headers it set on the way. */
function mapped(error: unknown) {
  const headers: Record<string, unknown> = {};
  const answer = toHttpError(error, {
    setHeader(name: string, value: unknown) {
      headers[name] = value;
      return this as never;
    },
  });
  if (!(answer instanceof AppError)) return { passed: answer, headers };
  const { status, code, safeMessage: message, details } = answer;
  return { status, code, message, details, headers };
}

const ROWS: Record<Exclude<RefusalCode, "CEO_EXISTS">, readonly [number, string]> = {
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

describe("the map of refusals (§6.4)", () => {
  it.each(Object.entries(ROWS))("answers %s", (code, [status, message]) => {
    const userId = "5f0c0a52-0000-4000-8000-000000000000";
    const details = code === "ADDRESS_ARCHIVED" ? { userId } : undefined;
    const error = new RefusedError(code as RefusalCode, { userId });
    expect(mapped(error)).toEqual({ status, code, message, details, headers: {} });
    const timed = new RefusedError(code as RefusalCode, { retryAfterSeconds: 61 });
    expect(mapped(timed).headers).toEqual({ "Retry-After": "61" });
  });

  it("has sentences of its own for an e-mailed code, and only for the two", () => {
    const of = (code: RefusalCode) => mapped(new RefusedError(code, { emailCode: true })).message;
    expect(of("CODE_INCORRECT")).toBe("That code is not right. Check the e-mail, or ask for a new code.");
    expect(of("TOO_MANY_ATTEMPTS")).toBe(
      "Too many wrong codes. Try again later. If that was not you, someone else may know your password: use Forgot " +
        "password on the sign-in page.",
    );
    expect(of("CODE_EXPIRED")).toBe(ROWS.CODE_EXPIRED[1]);
  });

  it.each([
    [new LastActiveCeoError(), 409, "LAST_ACTIVE_CEO", "A company must keep at least one active CEO."],
    [new UserDeactivatedError(), 409, "USER_DEACTIVATED", "This account is archived."],
    [new NotArchivedError(), 409, "NOT_ARCHIVED", "This account is not archived."],
    [new NotInvitedError(), 409, "NOT_INVITED", "This user is not waiting for an invitation."],
    [new OperatorOnlyError(), 403, "OPERATOR_ONLY", "A CEO's two-factor sign-in is reset by the system operator."],
  ])("answers the domain's %o", (error, status, code, message) => {
    expect(mapped(error)).toEqual({ status, code, message, details: undefined, headers: {} });
  });

  it("names a refused request field, and passes every other fault on unchanged", () => {
    expect(mapped(new InvalidValueError("email", "format", "Enter a valid email address."))).toMatchObject({
      status: 400,
      details: { email: ["Enter a valid email address."] },
    });
    for (const fault of [
      new InvalidValueError("token", "format", "A token needs 32 random bytes."),
      new RefusedError("CEO_EXISTS"),
      new Error("anything"),
    ]) {
      expect(mapped(fault).passed).toBe(fault);
    }
  });
});
