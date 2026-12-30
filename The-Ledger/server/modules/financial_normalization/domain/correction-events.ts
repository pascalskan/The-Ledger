import type { RecordState } from "./correction";
import { fromUnits, toUnits, QUANTITY_SCALE } from "./decimal";
import type { CorrectionKind, RecordType } from "./values";

// The payloads of the correction events (§7). Each is strict and holds no amount, rate, cost, name or
// free text: a quantity is not money. `type` and not `interface`, so that each is a JSON value.

/** What a correction does to a count (§4.8). */
export type StockChange = {
  readonly stockItemId: string;
  readonly locationId: string;
  /** The signed change to the count: previous minus corrected. Never 0. */
  readonly quantity: string;
};

export type CorrectionRequestedPayload = {
  readonly requestId: string;
  readonly recordId: string;
  readonly recordType: RecordType;
  readonly jobId: string;
  readonly kind: CorrectionKind;
  readonly requestedBy: string;
};

export type CorrectionRejectedPayload = {
  readonly requestId: string;
  readonly recordId: string;
  readonly jobId: string;
};

export type CorrectionApprovedPayload = CorrectionRejectedPayload & {
  /** Whether the correction is one that flags pay (§4.9). */
  readonly payFlagged: boolean;
};

/** `VoidRecordCreated` and `AdjustmentRecordCreated`: what Inventory's subscriber reads (4a §4.16). */
export type CorrectionRecordPayload = {
  readonly correctionId: string;
  readonly recordId: string;
  readonly recordType: RecordType;
  readonly jobId: string;
  /** Null for a direct cost and its charge, which have no worker (D-48). */
  readonly workerId: string | null;
  readonly submissionId: string;
  /** Null unless a stock quantity changed. */
  readonly stock: StockChange | null;
};

/** The event of the correction record. */
export const recordEventOf = (kind: CorrectionKind) =>
  kind === "void" ? ("voidRecordCreated" as const) : ("adjustmentRecordCreated" as const);

/**
 * The change to the count, at the record's own location: positive puts goods back. Null for every
 * other record, and where the quantity is the same, as for a change of unit cost.
 */
export function stockChange(
  before: RecordState,
  after: RecordState,
  place: { readonly stockItemId: string; readonly locationId: string } | null,
): StockChange | null {
  if (before.recordType !== "inventory_mutation" || after.recordType !== "inventory_mutation") return null;
  return countChange(before.quantity, after.quantity, place);
}

/** The same, from the two quantities of a stock record. */
export function countChange(
  previous: string,
  corrected: string,
  place: { readonly stockItemId: string; readonly locationId: string } | null,
): StockChange | null {
  const change = toUnits(previous, QUANTITY_SCALE) - toUnits(corrected, QUANTITY_SCALE);
  if (change === 0n) return null;
  if (place === null) throw new Error("A stock record has an item and a location");
  return { stockItemId: place.stockItemId, locationId: place.locationId, quantity: fromUnits(change, QUANTITY_SCALE) };
}
