// The refusals the domain raises. The API layer maps them to the codes of Phase 4 spec §6.4.
// Messages are fixed British English and never hold the refused value.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_short"
  | "too_long"
  | "forbidden_characters"
  | "format"
  | "out_of_range"
  | "not_allowed";

/** Every field a domain value may be refused for. */
export type FieldName =
  | "amount"
  | "category"
  | "currency"
  | "issueType"
  | "observationType"
  | "reason"
  | "severity"
  | "submissionType"
  | "workedSeconds";

export class InvalidValueError extends Error {
  override readonly name = "InvalidValueError";
  constructor(
    readonly field: FieldName,
    readonly rule: InvalidValueRule,
    message: string,
  ) {
    super(message);
  }
}

export type RefusalCode =
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "OWN_SUBMISSION"
  | "CEO_REQUIRED"
  | "ALREADY_DECIDED"
  | "REVIEW_STARTED"
  | "OPEN_REQUIRED"
  | "INVALID_TRANSITION"
  | "REASON_REQUIRED";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  constructor(readonly code: RefusalCode) {
    super(`Refused: ${code}`);
  }
}

/** A case the owner has not decided, so the domain answers neither way. Names the question. */
export class NotDecidedError extends Error {
  override readonly name = "NotDecidedError";
  constructor(readonly question: string) {
    super(`Not decided: ${question}`);
  }
}
