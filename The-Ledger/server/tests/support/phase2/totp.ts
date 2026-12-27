/**
 * RFC 6238 codes for the gate (Phase 2 specification 4.13): HMAC-SHA-1, 6 digits, 30-second steps. Written here with
 * `node:crypto`, not taken from the identity module: the gate must not depend on what it tests.
 */
import { createHmac } from 'node:crypto';
import { fixtureTotpSecret } from '../users.ts';

export const TOTP_STEP_SECONDS = 30;

export const totpStep = (at: Date): number => Math.floor(at.getTime() / 1000 / TOTP_STEP_SECONDS);

export function totpCode(secret: Uint8Array, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

/** The code of the seeded authenticator at a time. */
export const fixtureCode = (at: Date): string => totpCode(fixtureTotpSecret(), totpStep(at));

/** A six-digit code that is right for no step within one of `at` (the window of 4.13). */
export function wrongCode(secret: Uint8Array, at: Date): string {
  const right = new Set([-1, 0, 1].map((d) => totpCode(secret, totpStep(at) + d)));
  for (let n = 0; ; n += 1) {
    const code = String(n).padStart(6, '0');
    if (!right.has(code)) return code;
  }
}

/** RFC 4648 base32 without padding, as the set-up answer shows a secret. */
export function base32Decode(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of text) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('gate: not base32');
    bits += value.toString(2).padStart(5, '0');
  }
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}
