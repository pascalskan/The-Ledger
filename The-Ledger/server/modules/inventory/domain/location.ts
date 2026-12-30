import { addQuantities, isNegative, thousandths } from "./decimal";
import { InvalidValueError, RefusedError } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// Places that hold stock (§3.3) and when goods may go into one (§4.2).

export const LOCATION_TYPES = ["depot", "vehicle", "site"] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];
export const LOCATION_STATUSES = ["active", "inactive"] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

export const parseLocationType = (raw: unknown): LocationType => parseCode("type", raw, LOCATION_TYPES);
export const locationName = (raw: unknown) => cleanText("name", raw, { max: 100 });

/** A site is named exactly for a site store, a holder only for a van (§3.3). */
export function checkLocationShape(type: LocationType, siteId: string | null, holderId: string | null): void {
  if (type === "site" && siteId === null) {
    throw new InvalidValueError("siteId", "required", "Name the site of this store.");
  }
  if (type !== "site" && siteId !== null) {
    throw new InvalidValueError("siteId", "format", "Only a site store names a site.");
  }
  if (type !== "vehicle" && holderId !== null) {
    throw new InvalidValueError("holderWorkerId", "format", "Only a van has a holder.");
  }
}

/**
 * Clearing a negative level (§4.2): goods may go into a closed place if the level there is below 0
 * and stays at or below 0.
 */
export const clearsNegativeLevel = (level: string, incoming: string): boolean =>
  isNegative(level) && thousandths(addQuantities(level, incoming)) <= 0n;

/** Whether a replenishment or a transfer may put `incoming` into this place. */
export function checkReceives(facts: {
  readonly status: LocationStatus;
  readonly siteArchived: boolean;
  readonly level: string;
  readonly incoming: string;
}): void {
  if (facts.status === "active" && !facts.siteArchived) return;
  if (clearsNegativeLevel(facts.level, facts.incoming)) return;
  throw new RefusedError(facts.status === "active" ? "SITE_ARCHIVED" : "LOCATION_INACTIVE");
}
