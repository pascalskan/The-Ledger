import { InvalidValueError } from "./errors";

const EMAIL_MAX = 254;

// The shape rule of Phase 1's ContactEmail, parsed by hand (no overlapping quantifiers).
function isEmailShaped(value: string): boolean {
  const [local, domain, ...rest] = value.split("@");
  if (!local || domain === undefined || rest.length > 0) return false;
  const lastDot = domain.lastIndexOf(".");
  return lastDot > 0 && domain.length - lastDot - 1 >= 2;
}

/** The normalised address: trimmed, printable ASCII, lower case (§4.1, OQ2-03). */
export class EmailAddress {
  readonly value: string;

  constructor(raw: unknown) {
    const refuse = (rule: "type" | "too_long" | "format"): InvalidValueError =>
      new InvalidValueError("email", rule, "Enter a valid email address.");
    if (typeof raw !== "string") throw refuse("type");
    const trimmed = raw.trim();
    if (trimmed.length > EMAIL_MAX) throw refuse("too_long");
    // ASCII is checked before lower-casing: U+212A (Kelvin) lower-cases to a plain "k".
    if (!/^[!-~]+$/.test(trimmed) || !isEmailShaped(trimmed)) throw refuse("format");
    this.value = trimmed.toLowerCase();
    Object.freeze(this);
  }
}
