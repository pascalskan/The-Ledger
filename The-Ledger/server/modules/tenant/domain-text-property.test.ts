import { describe, expect, it } from "vitest";
import { InvalidValueError } from "./domain/errors";
import { Address, CompanyName, ContactEmail, ContactPhone, LegalName, WebsiteUrl } from "./domain/values";

// G1-47 for the value objects (Phase 1 spec §9): no accepted input can fail the column's CHECK.
// The predicates below restate the CHECKs of §3.3 and §3.4 and deliberately share nothing with the
// production code.

const SEED = 20261224;
const CASES_PER_FIELD = 4000;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const codePoints = (value: string) => Array.from(value).length;
const noControls = (value: string) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u.test(value);
// btrim() removes spaces only.
const freeText = (max: number) => (v: string) =>
  codePoints(v) >= 1 && codePoints(v) <= max && !v.startsWith(" ") && !v.endsWith(" ") && noControls(v);

const FIELDS = [
  { field: "name", make: (v: string) => new CompanyName(v), max: 200, check: freeText(200), seeds: ["Acme"] },
  { field: "legalName", make: (v: string) => new LegalName(v), max: 200, check: freeText(200), seeds: ["Acme"] },
  { field: "address", make: (v: string) => new Address(v), max: 500, check: freeText(500), seeds: ["1 High St"] },
  {
    field: "contactEmail",
    make: (v: string) => new ContactEmail(v),
    max: 254,
    check: (v: string) => codePoints(v) <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) && noControls(v),
    seeds: ["a@b.co", "@", ".", "a@b", "@b.co"],
  },
  {
    field: "contactPhone",
    make: (v: string) => new ContactPhone(v),
    max: 40,
    check: (v: string) => codePoints(v) <= 40 && /^[0-9+()./ -]+$/.test(v),
    seeds: ["+44 20", "(0)", "-./"],
  },
  {
    field: "website",
    make: (v: string) => new WebsiteUrl(v),
    max: 300,
    check: (v: string) => codePoints(v) <= 300 && /^https?:\/\/\S+$/.test(v) && noControls(v),
    seeds: ["https://x.co", "http://", "https://", "ftp://"],
  },
];

const PADDING = ["", " ", "  ", "\t", "\n", "\r\n", "\u00a0", "\u3000", "\ufeff"];
const ODD = [
  "a", "Z", "1", " ", "@", ".", "/", ":", "+", "-", "(", "\u00e9", "\u{1F600}", "\u00a0", "\u2003",
  "\u0000", "\u0001", "\t", "\n", "\u001f", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029", "\ud800",
];

describe.each(FIELDS)("edge inputs: $field", ({ field, make, max, check, seeds }) => {
  it("is either stored trimmed and satisfies the CHECK, or is refused", () => {
    const random = mulberry32(SEED);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
    let accepted = 0;
    let refused = 0;

    for (let index = 0; index < CASES_PER_FIELD; index++) {
      let core = pick(seeds);
      const length = pick([0, 1, max - 1, max, max + 1, Math.floor(random() * 12)]);
      const filler = pick(["a", "1", "\u{1F600}"]);
      if (random() < 0.5) core += filler.repeat(Math.max(0, length - codePoints(core)));
      for (let extra = Math.floor(random() * 3); extra > 0; extra--) {
        const at = Math.floor(random() * (core.length + 1));
        core = core.slice(0, at) + pick(ODD) + core.slice(at);
      }
      if (length === 0) core = "";
      const input = pick(PADDING) + core + pick(PADDING);
      const where = `seed ${SEED}, case ${index}, input ${JSON.stringify(input)}`;

      try {
        const stored = make(input).value;
        expect(stored, where).toBe(input.trim());
        expect(check(stored), where).toBe(true);
        accepted++;
      } catch (error) {
        expect(error, where).toBeInstanceOf(InvalidValueError);
        expect((error as InvalidValueError).field, where).toBe(field);
        refused++;
      }
    }

    expect(accepted).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(50);
  });

  it("never echoes the refused value", () => {
    for (const input of [`MARKER\u0001`, `MARKER${"x".repeat(max)}`]) {
      try {
        make(input);
        throw new Error("expected a refusal");
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidValueError);
        expect(JSON.stringify({ ...(error as object), message: (error as Error).message })).not.toContain("MARKER");
      }
    }
  });

  it("refuses 1 MB hostile values quickly", () => {
    const hostile = [
      `${"a".repeat(1e6)}@`,
      "@a.".repeat(3e5),
      " ".repeat(1e6),
      "1+".repeat(5e5),
      `http://${"a".repeat(1e6)}`,
      "\u{1F600}".repeat(5e5),
    ];
    const started = performance.now();
    for (const value of hostile) expect(() => make(value)).toThrow(InvalidValueError);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
