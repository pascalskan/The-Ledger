// The refusals the domain raises. The API layer maps them to the codes of Phase 5 spec §6.4.
// Messages are fixed British English and never hold the refused value, an amount or a name.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_short"
  | "too_long"
  | "forbidden_characters"
  | "format"
  | "out_of_range"
  | "not_allowed"
  | "unchanged"
  | "unknown";

/** Every field a domain value may be refused for. */
export type FieldName =
  | "amount"
  | "billableSeconds"
  | "category"
  | "confirmedCosts"
  | "confirmedOverlaps"
  | "costRate"
  | "dateIncurred"
  | "decisionNote"
  | "description"
  | "durationMinutes"
  | "grossValue"
  | "periodEnd"
  | "periodStart"
  | "quantity"
  | "rate"
  | "reason"
  | "unitCost"
  | "values"
  | "workedSeconds";

/** `VALIDATION_ERROR`, 400. */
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
  | "ALREADY_VOIDED"
  | "ALREADY_DECIDED"
  | "BILLABLE_OUT_OF_RANGE"
  | "OVERLAP_NOT_CONFIRMED"
  | "COST_NOT_CONFIRMED"
  | "OWN_RECORD"
  | "ID_IN_USE"
  | "CORRECTION_PENDING"
  | "RECORD_CHANGED"
  | "NOTHING_TO_EXPORT";

/** A rule of the module said no. */
export class RefusalError extends Error {
  override readonly name = "RefusalError";
  constructor(
    readonly code: RefusalCode,
    message: string,
    /** The records to name, of the two confirmations (§6.4). */
    readonly details?: { readonly records: readonly Readonly<Record<string, unknown>>[] },
  ) {
    super(message);
  }
}
