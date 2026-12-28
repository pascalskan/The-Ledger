import { InvalidValueError, type FieldName } from "./errors";

// Ids the caller makes (§4.11) and ids of staff. They are held in lower case, as PostgreSQL returns
// them, so that a repeat sent in upper case still compares equal.

declare const idBrand: unique symbol;
type Id<Name extends string> = string & { readonly [idBrand]: Name };

export type ClientId = Id<"client">;
export type SiteId = Id<"site">;
export type ContactId = Id<"contact">;
export type LiftId = Id<"lift">;
/** A user of Identity: a worker, a project manager or the CEO. */
export type UserId = Id<"user">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (raw: unknown): boolean => typeof raw === "string" && UUID.test(raw);

function parseUuid(field: FieldName, raw: unknown): string {
  if (typeof raw !== "string" || !isUuid(raw)) {
    throw new InvalidValueError(field, "format", "Enter a valid id.");
  }
  return raw.toLowerCase();
}

export const parseClientId = (raw: unknown): ClientId => parseUuid("clientId", raw) as ClientId;
export const parseSiteId = (raw: unknown): SiteId => parseUuid("siteId", raw) as SiteId;
export const parseContactId = (raw: unknown): ContactId => parseUuid("contactId", raw) as ContactId;
export const parseLiftId = (raw: unknown): LiftId => parseUuid("liftId", raw) as LiftId;
export const parseUserId = (field: FieldName, raw: unknown): UserId => parseUuid(field, raw) as UserId;
