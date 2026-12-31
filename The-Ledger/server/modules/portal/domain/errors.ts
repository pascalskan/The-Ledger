// The refusals of the portal (Phase 6a spec §6.3). The API layer gives each its status and
// message. Messages are fixed British English and never hold the refused value.

export type RefusalCode =
  | "CLIENT_HAS_ACCOUNT"
  | "ADDRESS_IN_USE"
  | "ACCOUNT_DEACTIVATED"
  | "STEP_NOT_ALLOWED"
  | "CLIENT_INACTIVE"
  | "TOO_MANY_ATTEMPTS"
  /** A reset over the link limit: the access ended all the same. */
  | "PASSWORD_CLEARED_NO_LINK"
  | "ADDRESS_CHANGE_OVER_LIMIT"
  // Requests (M3).
  | "ID_IN_USE"
  | "ALREADY_LINKED"
  | "EMERGENCY_UNAVAILABLE"
  | "RATE_LIMITED"
  // Documents (M4a).
  | "CONTENT_CHANGED"
  | "NOT_SHAREABLE"
  /** The sign-in count's refusal: the code of `TOO_MANY_ATTEMPTS`, with its own sentence. */
  | "SIGN_IN_BLOCKED"
  | "INVALID_CREDENTIALS"
  | "UNAUTHENTICATED"
  | "REFRESH_SUPERSEDED"
  | "INVALID_LINK"
  | "TENANT_SUSPENDED"
  | "TENANT_TERMINATED";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  readonly retryAfterSeconds: number | undefined;
  constructor(
    readonly code: RefusalCode,
    detail: { readonly retryAfterSeconds?: number } = {},
  ) {
    super(code);
    this.retryAfterSeconds = detail.retryAfterSeconds;
  }
}

export class InvalidValueError extends Error {
  override readonly name = "InvalidValueError";
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}
