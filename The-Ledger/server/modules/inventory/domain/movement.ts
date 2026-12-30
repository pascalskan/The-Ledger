import { addQuantities, isAtLeast, isNegative, negate } from "./decimal";
import { RefusedError } from "./errors";
import { cleanText } from "./text-rule";

// One change of one level (§3.4, §4.2) and the low stock alert it may raise (§4.4).

export const MOVEMENT_KINDS = ["usage", "replenishment", "transfer_out", "transfer_in", "writeoff", "correction"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/** The kinds a person records. The others are what an approved record says, applied by the worker. */
export type PersonMovementKind = Exclude<MovementKind, "usage" | "correction">;

export const movementNote = (raw: unknown) => cleanText("note", raw, { max: 500, multiline: true });
export const writeOffReason = (raw: unknown) => cleanText("reason", raw, { max: 500, multiline: true });

/** The signed quantity a person's movement of this kind stores. */
export const signedQuantity = (kind: PersonMovementKind, quantity: string): string =>
  kind === "replenishment" || kind === "transfer_in" ? quantity : negate(quantity);

export type AlertReason = "negative" | "below_threshold";

/**
 * At most one alert per movement, the first that fits (§4.4). `level` is the level after it, read
 * under its lock; `quantity` is the movement's signed quantity. A closed place is not short, so
 * nothing is below threshold there.
 */
export function alertFor(movement: {
  readonly kind: MovementKind;
  readonly quantity: string;
  readonly level: string;
  readonly item: { readonly active: boolean; readonly threshold: number | null };
  readonly placeClosed: boolean;
}): AlertReason | null {
  const { kind, level, item } = movement;
  // A correction counts as usage where it takes goods; one that puts goods back never alerts (§4.16).
  const taken = (kind === "usage" || kind === "correction") && isNegative(movement.quantity);
  if (taken && isNegative(level)) return "negative";
  if (!item.active || item.threshold === null || movement.placeClosed) return null;
  const threshold = `${item.threshold}`;
  const before = addQuantities(level, negate(movement.quantity));
  return isAtLeast(before, threshold) && !isAtLeast(level, threshold) ? "below_threshold" : null;
}

/** A transfer or write-off never takes more than is there (§4.2). */
export function requireEnough(level: string, quantity: string): void {
  if (!isAtLeast(level, quantity)) throw new RefusedError("INSUFFICIENT_STOCK");
}

/** What a repeat is recognised by (§4.14). Anything else with a known id is `ID_IN_USE`. */
export interface MovementFacts {
  readonly kind: MovementKind;
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
  readonly note: string | null;
  readonly recordedBy: string | null;
  /** Compared for a replenishment only: a write-off's cost is not the sender's. */
  readonly unitCost: string | null;
}

export function requireSameMovement(found: MovementFacts, sent: MovementFacts): void {
  const same =
    found.kind === sent.kind &&
    found.itemId === sent.itemId &&
    found.locationId === sent.locationId &&
    found.quantity === sent.quantity &&
    found.note === sent.note &&
    found.recordedBy === sent.recordedBy &&
    (sent.kind !== "replenishment" || found.unitCost === sent.unitCost);
  if (!same) throw new RefusedError("ID_IN_USE");
}
