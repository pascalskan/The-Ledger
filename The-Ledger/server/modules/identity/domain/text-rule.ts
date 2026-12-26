// Phase 1's text rule (§4.1), Identity's own copy.

const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// With the `u` flag a surrogate pair is one code point, so this matches only an unpaired one.
export const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

export function hasForbiddenCharacters(value: string): boolean {
  return FORBIDDEN_CHARACTERS.test(value) || UNPAIRED_SURROGATE.test(value);
}

/** Length in code points, as PostgreSQL's length() counts, without walking a huge value. */
export function isLongerThan(value: string, max: number): boolean {
  if (value.length <= max) return false;
  if (value.length > max * 2) return true;
  return Array.from(value).length > max;
}
