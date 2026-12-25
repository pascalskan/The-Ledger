import { describe, expect, it } from "vitest";
import { CURRENCY_CODES } from "./domain/currency-codes";
import { InvalidValueError, type InvalidValueRule } from "./domain/errors";
import { OperatorIdentity, SCRIPT_COMMANDS } from "./domain/operator-identity";
import { PlanFlags, PlanLimits } from "./domain/plan";
import {
  Address,
  CompanyName,
  ContactEmail,
  ContactPhone,
  CurrencyCode,
  LegalName,
  LifecycleReason,
  PlanCode,
  WebsiteUrl,
} from "./domain/values";

// Phase 1 spec §4.1. These tests live outside domain/ because the boundary rule for domain/ has no
// exemption for test files.

function refusal(build: () => unknown): InvalidValueError {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidValueError);
    return error as InvalidValueError;
  }
  throw new Error("expected a refusal");
}

function expectRule(build: () => unknown, field: string, rule: InvalidValueRule): void {
  const error = refusal(build);
  expect({ field: error.field, rule: error.rule }).toEqual({ field, rule });
}

const astral = "\u{1F600}";

const FREE_TEXT = [
  { field: "name", make: (v: string) => new CompanyName(v), max: 200 },
  { field: "legalName", make: (v: string) => new LegalName(v), max: 200 },
  { field: "address", make: (v: string) => new Address(v), max: 500 },
  { field: "reason", make: (v: string) => new LifecycleReason(v), max: 500 },
];

describe.each(FREE_TEXT)("free text: $field", ({ field, make, max }) => {
  it("stores the trimmed value and is frozen", () => {
    const value = make("\t  Acme Ltd \u00a0\n");
    expect(value.value).toBe("Acme Ltd");
    expect(Object.isFrozen(value)).toBe(true);
  });

  it("refuses an empty or whitespace-only value", () => {
    for (const empty of ["", "   ", "\n\t", "\u00a0\u2028"]) {
      expectRule(() => make(empty), field, "required");
    }
  });

  it("counts code points, after trimming", () => {
    expect(make(astral.repeat(max)).value).toBe(astral.repeat(max));
    expect(make(`  ${"a".repeat(max)}  `).value).toHaveLength(max);
    expectRule(() => make(astral.repeat(max + 1)), field, "too_long");
    expectRule(() => make("a".repeat(max + 1)), field, "too_long");
  });

  it("refuses control characters, line separators, NUL and unpaired surrogates", () => {
    const forbidden = ["\u0000", "\u0001", "\t", "\n", "\u001f", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029", "\ud800", "\udc00"];
    for (const character of forbidden) {
      expectRule(() => make(`a${character}b`), field, "forbidden_characters");
    }
    // NEL is not whitespace to trim(), so it is refused at the ends as well.
    expectRule(() => make("\u0085Acme"), field, "forbidden_characters");
    expectRule(() => make("Acme\u0085"), field, "forbidden_characters");
  });

  it("refuses a value that is not a string", () => {
    for (const bad of [null, undefined, 7, {}]) {
      expectRule(() => make(bad as unknown as string), field, "type");
    }
  });
});

describe("contact email", () => {
  it.each(["a@b.co", "first.last+tag@sub.example.org", "a@b..co", `a@b.${astral}${astral}`, `${"a".repeat(249)}@b.co`])(
    "accepts %s",
    (value) => expect(new ContactEmail(` ${value} `).value).toBe(value),
  );

  it.each([
    "a",
    "@b.co",
    "a@",
    "a@b",
    "a@.co",
    "a@b.c",
    "a@b.c.d",
    "a@b.co.",
    `a@b.${astral}`,
    "a@@b.co",
    "a@b@c.co",
    "a b@c.co",
    "a@c .co",
    "a\u00a0b@c.co",
  ])("refuses %s", (value) => expectRule(() => new ContactEmail(value), "contactEmail", "format"));

  it("refuses more than 254 characters", () => {
    expectRule(() => new ContactEmail(`${"a".repeat(250)}@b.co`), "contactEmail", "too_long");
  });
});

describe("contact phone", () => {
  it.each(["+44 (0)20 7946-0000", "01/02.3", "9".repeat(40)])("accepts %s", (value) => {
    expect(new ContactPhone(value).value).toBe(value);
  });
  it.each(["phone", "+44 x1", "1\u00a02", "١٢٣"])("refuses %s", (value) => {
    expectRule(() => new ContactPhone(value), "contactPhone", "format");
  });
  it("refuses more than 40 characters", () => {
    expectRule(() => new ContactPhone("9".repeat(41)), "contactPhone", "too_long");
  });
});

describe("website", () => {
  it.each(["http://x", "https://example.co.uk/a?b=c#d", `https://${"a".repeat(292)}`])("accepts %s", (value) => {
    expect(new WebsiteUrl(value).value).toBe(value);
  });
  it.each(["example.com", "ftp://x", "HTTP://x", "https://", "https://a b", "https://a\u00a0b", "javascript:alert(1)"])(
    "refuses %s",
    (value) => expectRule(() => new WebsiteUrl(value), "website", "format"),
  );
  it("refuses more than 300 characters", () => {
    expectRule(() => new WebsiteUrl(`https://${"a".repeat(293)}`), "website", "too_long");
  });
});

describe("codes", () => {
  it("matches a plan code exactly, without trimming or case folding", () => {
    for (const good of ["standard", "a1", "a_b", `a${"b".repeat(49)}`]) {
      expect(new PlanCode(good).value).toBe(good);
    }
    for (const bad of ["a", "1a", "_a", "Standard", " standard", "standard\n", "a-b", `a${"b".repeat(50)}`]) {
      expectRule(() => new PlanCode(bad), "planCode", "format");
    }
    expectRule(() => new PlanCode(undefined as unknown as string), "planCode", "format");
  });

  it("accepts active ISO 4217 codes only", () => {
    for (const good of ["GBP", "EUR", "USD", "ZWG", "VES"]) expect(new CurrencyCode(good).value).toBe(good);
    // Unknown, mistyped, and withdrawn codes.
    for (const bad of ["ZZZ", "gbp", "GBPP", " GBP", "GB", "HRK", "SLL", "ZWL", "ANG", "BGN", "CUC"]) {
      expectRule(() => new CurrencyCode(bad), "defaultCurrency", "format");
    }
  });

  it("holds 155 three-letter codes", () => {
    expect(CURRENCY_CODES.size).toBe(155);
    for (const code of CURRENCY_CODES) expect(code).toMatch(/^[A-Z]{3}$/);
  });

  it.each(["XAF", "XOF", "XPF", "XCD", "XCG"])("accepts %s, legal tender where it is used", (code) => {
    expect(new CurrencyCode(code).value).toBe(code);
  });

  it.each(["BOV", "CHE", "CHW", "CLF", "COU", "MXV", "USN", "UYI", "UYW", "XAU", "XDR", "XTS", "XXX"])(
    "refuses %s, which is not money a company trades in",
    (code) => {
      expectRule(() => new CurrencyCode(code), "defaultCurrency", "format");
    },
  );
});

describe("operator identity", () => {
  const valid = {
    name: "  Jo O'Brien.x_y@z-1 ",
    hostAccount: "runner",
    scriptRunId: "123e4567-e89b-12d3-a456-426614174000",
    command: "suspend" as const,
  };

  it("trims the name and keeps the rest", () => {
    const identity = new OperatorIdentity(valid);
    expect({ ...identity }).toEqual({ ...valid, name: "Jo O'Brien.x_y@z-1" });
    expect(Object.isFrozen(identity)).toBe(true);
  });

  it("accepts every script command and an empty host account", () => {
    for (const command of SCRIPT_COMMANDS) {
      expect(new OperatorIdentity({ ...valid, command }).command).toBe(command);
    }
    expect(new OperatorIdentity({ ...valid, hostAccount: "" }).hostAccount).toBe("");
  });

  it("keeps the host account exactly as given", () => {
    for (const hostAccount of [" runner ", "   ", "DOMAIN\\jo", "Jos\u00e9 \u{1F600}"]) {
      expect(new OperatorIdentity({ ...valid, hostAccount }).hostAccount).toBe(hostAccount);
    }
  });

  it("refuses forbidden characters in the host account, at the ends as well", () => {
    const forbidden = ["\u0000", "\u0001", "\t", "\n", "\u001f", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029", "\ud800", "\udc00"];
    for (const character of forbidden) {
      for (const hostAccount of [`a${character}b`, `${character}ab`, `ab${character}`]) {
        expectRule(() => new OperatorIdentity({ ...valid, hostAccount }), "hostAccount", "forbidden_characters");
      }
    }
  });

  it.each([
    [{ name: "" }, "operator", "required"],
    [{ name: "a".repeat(101) }, "operator", "too_long"],
    [{ name: "a<b" }, "operator", "format"],
    [{ name: "José" }, "operator", "format"],
    [{ name: "a\nb" }, "operator", "forbidden_characters"],
    [{ hostAccount: "a".repeat(101) }, "hostAccount", "too_long"],
    [{ scriptRunId: "not-a-uuid" }, "scriptRunId", "format"],
    [{ command: "delete" as never }, "command", "format"],
  ] as const)("refuses %o", (change, field, rule) => {
    expectRule(() => new OperatorIdentity({ ...valid, ...change }), field, rule);
  });
});

describe("plan flags and limits", () => {
  it("accepts snake_case maps and returns a frozen copy", () => {
    const raw = { exports: true, job_costing: false };
    const flags = new PlanFlags(raw);
    expect(flags.values).toEqual(raw);
    expect(flags.values).not.toBe(raw);
    expect(Object.isFrozen(flags.values)).toBe(true);
    expect(new PlanLimits({ max_users: 0, max_jobs: 10 }).values).toEqual({ max_users: 0, max_jobs: 10 });
    expect(new PlanFlags({}).values).toEqual({});
  });

  it.each([null, [], "x", { Exports: true }, { "a-b": true }, { a__b: true }, { a: 1 }, { a: "true" }])(
    "refuses flags %o",
    (raw) => expectRule(() => new PlanFlags(raw), "featureFlags", "format"),
  );

  it.each([null, [], { a: -1 }, { a: 1.5 }, { a: "1" }, { a: true }, { a: 2 ** 53 }, { A: 1 }])(
    "refuses limits %o",
    (raw) => expectRule(() => new PlanLimits(raw), "limits", "format"),
  );

  it("refuses a prototype key taken from JSON", () => {
    expectRule(() => new PlanFlags(JSON.parse('{"__proto__": true}')), "featureFlags", "format");
  });
});
