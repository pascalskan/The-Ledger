import { InvalidValueError } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// The Client aggregate's values and status rule (§3.2, §4.2). Who may act is the application
// layer's question.

export const CLIENT_STATUSES = ["active", "inactive"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const parseClientStatus = (raw: unknown): ClientStatus =>
  parseCode("status", raw, CLIENT_STATUSES);

export class ClientName {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("name", raw, { max: 200 });
    Object.freeze(this);
  }
}

export class BillingAddress {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("billingAddress", raw, { max: 500 });
    Object.freeze(this);
  }
}

const PAYMENT_TERMS_MAX_DAYS = 365;

export class PaymentTermsDays {
  readonly value: number;
  constructor(raw: unknown) {
    if (typeof raw !== "number" || !Number.isInteger(raw)) {
      throw new InvalidValueError("paymentTermsDays", "type", "Enter a whole number of days.");
    }
    if (raw < 0 || raw > PAYMENT_TERMS_MAX_DAYS) {
      throw new InvalidValueError("paymentTermsDays", "out_of_range", "Enter 0 to 365 days.");
    }
    this.value = raw;
    Object.freeze(this);
  }
}

/** A request for the status the client already has changes nothing. */
export function planClientStatus(
  current: ClientStatus,
  target: ClientStatus,
): { readonly changed: boolean } {
  return { changed: current !== target };
}
