import { CONTACT_NAME_MAX } from "./account";
import { InvalidValueError } from "./errors";

// §3: text is trimmed and holds no control characters, as Operational's; counted in code points.

const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u;

export function contactName(raw: unknown): string {
  const refuse = (message: string) => new InvalidValueError("contactName", message);
  if (typeof raw !== "string") throw refuse("Enter text.");
  const value = raw.trim();
  if (value === "") throw refuse("Enter a value.");
  if (value.length > CONTACT_NAME_MAX * 2 || Array.from(value).length > CONTACT_NAME_MAX) {
    throw refuse("This text is too long.");
  }
  if (FORBIDDEN.test(value)) throw refuse("This text contains characters that are not allowed.");
  return value;
}
