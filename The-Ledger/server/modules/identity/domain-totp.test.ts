import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base32Encode, base64UrlDecode, base64UrlEncode, constantTimeEqual } from "./domain/encoding";
import { InvalidValueError } from "./domain/errors";
import { SixDigitCode } from "./domain/one-time-code";
import { TotpSecret, checkTotpCode, totpCode, totpStep, type HmacSha1 } from "./domain/totp";

// Phase 2 spec §4.13 and gate row G2-156: the RFC 6238 and RFC 4648 published values.

const hmac: HmacSha1 = (key, message) => new Uint8Array(createHmac("sha1", key).update(message).digest());
const key = new Uint8Array(Buffer.from("12345678901234567890", "ascii"));
const secret = new TotpSecret(key);
const at = (seconds: number) => new Date(seconds * 1000);

describe("RFC 6238 Appendix B, SHA-1", () => {
  it.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ])("T = %i", (seconds, expected) => {
    const step = totpStep(at(seconds));
    expect(totpCode(key, step, hmac, 8)).toBe(expected);
    expect(totpCode(key, step, hmac)).toBe(expected.slice(-6));
  });
});

describe("encodings", () => {
  it.each([
    ["", ""],
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ])("RFC 4648 base32 of %j", (text, expected) => {
    expect(base32Encode(new Uint8Array(Buffer.from(text)))).toBe(expected);
  });

  it("base64url agrees with Node for every length up to 40", () => {
    for (let length = 0; length <= 40; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 101 + 251) % 256);
      const text = Buffer.from(bytes).toString("base64url");
      expect(base64UrlEncode(bytes)).toBe(text);
      expect(base64UrlDecode(text)).toEqual(bytes);
    }
    expect(base64UrlDecode("A+")).toBeNull();
  });

  it("compares in full", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    for (const other of ["abd", "ab", "abcd", ""]) expect(constantTimeEqual("abc", other)).toBe(false);
  });
});

describe("the secret", () => {
  it("is 20 bytes, shown as 32 base32 characters", () => {
    expect(secret.base32()).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    for (const length of [19, 21]) expect(() => new TotpSecret(new Uint8Array(length))).toThrow(InvalidValueError);
  });

  it("builds the otpauth address, colons removed from the account", () => {
    expect(secret.otpauthUri("ann@example.com", "Acme: Roofs & Co")).toBe(
      "otpauth://totp/The%20Ledger:ann%40example.com%20(Acme%20Roofs%20%26%20Co)" +
        `?secret=${secret.base32()}&issuer=The%20Ledger&algorithm=SHA1&digits=6&period=30`,
    );
  });
});

describe("accepting a code", () => {
  const now = at(1_000_000_015);
  const current = totpStep(now);
  const codeAt = (step: number) => SixDigitCode.parse(totpCode(key, step, hmac))!;
  const check = (step: number, lastUsedStep: number | null) =>
    checkTotpCode({ secret, code: codeAt(step), lastUsedStep, now, hmac });

  it("takes one step either side and no more", () => {
    expect(check(current - 2, null)).toEqual({ outcome: "wrong" });
    expect(check(current - 1, null)).toEqual({ outcome: "accepted", step: current - 1 });
    expect(check(current, null)).toEqual({ outcome: "accepted", step: current });
    expect(check(current + 1, null)).toEqual({ outcome: "accepted", step: current + 1 });
    expect(check(current + 2, null)).toEqual({ outcome: "wrong" });
  });

  it("changes step at the 30th second", () => {
    expect(totpStep(at(59.999))).toBe(1);
    expect(totpStep(at(60))).toBe(2);
    expect(totpStep(at(60.001))).toBe(2);
  });

  it("accepts a code only for a step after the last one used", () => {
    expect(check(current, current - 1)).toEqual({ outcome: "accepted", step: current });
    expect(check(current, current)).toEqual({ outcome: "reused" });
    expect(check(current, current + 1)).toEqual({ outcome: "reused" });
  });

  it("spends the latest step when steps share a code", () => {
    const constant: HmacSha1 = () => new Uint8Array(20);
    const code = SixDigitCode.parse("000000")!;
    const result = (lastUsedStep: number | null) =>
      checkTotpCode({ secret, code, lastUsedStep, now, hmac: constant });
    expect(result(null)).toEqual({ outcome: "accepted", step: current + 1 });
    expect(result(current)).toEqual({ outcome: "accepted", step: current + 1 });
    expect(result(current + 1)).toEqual({ outcome: "reused" });
  });
});
