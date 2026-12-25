import { CURRENCY_CODES } from "./currency-codes";
import { InvalidValueError } from "./errors";
import { cleanText } from "./text-rule";

// Value objects (Phase 1 spec §4.1). Each validates in its constructor and is frozen. Their rules
// are never looser than the CHECK constraint of the matching column.

export const NAME_MAX = 200;
export const ADDRESS_MAX = 500;
export const EMAIL_MAX = 254;
export const PHONE_MAX = 40;
export const WEBSITE_MAX = 300;
export const REASON_MAX = 500;

export class CompanyName {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("name", raw, NAME_MAX);
    Object.freeze(this);
  }
}

export class LegalName {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("legalName", raw, NAME_MAX);
    Object.freeze(this);
  }
}

export class Address {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("address", raw, ADDRESS_MAX);
    Object.freeze(this);
  }
}

// Parsed by hand: a pattern for this shape needs overlapping quantifiers.
function isEmailShaped(value: string): boolean {
  if (/\s/.test(value)) return false;
  const [local, domain, ...rest] = value.split("@");
  if (!local || domain === undefined || rest.length > 0) return false;
  const lastDot = domain.lastIndexOf(".");
  return lastDot > 0 && Array.from(domain.slice(lastDot + 1)).length >= 2;
}

export class ContactEmail {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("contactEmail", raw, EMAIL_MAX);
    if (!isEmailShaped(this.value)) {
      throw new InvalidValueError("contactEmail", "format", "Enter a valid email address.");
    }
    Object.freeze(this);
  }
}

export class ContactPhone {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("contactPhone", raw, PHONE_MAX);
    if (!/^[0-9+()./ -]+$/.test(this.value)) {
      throw new InvalidValueError("contactPhone", "format", "Enter a valid phone number.");
    }
    Object.freeze(this);
  }
}

export class WebsiteUrl {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("website", raw, WEBSITE_MAX);
    if (!/^https?:\/\/\S+$/.test(this.value)) {
      throw new InvalidValueError(
        "website",
        "format",
        "Enter a web address starting with http:// or https://.",
      );
    }
    Object.freeze(this);
  }
}

export class LifecycleReason {
  readonly value: string;
  constructor(raw: string) {
    this.value = cleanText("reason", raw, REASON_MAX);
    Object.freeze(this);
  }
}

// Codes are matched exactly: not trimmed and not case-folded.
export class PlanCode {
  readonly value: string;
  constructor(raw: string) {
    if (typeof raw !== "string" || !/^[a-z][a-z0-9_]{1,49}$/.test(raw)) {
      throw new InvalidValueError("planCode", "format", "Enter a valid plan code.");
    }
    this.value = raw;
    Object.freeze(this);
  }
}

export class CurrencyCode {
  readonly value: string;
  constructor(raw: string) {
    if (!CURRENCY_CODES.has(raw)) {
      throw new InvalidValueError(
        "defaultCurrency",
        "format",
        "Enter a supported three-letter currency code.",
      );
    }
    this.value = raw;
    Object.freeze(this);
  }
}
