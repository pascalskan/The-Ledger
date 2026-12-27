import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { DisplayName } from "./domain/display-name";
import { EmailAddress } from "./domain/email-address";
import { InvalidValueError, type InvalidValueRule } from "./domain/errors";
import { SixDigitCode } from "./domain/one-time-code";
import { Password } from "./domain/password";
import { RecoveryCode } from "./domain/recovery-code";
import { SecretToken } from "./domain/secret-token";
import { TotpSecret } from "./domain/totp";
import { parseRole } from "./domain/user";

// Phase 2 spec §4.1, §4.4, §6.2. Tests live outside domain/, as the tenant module's do.

function ruleOf(build: () => unknown): InvalidValueRule {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidValueError);
    return (error as InvalidValueError).rule;
  }
  throw new Error("expected a refusal");
}

const astral = "\u{1F600}";
const COMPANY = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

describe("EmailAddress", () => {
  it("trims and lower-cases", () => {
    expect(new EmailAddress("  Ann.Lee+x@Example.CO.UK\n").value).toBe("ann.lee+x@example.co.uk");
  });

  it("allows 253 and 254 characters and refuses 255", () => {
    const at = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;
    expect(new EmailAddress(at(253)).value).toHaveLength(253);
    expect(new EmailAddress(`  ${at(254)}  `).value).toHaveLength(254);
    expect(ruleOf(() => new EmailAddress(at(255)))).toBe("too_long");
  });

  it.each([
    "",
    "ann",
    "ann@",
    "@example.com",
    "ann@example",
    "ann@.com",
    "ann@example.c",
    "a@b@example.com",
    "a@b.co@c",
    "ann lee@example.com",
    "ann\u0000@example.com",
    "änn@example.com",
    "ann@exämple.com",
    // Kelvin sign: lower-cases to a plain "k".
    "\u212Aim@example.com",
  ])("refuses %j", (raw) => {
    expect(ruleOf(() => new EmailAddress(raw))).toBe("format");
  });

  it("accepts a two-letter ending and refuses a non-string", () => {
    expect(new EmailAddress("a@b.co").value).toBe("a@b.co");
    expect(ruleOf(() => new EmailAddress(1))).toBe("type");
  });
});

describe("DisplayName", () => {
  it("trims, and counts code points up to 200", () => {
    expect(new DisplayName("  Ann Lee ").value).toBe("Ann Lee");
    expect(new DisplayName("a").value).toBe("a");
    expect(new DisplayName(astral.repeat(199)).value).toBe(astral.repeat(199));
    expect(new DisplayName(astral.repeat(200)).value).toBe(astral.repeat(200));
    expect(ruleOf(() => new DisplayName(astral.repeat(201)))).toBe("too_long");
    expect(ruleOf(() => new DisplayName("   "))).toBe("required");
  });

  it("refuses forbidden characters", () => {
    for (const bad of ["a\u0000b", "a\nb", "a\u007fb", "a\u0080b", "a\u0085b", "a\u009fb", "a\u2028b", "a\ud800b"]) {
      expect(ruleOf(() => new DisplayName(bad))).toBe("forbidden_characters");
    }
  });
});

describe("Password being set", () => {
  it("needs at least 12 code points", () => {
    expect(ruleOf(() => Password.forSetting("a".repeat(11)))).toBe("too_short");
    expect(Password.forSetting("a".repeat(12)).reveal()).toBe("a".repeat(12));
    expect(Password.forSetting("a".repeat(13)).reveal()).toHaveLength(13);
    expect(ruleOf(() => Password.forSetting(astral.repeat(11)))).toBe("too_short");
    expect(Password.forSetting(astral.repeat(12)).reveal()).toBe(astral.repeat(12));
  });

  it("takes at most 72 bytes of UTF-8", () => {
    expect(Password.forSetting("a".repeat(71)).reveal()).toHaveLength(71);
    expect(Password.forSetting("a".repeat(72)).reveal()).toHaveLength(72);
    expect(ruleOf(() => Password.forSetting("a".repeat(73)))).toBe("too_long");
    expect(Password.forSetting(astral.repeat(18)).reveal()).toBe(astral.repeat(18));
    expect(ruleOf(() => Password.forSetting(`${astral.repeat(18)}a`))).toBe("too_long");
  });

  it("normalises to NFC before counting, and does not trim", () => {
    // "e" + combining acute is 3 bytes as typed and 2 in NFC.
    expect(Password.forSetting("e\u0301".repeat(36)).reveal()).toBe("\u00e9".repeat(36));
    expect(ruleOf(() => Password.forSetting("e\u0301".repeat(11)))).toBe("too_short");
    expect(Password.forSetting("  spaced out  ").reveal()).toBe("  spaced out  ");
  });

  it("refuses NUL, lone surrogates, non-strings and more than 256 characters raw", () => {
    expect(ruleOf(() => Password.forSetting(`${"a".repeat(12)}\u0000`))).toBe("forbidden_characters");
    expect(ruleOf(() => Password.forSetting(`${"a".repeat(12)}\udc00`))).toBe("forbidden_characters");
    expect(ruleOf(() => Password.forSetting(undefined))).toBe("type");
    // The NUL shows which check answered: at 256 the cap has passed it, at 257 it has not.
    expect(ruleOf(() => Password.forSetting(`\u0000${"a".repeat(254)}`))).toBe("forbidden_characters");
    expect(ruleOf(() => Password.forSetting(`\u0000${"a".repeat(255)}`))).toBe("forbidden_characters");
    expect(ruleOf(() => Password.forSetting(`\u0000${"a".repeat(256)}`))).toBe("too_long");
  });

  it("says what is wrong", () => {
    expect(() => Password.forSetting("short")).toThrow("Enter a password of at least 12 characters.");
  });
});

describe("Password being checked", () => {
  it("has no minimum, and is null when it cannot match", () => {
    expect(Password.forCheck("a")?.reveal()).toBe("a");
    expect(Password.forCheck("a".repeat(72))?.reveal()).toHaveLength(72);
    expect(Password.forCheck("a".repeat(73))).toBeNull();
    expect(Password.forCheck("e\u0301".repeat(36))?.reveal()).toBe("\u00e9".repeat(36));
    for (const bad of ["", "a\u0000", "a\ud800", "a".repeat(257), 12, null]) {
      expect(Password.forCheck(bad)).toBeNull();
    }
  });
});

describe("SecretToken", () => {
  const random = Uint8Array.from({ length: 32 }, (_, i) => i * 7 + 3);

  it("is the company id, a dot and 32 bytes in base64url", () => {
    const text = SecretToken.fromRandom(COMPANY, random).reveal();
    expect(text).toBe(`${COMPANY}.${Buffer.from(random).toString("base64url")}`);
    const parsed = SecretToken.parse(text);
    expect(parsed?.companyId).toBe(COMPANY);
    expect(parsed?.randomBytes()).toEqual(random);
  });

  it("refuses every other shape", () => {
    const body = Buffer.from(random).toString("base64url");
    const nonCanonical = `${"A".repeat(42)}B`;
    for (const bad of [
      "",
      body,
      `${COMPANY}.${body.slice(1)}`,
      `${COMPANY}.${body}A`,
      `${COMPANY}.${body}.x`,
      `${COMPANY}.${body.slice(0, 42)}=`,
      `${COMPANY}.${nonCanonical}`,
      `not-a-uuid.${body}`,
      `${COMPANY}.${"a".repeat(200)}`,
      5,
    ]) {
      expect(SecretToken.parse(bad)).toBeNull();
    }
    expect(() => SecretToken.fromRandom(COMPANY, random.slice(1))).toThrow(InvalidValueError);
    expect(() => SecretToken.fromRandom(COMPANY, new Uint8Array(33))).toThrow(InvalidValueError);
  });
});

describe("codes", () => {
  it("six digits: spaces removed, anything else null", () => {
    expect(SixDigitCode.parse(" 012 345 ")?.reveal()).toBe("012345");
    for (const bad of ["12345", "1234567", "12345a", "123-456", "", 123456]) {
      expect(SixDigitCode.parse(bad)).toBeNull();
    }
  });

  it("an e-mailed code keeps leading zeros", () => {
    expect(SixDigitCode.fromNumber(0).reveal()).toBe("000000");
    expect(SixDigitCode.fromNumber(42).reveal()).toBe("000042");
    expect(SixDigitCode.fromNumber(999_999).reveal()).toBe("999999");
    for (const bad of [-1, 1_000_000, 1.5]) expect(() => SixDigitCode.fromNumber(bad)).toThrow(RangeError);
    expect(SixDigitCode.fromNumber(42).matches(SixDigitCode.fromNumber(42))).toBe(true);
    expect(SixDigitCode.fromNumber(42).matches(SixDigitCode.fromNumber(43))).toBe(false);
  });

  it("recovery codes: 16 base32 characters shown in four groups", () => {
    const code = RecoveryCode.fromRandom(new Uint8Array(10).fill(255));
    expect(code.reveal()).toBe("7".repeat(16));
    expect(code.grouped()).toBe("7777-7777-7777-7777");
    expect(() => RecoveryCode.fromRandom(new Uint8Array(9))).toThrow(InvalidValueError);
    expect(() => RecoveryCode.fromRandom(new Uint8Array(11))).toThrow(InvalidValueError);
  });

  it("recovery codes are compared without spaces, hyphens or case", () => {
    expect(RecoveryCode.parse(" abcd-EFGH 2345-6777 ")?.reveal()).toBe("ABCDEFGH23456777");
    expect(RecoveryCode.parse("ABCDEFGH2345677")).toBeNull();
    expect(RecoveryCode.parse("ABCDEFGH234567777")).toBeNull();
    expect(RecoveryCode.parse("ABCDEFGH23456771")).toBeNull();
    // "ſ" upper-cases to "S".
    expect(RecoveryCode.parse("ABCDEFGH2345677ſ")).toBeNull();
    expect(RecoveryCode.parse(123456)).toBeNull();
  });
});

it.each([
  ["email", () => new EmailAddress("x")],
  ["displayName", () => new DisplayName("")],
  ["password", () => Password.forSetting("short")],
  ["role", () => parseRole("client")],
])("names the field %s on a refusal", (field, build) => {
  expect(build).toThrow(expect.objectContaining({ field }));
});

describe("no secret is shown (INV2-4)", () => {
  const nines = new Uint8Array(20).fill(9);
  const password = Password.forSetting("correct horse battery");
  const token = SecretToken.fromRandom(COMPANY, new Uint8Array(32).fill(9));
  const totp = new TotpSecret(nines);
  const code = SixDigitCode.fromNumber(135790);
  const recovery = RecoveryCode.fromRandom(nines.slice(0, 10));

  it.each([
    { secret: password, hidden: password.reveal() },
    { secret: token, hidden: token.reveal().split(".")[1] },
    { secret: totp, hidden: totp.base32() },
    { secret: code, hidden: code.reveal() },
    { secret: recovery, hidden: recovery.reveal() },
  ])("not in JSON, a string or an inspection", ({ secret, hidden }) => {
    const shown = [JSON.stringify({ secret }), String(secret), inspect(secret, { showHidden: true })].join();
    expect(shown).not.toContain(hidden);
    // Nor the bytes, as an inspection of a Uint8Array would print them.
    expect(shown).not.toContain("9, 9");
  });
});
