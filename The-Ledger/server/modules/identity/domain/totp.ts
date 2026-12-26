import { base32Encode, constantTimeEqual } from "./encoding";
import { InvalidValueError } from "./errors";
import type { SixDigitCode } from "./one-time-code";
import { Sensitive } from "./sensitive";
import { SECOND_MS } from "./time";

// RFC 6238 (§4.13): HMAC-SHA-1, 6 digits, 30-second steps, one step either side. The HMAC is
// given by the caller, because domain/ does not import `node:crypto`.

export type HmacSha1 = (key: Uint8Array, message: Uint8Array) => Uint8Array;

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_SECRET_BYTES = 20;
const ISSUER = "The%20Ledger";

export class TotpSecret extends Sensitive<Uint8Array> {
  constructor(bytes: Uint8Array) {
    if (bytes.length !== TOTP_SECRET_BYTES) {
      throw new InvalidValueError("secret", "format", "A secret is 20 bytes.");
    }
    super(Uint8Array.from(bytes));
  }

  /** The 32 characters shown once at set-up. */
  base32(): string {
    return base32Encode(this.reveal());
  }

  otpauthUri(email: string, companyName: string): string {
    const account = encodeURIComponent(`${email} (${companyName})`.replace(/:/g, ""));
    return (
      `otpauth://totp/${ISSUER}:${account}?secret=${this.base32()}&issuer=${ISSUER}` +
      `&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`
    );
  }
}

export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / SECOND_MS / TOTP_STEP_SECONDS);
}

/** The code of one step (RFC 4226 truncation). `digits` is 6 except in the RFC's vectors. */
export function totpCode(key: Uint8Array, step: number, hmac: HmacSha1, digits = TOTP_DIGITS): string {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setUint32(0, Math.floor(step / 2 ** 32));
  counter.setUint32(4, step >>> 0);
  const mac = hmac(key, new Uint8Array(counter.buffer));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export type TotpResult =
  | { readonly outcome: "accepted"; readonly step: number }
  /** Already spent: refused, and not counted as a wrong code. */
  | { readonly outcome: "reused" }
  | { readonly outcome: "wrong" };

/**
 * A code is accepted once: only for a step later than the last one used. Confirming a new secret
 * passes `null`, because the old step belongs to another secret.
 */
export function checkTotpCode(input: {
  readonly secret: TotpSecret;
  readonly code: SixDigitCode;
  readonly lastUsedStep: number | null;
  readonly now: Date;
  readonly hmac: HmacSha1;
}): TotpResult {
  const current = totpStep(input.now);
  const matching = [current - 1, current, current + 1].filter((step) =>
    constantTimeEqual(totpCode(input.secret.reveal(), step, input.hmac), input.code.reveal()),
  );
  if (matching.length === 0) return { outcome: "wrong" };
  // The latest matching step: taking an earlier one would let the same code be used again.
  const step = matching[matching.length - 1];
  if (input.lastUsedStep !== null && step <= input.lastUsedStep) return { outcome: "reused" };
  return { outcome: "accepted", step };
}
