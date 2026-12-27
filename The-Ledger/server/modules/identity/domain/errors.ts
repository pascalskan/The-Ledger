// The refusals the domain raises (Phase 2 spec §4). The API layer and the script map them to the
// codes of §6.4. Messages are fixed British English and never hold the refused value.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_short"
  | "too_long"
  | "forbidden_characters"
  | "format";

export class InvalidValueError extends Error {
  override readonly name = "InvalidValueError";
  constructor(
    readonly field: string,
    readonly rule: InvalidValueRule,
    message: string,
  ) {
    super(message);
  }
}

export class LastActiveCeoError extends Error {
  override readonly name = "LastActiveCeoError";
  constructor() {
    super("A company must keep at least one active CEO.");
  }
}

export class UserDeactivatedError extends Error {
  override readonly name = "UserDeactivatedError";
  constructor() {
    super("This account is archived.");
  }
}

export class NotArchivedError extends Error {
  override readonly name = "NotArchivedError";
  constructor() {
    super("This account is not archived.");
  }
}

export class NotInvitedError extends Error {
  override readonly name = "NotInvitedError";
  constructor() {
    super("This user is not waiting for an invitation.");
  }
}

export class OperatorOnlyError extends Error {
  override readonly name = "OperatorOnlyError";
  constructor() {
    super("A CEO's two-factor sign-in is reset by the system operator.");
  }
}

export class NotACeoError extends Error {
  override readonly name = "NotACeoError";
  constructor() {
    super("That user is not a CEO.");
  }
}

/** The codes of §6.4 that a use case answers with. The API gives each its status and message. */
export type RefusalCode =
  | "INVALID_CREDENTIALS"
  | "TOO_MANY_ATTEMPTS"
  | "TENANT_SUSPENDED"
  | "TENANT_TERMINATED"
  | "EMAIL_NOT_SET_UP"
  | "EMAIL_CODE_WAIT"
  | "EMAIL_UNAVAILABLE"
  | "INVALID_CHALLENGE"
  | "CODE_EXPIRED"
  | "CODE_INCORRECT"
  | "CODE_REQUIRED"
  | "PASSWORD_REQUIRED"
  | "PASSWORD_INCORRECT"
  | "RECOVERY_WAIT"
  | "TWO_FACTOR_LOCKED"
  | "UNAUTHENTICATED"
  | "REFRESH_SUPERSEDED"
  | "INVALID_LINK"
  | "ADDRESS_IN_USE"
  | "ADDRESS_ARCHIVED"
  | "INVITATION_LIMIT"
  | "ACCOUNT_LIMIT"
  | "CEO_EXISTS";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  readonly retryAfterSeconds: number | undefined;
  /** The refusal is about an e-mailed code, which has its own sentences. */
  readonly emailCode: boolean;
  /** The archived account that holds an address, for `ADDRESS_ARCHIVED` only. */
  readonly userId: string | undefined;
  constructor(
    readonly code: RefusalCode,
    detail: { readonly retryAfterSeconds?: number; readonly emailCode?: boolean; readonly userId?: string } = {},
  ) {
    super(code);
    this.retryAfterSeconds = detail.retryAfterSeconds;
    this.emailCode = detail.emailCode ?? false;
    this.userId = detail.userId;
  }
}
