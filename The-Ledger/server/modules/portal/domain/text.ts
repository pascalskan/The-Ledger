import { InvalidValueError } from "./errors";

// §3: text is trimmed and holds no control characters, as Operational's; counted in code points.
// Text of several lines also allows a line feed, and nothing else.

const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u;
const FORBIDDEN_IN_LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u;

export function textValue(field: string, raw: unknown, max: number, { lines = false } = {}): string {
  const refuse = (message: string) => new InvalidValueError(field, message);
  if (typeof raw !== "string") throw refuse("Enter text.");
  const value = raw.trim();
  if (value === "") throw refuse("Enter a value.");
  if (value.length > max * 2 || Array.from(value).length > max) throw refuse("This text is too long.");
  if ((lines ? FORBIDDEN_IN_LINES : FORBIDDEN).test(value)) {
    throw refuse("This text contains characters that are not allowed.");
  }
  return value;
}
