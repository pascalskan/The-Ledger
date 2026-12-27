import { InvalidValueError } from "./errors";
import { Sensitive } from "./sensitive";
import { UNPAIRED_SURROGATE } from "./text-rule";

// §4.4 and §6.2. No trimming and no composition rules. The raw cap comes first, then NFC.

export const PASSWORD_MIN_CODE_POINTS = 12;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MAX_RAW = 256;
/** Compared where there is no password to compare, so that the answer takes as long. */
export const NO_PASSWORD = "no password can match";

// Checked before anything encodes the text: an encoder would turn a lone surrogate into U+FFFD.
function hasRefusedCharacters(value: string): boolean {
  return value.includes("\u0000") || UNPAIRED_SURROGATE.test(value);
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** The NFC form, ready to hash or compare. */
export class Password extends Sensitive {
  private constructor(value: string) {
    super(value);
  }

  /** A password being set. */
  static forSetting(raw: unknown): Password {
    const refuse = (rule: "type" | "too_short" | "too_long" | "forbidden_characters", message: string) =>
      new InvalidValueError("password", rule, message);
    const short = "Enter a password of at least 12 characters.";
    if (typeof raw !== "string") throw refuse("type", short);
    if (raw.length > PASSWORD_MAX_RAW) throw refuse("too_long", "This password is too long.");
    if (hasRefusedCharacters(raw)) {
      throw refuse("forbidden_characters", "This text contains characters that are not allowed.");
    }
    const value = raw.normalize("NFC");
    if (Array.from(value).length < PASSWORD_MIN_CODE_POINTS) throw refuse("too_short", short);
    if (utf8Length(value) > PASSWORD_MAX_BYTES) throw refuse("too_long", "This password is too long.");
    return new Password(value);
  }

  /**
   * A password being checked (sign-in and `currentPassword`). Null means it cannot match any
   * hash: the caller still does the decoy comparison and answers as for a wrong password.
   */
  static forCheck(raw: unknown): Password | null {
    if (typeof raw !== "string" || raw === "" || raw.length > PASSWORD_MAX_RAW) return null;
    if (hasRefusedCharacters(raw)) return null;
    const value = raw.normalize("NFC");
    return utf8Length(value) > PASSWORD_MAX_BYTES ? null : new Password(value);
  }
}
