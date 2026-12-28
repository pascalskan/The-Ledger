// The refusals the domain raises. The API layer maps them to the codes of Phase 3 spec §6.4.
// Messages are fixed British English and never hold the refused value.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_long"
  | "forbidden_characters"
  | "format"
  | "out_of_range";

/**
 * Every field a domain value may be refused for. The API maps each one (`api/errors.ts` does not
 * compile without), so a refused value is never answered as a fault of ours.
 */
export type FieldName =
  | "accessNotes"
  | "acknowledged"
  | "acknowledgedLosses"
  | "amount"
  | "address.city"
  | "address.country"
  | "address.postcode"
  | "address.street"
  | "assignedPmId"
  | "assignmentId"
  | "billingAddress"
  | "breakMinutes"
  | "classification"
  | "clientId"
  | "closureNotes"
  | "completedDate"
  | "confirmedOverlaps"
  | "contactId"
  | "cursor"
  | "deliverableId"
  | "description"
  | "deviceId"
  | "email"
  | "endedAt"
  | "from"
  | "graceDays"
  | "issuedDate"
  | "jobId"
  | "kind"
  | "latitude"
  | "liftId"
  | "longitude"
  | "milestoneId"
  | "name"
  | "normalRateId"
  | "note"
  | "notes"
  | "overrideConflicts"
  | "paymentTermsDays"
  | "phone"
  | "profileLabel"
  | "rate"
  | "reason"
  | "requestId"
  | "role"
  | "scheduledDate"
  | "scheduledEndDate"
  | "shiftId"
  | "siteId"
  | "siteType"
  | "specialRateRowId"
  | "startedAt"
  | "status"
  | "targetDate"
  | "title"
  | "to"
  | "userId"
  | "workerId";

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

export class SiteArchivedError extends Error {
  override readonly name = "SiteArchivedError";
  constructor() {
    super("This site is archived and cannot be changed.");
  }
}

/** The other refusals of §6.4 that this module decides, by their codes; `api/errors.ts` has the statuses. */
export type RefusalCode =
  | "ID_IN_USE"
  | "NOT_ELIGIBLE"
  | "PROFILE_EXISTS"
  | "OWN_PAY"
  | "INVALID_TRANSITION"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "JOB_NOT_OPEN"
  | "NOT_ASSIGNED"
  | "SITE_NOT_ACTIVE"
  | "SITE_HAS_OPEN_JOBS"
  | "SHIFT_IN_PROGRESS"
  | "PENDING_SUBMISSIONS"
  | "ISSUE_UNACKNOWLEDGED"
  | "REASON_REQUIRED"
  | "NO_ASSIGNED_WORKER"
  | "LAST_WORKER"
  | "UNRESOLVED_LOSSES"
  | "SCHEDULING_CONFLICT"
  | "REQUEST_PENDING"
  | "REQUEST_NOT_PENDING"
  | "REQUEST_BLOCKED"
  | "RATE_CHANGED"
  | "REQUEST_NOT_NEEDED"
  | "REQUEST_LIMIT"
  | "SHIFT_LIMIT"
  | "SHIFT_KEY_REUSED"
  | "SHIFT_ALREADY_OPEN"
  | "SHIFT_ALREADY_ENDED"
  | "TIME_IN_FUTURE"
  | "INVALID_INTERVAL"
  | "ALREADY_DECIDED";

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
