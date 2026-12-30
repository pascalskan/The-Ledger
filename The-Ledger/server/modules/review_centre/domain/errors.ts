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
  | "changes"
  | "currency"
  | "dateIncurred"
  | "description"
  | "deviceId"
  | "issueStatus"
  | "issueType"
  | "observationType"
  | "reason"
  | "receiptOverrideReason"
  | "billableAdjustmentReason"
  | "resolutionNote"
  | "severity"
  | "submissionType"
  | "workedSeconds"
  | "breakMinutes"
  | "notes"
  | "quantity"
  | "title"
  | "workSummary";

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
  | "SUBMISSION_LIMIT_REACHED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "OWN_SUBMISSION"
  | "CEO_REQUIRED"
  | "SHIFT_NOT_FOUND"
  | "ISSUE_NOT_FOUND"
  | "SUBMISSION_KEY_REUSED"
  | "FILE_ID_IN_USE"
  | "OVERLAP_NOT_CONFIRMED"
  | "TIMESHEET_EXISTS"
  | "REPORT_EXISTS"
  | "CORRECTION_EXISTS"
  | "ALREADY_DECIDED"
  | "REVIEW_STARTED"
  | "UNFINISHED_ITEMS"
  | "CORRECT_THE_RECORD"
  | "CONTENT_CHANGED"
  | "OPEN_REQUIRED"
  | "ISSUE_UNACKNOWLEDGED"
  | "GRACE_PERIOD_ENDED"
  | "HOURS_ABOVE_LIMIT"
  | "JOB_NOT_OPEN"
  | "JOB_NOT_ACTIVE"
  | "SHIFT_NOT_ENDED"
  | "CORRECTION_REQUIRED"
  | "CORRECTION_NOT_ALLOWED"
  | "USAGE_NOT_AVAILABLE"
  | "RECEIPT_REASON_REQUIRED"
  | "REASON_REQUIRED"
  | "BILLABLE_OUT_OF_RANGE"
  | "LOCATION_NOT_AVAILABLE"
  | "LOCATION_NOT_ALLOWED"
  | "INVALID_TRANSITION"
  | "SHIFT_IN_PROGRESS"
  | "UPLOAD_CLOSED"
  | "UPLOAD_MISSING"
  | "UPLOAD_MISMATCH"
  | "APPROVAL_UNAVAILABLE"
  | "FILES_UNAVAILABLE";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  constructor(
    readonly code: RefusalCode,
    /** What §6.4 lists for the code, and nothing else. */
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(`Refused: ${code}`);
  }
}
