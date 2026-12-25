import { InvalidValueError } from "./errors";

// The one rule for free text (Phase 1 spec §4.1 and §3.1.9): trim, then check the trimmed value.
// The length and character checks come first and are fatal, so a pattern never runs on unbounded
// input.

// NUL is refused as well as the specified set: PostgreSQL text cannot hold it, so accepting it
// would surface as a server error.
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// With the `u` flag a surrogate pair is one code point, so this matches only an unpaired
// surrogate, which the database would store as a different character.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

/** Length in code points, as PostgreSQL's length() counts, without walking a huge value. */
export function isLongerThan(value: string, max: number): boolean {
  if (value.length <= max) return false;
  if (value.length > max * 2) return true;
  return Array.from(value).length > max;
}

/** True if the value holds a character that no stored text may hold. */
export function hasForbiddenCharacters(value: string): boolean {
  return FORBIDDEN_CHARACTERS.test(value) || UNPAIRED_SURROGATE.test(value);
}

export function forbiddenCharactersError(field: string): InvalidValueError {
  return new InvalidValueError(
    field,
    "forbidden_characters",
    "This text contains characters that are not allowed.",
  );
}

/** The trimmed value, or an InvalidValueError naming the field and rule. */
export function cleanText(field: string, raw: unknown, max: number): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter text.");
  const value = raw.trim();
  if (value === "") throw new InvalidValueError(field, "required", "Enter a value.");
  if (isLongerThan(value, max)) {
    throw new InvalidValueError(field, "too_long", "This text is too long.");
  }
  if (hasForbiddenCharacters(value)) throw forbiddenCharactersError(field);
  return value;
}
