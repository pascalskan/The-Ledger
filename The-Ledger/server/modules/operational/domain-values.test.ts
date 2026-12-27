import { describe, expect, it } from "vitest";
import { ClientName, PaymentTermsDays, parseClientStatus, planClientStatus } from "./domain/client";
import { COUNTRY_CODES } from "./domain/country-codes";
import { InvalidValueError, SiteArchivedError, type InvalidValueRule } from "./domain/errors";
import { parseClientId, parseContactId, parseSiteId, parseUserId } from "./domain/ids";
import {
  AccessNotes,
  Address,
  ContactName,
  Coordinates,
  parseContactKind,
  parseSiteStatus,
  parseSiteType,
  planSiteStatus,
  SiteName,
  SITE_STATUSES,
  SITE_TYPES,
} from "./domain/site";
import { parseClassification, ProfileLabel } from "./domain/worker";

// Phase 3 spec §3.1.5, §3.2 to §3.4, §4.1, §4.2.

function refusal(build: () => unknown): [string, InvalidValueRule] {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidValueError);
    const { field, rule } = error as InvalidValueError;
    return [field, rule];
  }
  throw new Error("expected a refusal");
}

const astral = "\u{1F600}";
const ID = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

describe("text values", () => {
  it.each([
    ["ClientName", (v: unknown) => new ClientName(v), 200],
    ["SiteName", (v: unknown) => new SiteName(v), 200],
    ["ContactName", (v: unknown) => new ContactName(v), 200],
    ["AccessNotes", (v: unknown) => new AccessNotes(v), 4000],
    ["ProfileLabel", (v: unknown) => new ProfileLabel(v), 50],
  ])("%s trims, needs a value and counts code points", (_name, build, max) => {
    expect(build("  a \n").value).toBe("a");
    expect(build(astral.repeat(max)).value).toBe(astral.repeat(max));
    expect(refusal(() => build(astral.repeat(max + 1)))[1]).toBe("too_long");
    expect(refusal(() => build("a".repeat(max + 1)))[1]).toBe("too_long");
    expect(refusal(() => build(" \t\n "))[1]).toBe("required");
    expect(refusal(() => build(7))[1]).toBe("type");
    expect(refusal(() => build(null))[1]).toBe("type");
  });

  it.each(["\u0000", "\u0001", "\t", "\r", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029", "\ud800", "\udc00"])(
    "refuses %j inside a single-line and a multi-line value",
    (bad) => {
      expect(refusal(() => new ClientName(`a${bad}b`))).toEqual(["name", "forbidden_characters"]);
      expect(refusal(() => new AccessNotes(`a${bad}b`))).toEqual(["accessNotes", "forbidden_characters"]);
    },
  );

  it("allows a line feed only in a multi-line value", () => {
    expect(new AccessNotes("gate 4\ncode 12").value).toBe("gate 4\ncode 12");
    expect(refusal(() => new ClientName("a\nb"))[1]).toBe("forbidden_characters");
    expect(refusal(() => new ProfileLabel("a\nb"))[1]).toBe("forbidden_characters");
  });
});

describe("ids", () => {
  it("holds them in lower case", () => {
    expect(parseClientId(ID.toUpperCase())).toBe(ID);
    expect(parseSiteId(ID)).toBe(ID);
    expect(parseContactId(ID)).toBe(ID);
    expect(parseUserId("workerId", ID)).toBe(ID);
  });

  it.each(["", "x", `${ID} `, ` ${ID}`, `{${ID}}`, ID.replaceAll("-", ""), 1, null, undefined])(
    "refuses %j",
    (raw) => {
      expect(refusal(() => parseUserId("workerId", raw))).toEqual(["workerId", "format"]);
      expect(refusal(() => parseClientId(raw))).toEqual(["clientId", "format"]);
    },
  );
});

describe("codes", () => {
  it("knows the ten site types of SITE_DOMAIN", () => {
    expect([...SITE_TYPES]).toEqual([
      "office", "retail", "industrial", "residential", "healthcare",
      "educational", "hospitality", "outdoor", "mixed_use", "other",
    ]);
    for (const type of SITE_TYPES) expect(parseSiteType(type)).toBe(type);
  });

  it("matches codes exactly", () => {
    expect(parseClientStatus("inactive")).toBe("inactive");
    expect(parseSiteStatus("archived")).toBe("archived");
    expect(parseContactKind("emergency")).toBe("emergency");
    expect(parseClassification("contractor")).toBe("contractor");
    expect(refusal(() => parseClientStatus("archived"))[0]).toBe("status");
    expect(refusal(() => parseSiteType("Office"))[0]).toBe("siteType");
    expect(refusal(() => parseContactKind(" site"))[0]).toBe("kind");
    expect(refusal(() => parseClassification("subcontractor"))[0]).toBe("classification");
  });
});

describe("PaymentTermsDays", () => {
  it.each([0, 30, 365])("accepts %d", (days) => {
    expect(new PaymentTermsDays(days).value).toBe(days);
  });

  it.each([
    [-1, "out_of_range"],
    [366, "out_of_range"],
    [1.5, "type"],
    [Number.NaN, "type"],
    ["30", "type"],
    [null, "type"],
  ])("refuses %j", (days, rule) => {
    expect(refusal(() => new PaymentTermsDays(days))).toEqual(["paymentTermsDays", rule]);
  });
});

describe("Address", () => {
  const good = { street: " 1 High Street ", city: "Leeds", postcode: "LS1 1AA", country: "GB" };

  it("trims each part", () => {
    expect(new Address(good)).toMatchObject({ street: "1 High Street", city: "Leeds", country: "GB" });
  });

  it.each(["street", "city", "postcode"] as const)("needs a single-line %s", (part) => {
    expect(refusal(() => new Address({ ...good, [part]: "  " }))).toEqual([`address.${part}`, "required"]);
    expect(refusal(() => new Address({ ...good, [part]: "a\nb" }))).toEqual([
      `address.${part}`,
      "forbidden_characters",
    ]);
  });

  it.each(["UK", "ZZ", "gb", "GBR", "GB ", "", null])("refuses the country %j", (country) => {
    expect(refusal(() => new Address({ ...good, country }))).toEqual(["address.country", "format"]);
  });

  it("holds the 249 assigned country codes", () => {
    expect(COUNTRY_CODES.size).toBe(249);
    for (const code of COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/);
  });
});

describe("Coordinates", () => {
  it("takes both or neither", () => {
    expect(Coordinates.of(null, undefined)).toBeNull();
    expect(Coordinates.of(0, 0)).toMatchObject({ latitude: 0, longitude: 0 });
    expect(refusal(() => Coordinates.of(1, null))).toEqual(["longitude", "required"]);
    expect(refusal(() => Coordinates.of(undefined, 1))).toEqual(["latitude", "required"]);
  });

  it("keeps them in range", () => {
    expect(Coordinates.of(-90, -180)).not.toBeNull();
    expect(Coordinates.of(90, 180)).not.toBeNull();
    expect(refusal(() => Coordinates.of(90.0001, 0))).toEqual(["latitude", "out_of_range"]);
    expect(refusal(() => Coordinates.of(0, -180.0001))).toEqual(["longitude", "out_of_range"]);
    expect(refusal(() => Coordinates.of(Number.NaN, 0))).toEqual(["latitude", "type"]);
    expect(refusal(() => Coordinates.of(0, Number.POSITIVE_INFINITY))).toEqual(["longitude", "type"]);
    expect(refusal(() => Coordinates.of("1", 0))).toEqual(["latitude", "type"]);
  });
});

describe("status changes", () => {
  it("moves a client either way", () => {
    expect(planClientStatus("active", "inactive")).toEqual({ changed: true });
    expect(planClientStatus("inactive", "active")).toEqual({ changed: true });
    expect(planClientStatus("active", "active")).toEqual({ changed: false });
  });

  it("covers every pair of site statuses", () => {
    for (const current of SITE_STATUSES) {
      for (const target of SITE_STATUSES) {
        if (current === target) {
          expect(planSiteStatus(current, target)).toEqual({ changed: false });
        } else if (current === "archived") {
          expect(() => planSiteStatus(current, target)).toThrow(SiteArchivedError);
        } else {
          expect(planSiteStatus(current, target)).toEqual({ changed: true });
        }
      }
    }
  });
});
