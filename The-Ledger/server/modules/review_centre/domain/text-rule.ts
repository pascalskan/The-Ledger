import { InvalidValueError, type FieldName } from "./errors";

// The text rule of Phase 1 §3.1.9: trim, then check the trimmed value. The platform exports no
// text rule and domain code may import nothing outside this folder (Phase 0 §4.8 rule 3), so the
// module holds its own, as the other modules do.

/** One of a fixed list of codes, matched exactly: not trimmed and not case-folded. */
export function parseCode<Code extends string>(field: FieldName, raw: unknown, codes: readonly Code[]): Code {
  const code = codes.find((candidate) => candidate === raw);
  if (code === undefined) throw new InvalidValueError(field, "format", "Choose one of the options.");
  return code;
}

// NUL, the C0 and C1 controls, U+2028 and U+2029; a line feed (U+000A) is allowed.
const FORBIDDEN_IN_LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
// With the `u` flag a surrogate pair is one code point, so this matches only an unpaired one.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

/** The trimmed value of a one-line field: no line feed either. */
export function cleanLine(field: FieldName, raw: unknown, min: number, max: number): string {
  const value = cleanLines(field, raw, min, max);
  if (value.includes("\n")) {
    throw new InvalidValueError(field, "forbidden_characters", "This text contains characters that are not allowed.");
  }
  return value;
}

/** The trimmed value of a multi-line field, its length counted in code points as PostgreSQL does. */
export function cleanLines(field: FieldName, raw: unknown, min: number, max: number): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter text.");
  const value = raw.trim();
  if (value === "") throw new InvalidValueError(field, "required", "Enter a value.");
  // A code point is at most two units: a longer value is refused without walking it.
  const length = value.length > max * 2 ? value.length : Array.from(value).length;
  if (length < min) throw new InvalidValueError(field, "too_short", "This text is too short.");
  if (length > max) throw new InvalidValueError(field, "too_long", "This text is too long.");
  if (FORBIDDEN_IN_LINES.test(value) || UNPAIRED_SURROGATE.test(value)) {
    throw new InvalidValueError(
      field,
      "forbidden_characters",
      "This text contains characters that are not allowed.",
    );
  }
  return value;
}
