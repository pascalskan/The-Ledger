import { InvalidValueError } from "./errors";
import { cleanLines } from "./text-rule";

const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

/**
 * A reason a reviewer writes, for a rejection (§3.7) or for the CEO's close of an issue (§3.8):
 * 10 to 1,000 characters after trimming, and at least one letter or number among them.
 */
export class RejectionReason {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanLines("reason", raw, 10, 1000);
    if (!LETTER_OR_NUMBER.test(this.value)) {
      throw new InvalidValueError("reason", "format", "Write the reason in words.");
    }
    Object.freeze(this);
  }
}

/** Why an approval bills less than was worked, or takes a cost without its receipt (§4.7). */
export class ApprovalReason {
  readonly value: string;
  /** `field` is the request's own, which a refusal names. */
  constructor(field: "receiptOverrideReason" | "billableAdjustmentReason", raw: unknown) {
    this.value = cleanLines(field, raw, 1, 1000);
    Object.freeze(this);
  }
}

/** The note a reviewer may add on resolving an issue (§3.8), shown to the worker. */
export class ResolutionNote {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanLines("resolutionNote", raw, 1, 2000);
    Object.freeze(this);
  }
}
