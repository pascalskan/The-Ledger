import { constantTimeEqual } from "./encoding";
import { Sensitive } from "./sensitive";

/** Six digits, from the authenticator app or by e-mail (§4.13, §4.15). */
export class SixDigitCode extends Sensitive {
  private constructor(value: string) {
    super(value);
  }

  /** Spaces are removed. Null is a wrong code that is **not** counted (§6.2). */
  static parse(raw: unknown): SixDigitCode | null {
    if (typeof raw !== "string") return null;
    const value = raw.replace(/\s/g, "");
    return /^[0-9]{6}$/.test(value) ? new SixDigitCode(value) : null;
  }

  /** From a whole number of 0 to 999999, as `crypto.randomInt(0, 1_000_000)` gives. */
  static fromNumber(value: number): SixDigitCode {
    if (!Number.isInteger(value) || value < 0 || value > 999_999) {
      throw new RangeError("A code number is a whole number from 0 to 999999.");
    }
    return new SixDigitCode(String(value).padStart(6, "0"));
  }

  matches(other: SixDigitCode): boolean {
    return constantTimeEqual(this.reveal(), other.reveal());
  }
}
