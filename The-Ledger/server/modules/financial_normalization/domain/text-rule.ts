import { InvalidValueError, type FieldName } from "./errors";

// The text rule of Phase 1 §3.1.9 in lines (a line feed allowed), as each module holds its own: domain
// code may import nothing outside this folder.

// NUL, the C0 and C1 controls, U+2028 and U+2029; a line feed (U+000A) is allowed.
const FORBIDDEN_IN_LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
// With the `u` flag a surrogate pair is one code point, so this matches only an unpaired one.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

/** The trimmed value of a multi-line field, its length counted in code points as PostgreSQL does. */
export function cleanLines(field: FieldName, raw: unknown, min: number, max: number): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter text.");
  const value = raw.trim();
  if (value === "") throw new InvalidValueError(field, "required", "Enter a value.");
  const length = value.length > max * 2 ? value.length : Array.from(value).length;
  if (length < min) throw new InvalidValueError(field, "too_short", "This text is too short.");
  if (length > max) throw new InvalidValueError(field, "too_long", "This text is too long.");
  if (FORBIDDEN_IN_LINES.test(value) || UNPAIRED_SURROGATE.test(value)) {
    throw new InvalidValueError(field, "forbidden_characters", "This text contains characters that are not allowed.");
  }
  return value;
}

/** Why a correction is asked for: mandatory, 10 to 1,000 (§3.4). */
export const correctionReason = (raw: unknown): string => cleanLines("reason", raw, 10, 1000);
/** The note of a decision, required for a rejection (§3.4). */
export const decisionNote = (raw: unknown): string => cleanLines("decisionNote", raw, 10, 1000);
