import { InvalidValueError, type FieldName } from "./errors";

// The text rule of Phase 1 §3.1.9, as Phase 4a §3.1 applies it (and Phase 3 §3.1.5): trim, then check the trimmed
// value. The platform exports no text rule and domain code may import nothing outside this folder
// (Phase 0 §4.8 rule 3), so the module holds its own, as Tenant and Identity do.

// NUL, the C0 and C1 controls, U+2028 and U+2029.
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Multi-line fields also allow a line feed (U+000A), and nothing else: a carriage return stays
// refused.
const FORBIDDEN_IN_LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
// With the `u` flag a surrogate pair is one code point, so this matches only an unpaired one.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

/** Length in code points, as PostgreSQL's length() counts, without walking a huge value. */
export function isLongerThan(value: string, max: number): boolean {
  if (value.length <= max) return false;
  if (value.length > max * 2) return true;
  return Array.from(value).length > max;
}

export interface TextRule {
  /** In code points. */
  readonly max: number;
  readonly multiline?: boolean;
}

/** The trimmed value, or an InvalidValueError naming the field and rule. Empty is refused. */
export function cleanText(field: FieldName, raw: unknown, rule: TextRule): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter text.");
  const value = raw.trim();
  if (value === "") throw new InvalidValueError(field, "required", "Enter a value.");
  if (isLongerThan(value, rule.max)) {
    throw new InvalidValueError(field, "too_long", "This text is too long.");
  }
  const forbidden = rule.multiline ? FORBIDDEN_IN_LINES : FORBIDDEN_CHARACTERS;
  if (forbidden.test(value) || UNPAIRED_SURROGATE.test(value)) {
    throw new InvalidValueError(
      field,
      "forbidden_characters",
      "This text contains characters that are not allowed.",
    );
  }
  return value;
}

/** One of a fixed list of codes, matched exactly: not trimmed and not case-folded. */
export function parseCode<Code extends string>(
  field: FieldName,
  raw: unknown,
  codes: readonly Code[],
): Code {
  const code = codes.find((candidate) => candidate === raw);
  if (code === undefined) throw new InvalidValueError(field, "format", "Choose one of the options.");
  return code;
}
