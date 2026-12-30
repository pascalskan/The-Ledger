import { describe, expect, it } from "vitest";
import {
  addQuantities,
  fromThousandths,
  isZero,
  negate,
  parseQuantity,
  parseUnitCost,
  thousandths,
  totalCost,
} from "./domain/decimal";
import { InvalidValueError, RefusedError } from "./domain/errors";
import { itemName, parseThreshold, requireDescription } from "./domain/item";
import { overLimit, REQUEST_LIMITS } from "./domain/limit";
import { checkLocationShape, checkReceives, clearsNegativeLevel } from "./domain/location";
import { alertFor, requireEnough, requireSameMovement, signedQuantity, type MovementFacts } from "./domain/movement";
import { planDecision, requireSameAsk } from "./domain/request";

const code = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof RefusedError) return error.code;
    if (error instanceof InvalidValueError) return `invalid ${error.field}`;
    throw error;
  }
  return "ok";
};

describe("quantities and money are text (§3, §4.4)", () => {
  it("keeps one canonical form, so that a repeat compares equal", () => {
    expect([parseQuantity("quantity", "5"), parseQuantity("quantity", "005.5"), parseQuantity("quantity", "0.001")]).toEqual([
      "5.000",
      "5.500",
      "0.001",
    ]);
    expect([parseUnitCost("unitCost", "0"), parseUnitCost("unitCost", "7391.17")]).toEqual(["0.0000", "7391.1700"]);
    expect(parseQuantity("quantity", "999999999.999")).toBe("999999999.999");
    expect(parseUnitCost("unitCost", "99999999.9999")).toBe("99999999.9999");
  });

  it.each(["0", "0.000", "-1", "1.0001", "1000000000", 5, "1e3", "", " 1", "NaN", null])(
    "refuses the quantity %j",
    (raw) => {
      expect(code(() => parseQuantity("quantity", raw))).toBe("invalid quantity");
    },
  );

  it.each(["-0.01", "1.00001", "100000000", 1, "Infinity"])("refuses the unit cost %j", (raw) => {
    expect(code(() => parseUnitCost("unitCost", raw))).toBe("invalid unitCost");
  });

  it("adds levels of either sign exactly, beyond the range of a number", () => {
    expect(addQuantities("-5.000", "5.000")).toBe("0.000");
    expect(isZero("0.000")).toBe(true);
    expect(addQuantities("999999999999999999.999", "0.001")).toBe("1000000000000000000.000");
    expect(negate("0.001")).toBe("-0.001");
    expect(fromThousandths(thousandths("-0.040"))).toBe("-0.040");
  });

  it("totals a movement to the penny, half a penny rounding away from zero", () => {
    expect(totalCost("-3.000", "7391.1700")).toBe("22173.51");
    expect(totalCost("0.005", "1.0000")).toBe("0.01");
    expect(totalCost("0.001", "4.9999")).toBe("0.00");
    expect(totalCost("999999999.999", "99999999.9999")).toBe("99999999999800000.00");
  });
});

describe("items and locations (§3.2, §3.3)", () => {
  it("checks text, the threshold and the description of an item of the category other", () => {
    expect(itemName("  Mop  ")).toBe("Mop");
    expect(code(() => itemName("a\u0007"))).toBe("invalid name");
    expect([parseThreshold(1), parseThreshold(50)]).toEqual([1, 50]);
    for (const bad of [0, 1.5, "3", -1, 2_147_483_648]) {
      expect(code(() => parseThreshold(bad))).toBe("invalid reorderThreshold");
    }
    expect(code(() => requireDescription("other", null))).toBe("invalid description");
    expect(code(() => requireDescription("other", "Tape"))).toBe("ok");
    expect(code(() => requireDescription("building_materials", null))).toBe("ok");
  });

  it("asks a site of a site store only, and allows a holder on a van only", () => {
    expect(code(() => checkLocationShape("site", null, null))).toBe("invalid siteId");
    expect(code(() => checkLocationShape("depot", "s", null))).toBe("invalid siteId");
    expect(code(() => checkLocationShape("depot", null, "w"))).toBe("invalid holderWorkerId");
    expect(code(() => checkLocationShape("vehicle", null, "w"))).toBe("ok");
  });
});

describe("goods into a closed place (§4.2)", () => {
  it("admits only what clears a negative level", () => {
    expect(clearsNegativeLevel("-5.000", "5.000")).toBe(true);
    expect(clearsNegativeLevel("-5.000", "6.000")).toBe(false);
    expect(clearsNegativeLevel("0.000", "0.001")).toBe(false);
  });

  const receives = (status: "active" | "inactive", siteArchived: boolean, level: string, incoming: string) =>
    code(() => checkReceives({ status, siteArchived, level, incoming }));

  it("refuses by what closed it, unless it clears", () => {
    expect(receives("active", false, "0.000", "5.000")).toBe("ok");
    expect(receives("inactive", false, "0.000", "5.000")).toBe("LOCATION_INACTIVE");
    expect(receives("inactive", true, "0.000", "5.000")).toBe("LOCATION_INACTIVE");
    expect(receives("active", true, "0.000", "5.000")).toBe("SITE_ARCHIVED");
    expect(receives("inactive", false, "-5.000", "5.000")).toBe("ok");
    expect(receives("active", true, "-5.000", "6.000")).toBe("SITE_ARCHIVED");
  });
});

describe("the low stock alert (§4.4)", () => {
  const alert = (
    change: Partial<Parameters<typeof alertFor>[0]> & { readonly quantity: string; readonly level: string },
  ) => alertFor({ kind: "writeoff", item: { active: true, threshold: 10 }, placeClosed: false, ...change });

  it("is raised once on the crossing: old at or above, new below", () => {
    expect(alert({ quantity: "-1.000", level: "9.000" })).toBe("below_threshold");
    expect(alert({ quantity: "-1.000", level: "8.000" })).toBeNull();
    expect(alert({ quantity: "-1.000", level: "10.000" })).toBeNull();
    expect(alert({ quantity: "5.000", level: "9.000" })).toBeNull();
  });

  it("is not raised for a discontinued item, none with no threshold, or a closed place", () => {
    const crossing = { quantity: "-1.000", level: "9.000" };
    expect(alert({ ...crossing, item: { active: false, threshold: 10 } })).toBeNull();
    expect(alert({ ...crossing, item: { active: true, threshold: null } })).toBeNull();
    expect(alert({ ...crossing, placeClosed: true })).toBeNull();
  });

  it("is `negative` for every usage below zero, with or without a threshold", () => {
    const usage = { kind: "usage" as const, quantity: "-1.000", level: "-3.000" };
    expect(alert({ ...usage, item: { active: false, threshold: null }, placeClosed: true })).toBe("negative");
    expect(alert({ quantity: "-1.000", level: "-1.000" })).toBeNull();
  });

  it("signs a movement by its kind, and refuses taking more than is there", () => {
    expect(signedQuantity("replenishment", "1.000")).toBe("1.000");
    expect(signedQuantity("transfer_in", "1.000")).toBe("1.000");
    expect(signedQuantity("transfer_out", "1.000")).toBe("-1.000");
    expect(signedQuantity("writeoff", "1.000")).toBe("-1.000");
    expect(code(() => requireEnough("1.000", "1.000"))).toBe("ok");
    expect(code(() => requireEnough("0.999", "1.000"))).toBe("INSUFFICIENT_STOCK");
    expect(code(() => requireEnough("-1.000", "0.001"))).toBe("INSUFFICIENT_STOCK");
  });
});

describe("repeats and decisions (§4.14, §4.17)", () => {
  const sent: MovementFacts = {
    kind: "replenishment",
    itemId: "i",
    locationId: "l",
    quantity: "1.000",
    note: null,
    recordedBy: "c",
    unitCost: "2.0000",
  };

  it("takes the same movement as a repeat, and anything else as the id in use", () => {
    expect(code(() => requireSameMovement(sent, sent))).toBe("ok");
    for (const change of [
      { kind: "writeoff" as const },
      { quantity: "2.000" },
      { note: "x" },
      { recordedBy: "p" },
      { unitCost: "3.0000" },
      { locationId: "m" },
    ]) {
      expect(code(() => requireSameMovement({ ...sent, ...change }, sent))).toBe("ID_IN_USE");
    }
    // A write-off's cost is the system's, not the sender's.
    const writeOff = { ...sent, kind: "writeoff" as const, unitCost: null };
    expect(code(() => requireSameMovement({ ...writeOff, unitCost: "9.0000" }, writeOff))).toBe("ok");
  });

  it("answers the same decision by the same person, and refuses any other on a decided request", () => {
    expect(planDecision("c", "approved", { status: "pending", decidedBy: null })).toEqual({ changed: true });
    expect(planDecision("c", "approved", { status: "approved", decidedBy: "c" })).toEqual({ changed: false });
    expect(code(() => planDecision("d", "approved", { status: "approved", decidedBy: "c" }))).toBe("REQUEST_NOT_PENDING");
    expect(code(() => planDecision("c", "declined", { status: "approved", decidedBy: "c" }))).toBe("REQUEST_NOT_PENDING");
    const asked = { requestedBy: "p", itemId: "i", locationId: "l", quantity: "1.000", reason: "gone" };
    expect(code(() => requireSameAsk(asked, asked))).toBe("ok");
    expect(code(() => requireSameAsk(asked, { ...asked, quantity: "2.000" }))).toBe("ID_IN_USE");
    expect(code(() => requireSameAsk(asked, { ...asked, requestedBy: "q" }))).toBe("ID_IN_USE");
  });
});

describe("the request limits (§4.17)", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const ago = (hours: number, count: number) =>
    Array.from({ length: count }, () => new Date(now.getTime() - hours * 3_600_000));

  it("refuses the 51st in a day and the 101st in a week, and says when to try again", () => {
    expect(overLimit(ago(1, 49), now, REQUEST_LIMITS)).toBeNull();
    expect(overLimit(ago(1, 50), now, REQUEST_LIMITS)).toEqual({ retryAfterSeconds: 23 * 3600, exceeded: ["24h"] });
    expect(overLimit(ago(48, 99), now, REQUEST_LIMITS)).toBeNull();
    expect(overLimit(ago(48, 100), now, REQUEST_LIMITS)?.exceeded).toEqual(["7d"]);
    expect(overLimit(ago(24, 50), now, REQUEST_LIMITS)).toBeNull();
  });
});
