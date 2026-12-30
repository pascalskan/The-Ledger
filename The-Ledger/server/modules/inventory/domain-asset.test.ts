import { describe, expect, it } from "vitest";
import { may, mayAssignTo, mayEndAssignment, mayWithdraw, type ActorRole, type TargetFacts } from "./domain/access-policy";
import { ASSET_TYPES, isJobOpenForEquipment, isJobOver, parsePurchaseDate, requireAssetDescription } from "./domain/asset";
import { requireSameAssetAsk, type AssetAsked } from "./domain/asset-request";
import { parseAmount } from "./domain/decimal";

const person = (role: ActorRole) => ({ role, userId: "me" });
const targets: readonly TargetFacts[] = [
  { type: "worker" },
  { type: "job", pmId: "me", over: false },
  { type: "job", pmId: "other", over: false },
  { type: "job", pmId: "other", over: true },
  { type: "job", pmId: null, over: false },
  { type: "site", pmId: "me" },
  { type: "site", pmId: "other" },
  { type: "site", pmId: null },
];

describe("who may do what with equipment", () => {
  it("leaves writing the register to the CEO, and asking to a manager (D-43)", () => {
    for (const act of ["createAssets", "editAssets", "setAssetCosts", "retireAssets", "seeRateChanges"] as const) {
      expect([may("ceo", act), may("pm", act), may("worker", act)]).toEqual([true, false, false]);
    }
    expect([may("ceo", "askForAsset"), may("pm", "askForAsset"), may("worker", "askForAsset")]).toEqual([
      false, true, false,
    ]);
    for (const act of ["seeAssets", "assignAssets", "maintainAssets"] as const) {
      expect([may("ceo", act), may("pm", act), may("worker", act)]).toEqual([true, true, false]);
    }
  });

  it("gives a manager their own targets and any person, and takes back from a finished job (D-45)", () => {
    expect(targets.map((target) => mayAssignTo(person("pm"), target))).toEqual([
      true, true, false, false, false, true, false, false,
    ]);
    expect(targets.map((target) => mayEndAssignment(person("pm"), target))).toEqual([
      true, true, false, true, false, true, false, false,
    ]);
    for (const target of targets) {
      expect([mayAssignTo(person("ceo"), target), mayEndAssignment(person("worker"), target)]).toEqual([true, false]);
    }
  });
});

describe("withdrawing a request", () => {
  it("is the manager's who made it", () => {
    expect([
      mayWithdraw(person("pm"), { requestedBy: "me" }),
      mayWithdraw(person("pm"), { requestedBy: "other" }),
      mayWithdraw(person("ceo"), { requestedBy: "me" }),
    ]).toEqual([true, false, false]);
  });
});

describe("equipment values", () => {
  it("has the seven types of the frozen asset domain", () => {
    expect(ASSET_TYPES).toEqual([
      "cleaning_machine",
      "power_tool",
      "horticultural_machine",
      "safety_equipment",
      "security_equipment",
      "measurement_equipment",
      "other",
    ]);
  });

  it("keeps amounts as text with two decimals", () => {
    expect([parseAmount("costRate", "0"), parseAmount("costRate", "007.5")]).toEqual(["0.00", "7.50"]);
    expect(parseAmount("purchaseCost", "9999999999.99")).toBe("9999999999.99");
    for (const bad of ["-1", "1.234", "1e3", "", 1, "123456789"]) {
      expect(() => parseAmount("costRate", bad), String(bad)).toThrow();
    }
  });

  it("takes a real day only", () => {
    expect(parsePurchaseDate("2024-02-29")).toBe("2024-02-29");
    for (const bad of ["2026-02-29", "2026-13-01", "0000-01-01", "1/2/2026", null]) {
      expect(() => parsePurchaseDate(bad), String(bad)).toThrow();
    }
  });

  it("knows which jobs are open and which are over", () => {
    const all = ["draft", "scheduled", "active", "pending_closure", "closed", "cancelled"];
    expect(all.filter(isJobOpenForEquipment)).toEqual(["draft", "scheduled", "active"]);
    expect(all.filter(isJobOver)).toEqual(["closed", "cancelled"]);
  });

  it("asks what `other` is", () => {
    expect(() => requireAssetDescription("other", null)).toThrow();
    expect(() => requireAssetDescription("other", "A winch")).not.toThrow();
    expect(() => requireAssetDescription("measurement_equipment", null)).not.toThrow();
  });
});

describe("a repeated ask", () => {
  const asked: AssetAsked = {
    requestedBy: "me", kind: "rate", assetId: "a", name: null, type: null, description: null, serialNumber: null,
    purchaseDate: null, locationId: null, costModel: "per_use", costRate: "1.00", purchaseCost: null,
    againstRateId: "r", againstPurchaseCostId: null,
  };

  it("is the same person asking the same", () => {
    expect(() => requireSameAssetAsk(asked, { ...asked })).not.toThrow();
    for (const other of [{ requestedBy: "you" }, { assetId: "b" }, { costRate: "2.00" }, { againstRateId: "s" }]) {
      expect(() => requireSameAssetAsk(asked, { ...asked, ...other }), JSON.stringify(other)).toThrow("ID_IN_USE");
    }
    // A new asset has no asset until it is approved.
    const made = { ...asked, kind: "new_asset" as const };
    expect(() => requireSameAssetAsk(made, { ...made, assetId: null })).not.toThrow();
  });
});
