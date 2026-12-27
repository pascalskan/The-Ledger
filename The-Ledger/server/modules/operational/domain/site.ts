import { COUNTRY_CODES } from "./country-codes";
import { InvalidValueError, SiteArchivedError, type FieldName } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// The Site aggregate's values, its contacts' included, and its status rule (§3.3, §4.2,
// SITE_DOMAIN). Who may act is the application layer's question.

export const SITE_STATUSES = ["active", "inactive", "archived"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];

/** The ten codes of SITE_DOMAIN, Site Types. */
export const SITE_TYPES = [
  "office",
  "retail",
  "industrial",
  "residential",
  "healthcare",
  "educational",
  "hospitality",
  "outdoor",
  "mixed_use",
  "other",
] as const;
export type SiteType = (typeof SITE_TYPES)[number];

export const CONTACT_KINDS = ["site", "emergency"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const parseSiteStatus = (raw: unknown): SiteStatus => parseCode("status", raw, SITE_STATUSES);
export const parseSiteType = (raw: unknown): SiteType => parseCode("siteType", raw, SITE_TYPES);
export const parseContactKind = (raw: unknown): ContactKind => parseCode("kind", raw, CONTACT_KINDS);

export class SiteName {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("name", raw, { max: 200 });
    Object.freeze(this);
  }
}

export class ContactName {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("name", raw, { max: 200 });
    Object.freeze(this);
  }
}

export class ContactRole {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("role", raw, { max: 100 });
    Object.freeze(this);
  }
}

/** Door codes and the like. Sensitive: never in audit values, events or logs (§3.3). */
export class AccessNotes {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("accessNotes", raw, { max: 4000, multiline: true });
    Object.freeze(this);
  }
}

/** A site's address as stored. */
export interface AddressFields {
  readonly street: string;
  readonly city: string;
  readonly postcode: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
}

export class Address implements AddressFields {
  readonly street: string;
  readonly city: string;
  readonly postcode: string;
  readonly country: string;

  constructor(raw: Readonly<Record<keyof AddressFields, unknown>>) {
    this.street = cleanText("address.street", raw.street, { max: 200 });
    this.city = cleanText("address.city", raw.city, { max: 100 });
    this.postcode = cleanText("address.postcode", raw.postcode, { max: 20 });
    if (typeof raw.country !== "string" || !COUNTRY_CODES.has(raw.country)) {
      throw new InvalidValueError(
        "address.country",
        "format",
        "Enter a two-letter country code, such as GB.",
      );
    }
    this.country = raw.country;
    Object.freeze(this);
  }
}

function coordinate(field: FieldName, raw: unknown, limit: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new InvalidValueError(field, "type", "Enter a number.");
  }
  if (raw < -limit || raw > limit) {
    throw new InvalidValueError(field, "out_of_range", "This coordinate is out of range.");
  }
  return raw;
}

export class Coordinates {
  private constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {
    Object.freeze(this);
  }

  /** Both or neither (§3.3). Null and undefined mean absent. */
  static of(latitude: unknown, longitude: unknown): Coordinates | null {
    const noLatitude = latitude === null || latitude === undefined;
    const noLongitude = longitude === null || longitude === undefined;
    if (noLatitude && noLongitude) return null;
    if (noLatitude || noLongitude) {
      throw new InvalidValueError(
        noLatitude ? "latitude" : "longitude",
        "required",
        "Give both latitude and longitude, or neither.",
      );
    }
    return new Coordinates(
      coordinate("latitude", latitude, 90),
      coordinate("longitude", longitude, 180),
    );
  }
}

/**
 * `active` and `inactive` move either way and may be archived; `archived` is final. A request for
 * the status already held changes nothing. What must be true before a site is archived (no open
 * job) is checked where jobs exist.
 */
export function planSiteStatus(
  current: SiteStatus,
  target: SiteStatus,
): { readonly changed: boolean } {
  if (current === target) return { changed: false };
  if (current === "archived") throw new SiteArchivedError();
  return { changed: true };
}
