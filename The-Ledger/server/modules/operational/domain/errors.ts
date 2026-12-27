// The refusals the domain raises. The API layer maps them to the codes of Phase 3 spec §6.4.
// Messages are fixed British English and never hold the refused value.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_long"
  | "forbidden_characters"
  | "format"
  | "out_of_range";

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

export class SiteArchivedError extends Error {
  override readonly name = "SiteArchivedError";
  constructor() {
    super("This site is archived and cannot be changed.");
  }
}

/** The other refusals of §6.4 that this module decides, by their codes. */
export type RefusalCode = "ID_IN_USE" | "NOT_ELIGIBLE" | "PROFILE_EXISTS" | "OWN_PAY" | "INVALID_TRANSITION";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  constructor(readonly code: RefusalCode) {
    super(`Refused: ${code}`);
  }
}
