// The refusals the domain raises. The API layer maps them to the codes of Phase 4a spec §6.4.
// Messages are fixed British English and never hold the refused value.

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_long"
  | "forbidden_characters"
  | "format"
  | "out_of_range";

/** Every field a value may be refused for. `api/errors.ts` does not compile without each of them. */
export type FieldName =
  | "againstPurchaseCostId"
  | "againstRateId"
  | "assetId"
  | "assignmentId"
  | "category"
  | "costModel"
  | "costRate"
  | "kind"
  | "maintenanceId"
  | "notes"
  | "purchaseCost"
  | "purchaseDate"
  | "replaces"
  | "serialNumber"
  | "targetType"
  | "workerId"
  | "cursor"
  | "description"
  | "fromLocationId"
  | "holderWorkerId"
  | "ids"
  | "itemId"
  | "jobId"
  | "locationId"
  | "madeBy"
  | "movementId"
  | "name"
  | "note"
  | "quantity"
  | "reason"
  | "reorderThreshold"
  | "requestId"
  | "siteId"
  | "sku"
  | "status"
  | "toLocationId"
  | "transferId"
  | "type"
  | "unit"
  | "unitCost"
  | "updateCatalogueCost";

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
  | "SITE_NOT_FOUND"
  | "ID_IN_USE"
  | "NO_DEPOT"
  | "DEFAULT_LOCATION"
  | "LOCATION_HOLDS_STOCK"
  | "SITE_HAS_STORE"
  | "HOLDER_HAS_VAN"
  | "INSUFFICIENT_STOCK"
  | "REQUEST_PENDING"
  | "REQUEST_NOT_PENDING"
  | "REQUEST_LIMIT"
  | "ITEM_DISCONTINUED"
  | "LOCATION_INACTIVE"
  | "SITE_ARCHIVED"
  | "NOT_A_DEPOT"
  | "HOLDER_NOT_ALLOWED"
  | "LOCATION_NOT_AVAILABLE"
  | "TARGET_NOT_FOUND"
  | "NOT_YOUR_ASSIGNMENT"
  | "ASSET_ALREADY_ASSIGNED"
  | "ASSIGNMENT_CHANGED"
  | "ASSIGNMENT_OPEN"
  | "ALREADY_IN_MAINTENANCE"
  | "REQUEST_NOT_NEEDED"
  | "RATE_CHANGED"
  | "ASSET_RETIRED"
  | "ASSET_IN_MAINTENANCE"
  | "JOB_NOT_OPEN";

export type RefusalSentence = "negativeLevel" | "declineOutdated";

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  constructor(
    readonly code: RefusalCode,
    /** What §6.4 lists for the code, and nothing else. */
    readonly details?: Readonly<Record<string, unknown>>,
    /** Where the code's usual sentence would mislead. */
    readonly sentence?: RefusalSentence,
  ) {
    super(`Refused: ${code}`);
  }
}
