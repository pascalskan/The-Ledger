import { base32Encode } from "./encoding";
import { InvalidValueError } from "./errors";
import { Sensitive } from "./sensitive";

// §4.13: ten codes of 80 random bits, 16 base32 characters in groups of four. Stored as SHA-256
// of the normalised form (`reveal()`).

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_BYTES = 10;

export class RecoveryCode extends Sensitive {
  private constructor(value: string) {
    super(value);
  }

  static fromRandom(bytes: Uint8Array): RecoveryCode {
    if (bytes.length !== RECOVERY_CODE_BYTES) {
      throw new InvalidValueError("recoveryCode", "format", "A recovery code needs 10 random bytes.");
    }
    return new RecoveryCode(base32Encode(bytes));
  }

  /** Compared without spaces, hyphens or case. Null is a wrong code, and **is** counted (§6.2). */
  static parse(raw: unknown): RecoveryCode | null {
    if (typeof raw !== "string") return null;
    const value = raw.replace(/[\s-]/g, "");
    // Tested before upper-casing, which would turn some non-ASCII letters into these.
    return /^[A-Za-z2-7]{16}$/.test(value) ? new RecoveryCode(value.toUpperCase()) : null;
  }

  /** As shown to the person: four groups of four. */
  grouped(): string {
    return (this.reveal().match(/.{4}/g) ?? []).join("-");
  }
}
