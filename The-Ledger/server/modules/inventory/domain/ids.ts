import { InvalidValueError, type FieldName } from "./errors";

// Ids the caller makes (§4.14) and ids the database answers with. They are held in lower case, as
// PostgreSQL returns them, so that a repeat sent in upper case still compares equal.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (raw: unknown): raw is string => typeof raw === "string" && UUID.test(raw);

export function parseId(field: FieldName, raw: unknown): string {
  if (!isUuid(raw)) throw new InvalidValueError(field, "format", "Enter a valid id.");
  return raw.toLowerCase();
}
