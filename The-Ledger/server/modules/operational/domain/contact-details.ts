import { InvalidValueError } from "./errors";
import { cleanText } from "./text-rule";

// E-mail and telephone of a client or a site contact. The format rules are exactly Phase 1's
// ContactEmail and ContactPhone (§4.1), never looser than the column CHECKs.

// Parsed by hand: a pattern for this shape needs overlapping quantifiers.
function isEmailShaped(value: string): boolean {
  if (/\s/.test(value)) return false;
  const [local, domain, ...rest] = value.split("@");
  if (!local || domain === undefined || rest.length > 0) return false;
  const lastDot = domain.lastIndexOf(".");
  return lastDot > 0 && Array.from(domain.slice(lastDot + 1)).length >= 2;
}

/** Trimmed and otherwise kept as typed: it is not lower-cased. */
export class EmailAddress {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("email", raw, { max: 254 });
    if (!isEmailShaped(this.value)) {
      throw new InvalidValueError("email", "format", "Enter a valid email address.");
    }
    Object.freeze(this);
  }
}

export class PhoneNumber {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("phone", raw, { max: 40 });
    if (!/^[0-9+()./ -]+$/.test(this.value)) {
      throw new InvalidValueError("phone", "format", "Enter a valid phone number.");
    }
    Object.freeze(this);
  }
}
