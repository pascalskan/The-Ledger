import { describe, expect, it } from "vitest";
import { equipmentAmount, materialAmount, timesheetAmount } from "./domain/amounts";
import { addMoney, divideRounded, fromUnits, parseDecimal, sameDecimal, subtractMoney, toUnits } from "./domain/decimal";

describe("decimals", () => {
  it("parses at the column's places and refuses what does not fit, numbers included", () => {
    expect(parseDecimal("rate", "007.5", { digits: 8, places: 2 })).toBe("7.50");
    for (const bad of ["1.234", "-1", "1e3", "", "1.", ".5", "123456789", 7, null]) {
      expect(() => parseDecimal("rate", bad, { digits: 8, places: 2 }), String(bad)).toThrow();
    }
  });

  it("compares by size, not by text, and reads either sign", () => {
    expect(sameDecimal("12.50", "12.5000")).toBe(true);
    expect(sameDecimal("12.50", "12.5001")).toBe(false);
    expect(toUnits("-0.05", 2)).toBe(-5n);
    expect(fromUnits(-5n, 2)).toBe("-0.05");
    expect(() => toUnits("1.005", 2)).toThrow();
  });

  it("rounds half away from zero", () => {
    expect([divideRounded(5n, 10n), divideRounded(-5n, 10n), divideRounded(4n, 10n)]).toEqual([1n, -1n, 0n]);
  });

  it("adds past what a number holds exactly", () => {
    expect(addMoney("9007199254740993.00", "0.01")).toBe("9007199254740993.01");
    expect(subtractMoney("0.10", "0.30")).toBe("-0.20");
  });
});

describe("the formulas of §3.1", () => {
  it("prices worked time, a half penny rounding up", () => {
    expect(timesheetAmount("10.01", 1800)).toBe("5.01");
    expect(timesheetAmount("20.0000", 28_800)).toBe("160.00");
    expect(timesheetAmount("0.01", 1)).toBe("0.00");
  });

  it("holds the largest quantity by the largest unit cost", () => {
    expect(materialAmount("999999999.999", "99999999.9999")).toBe("99999999999800000.00");
    expect(materialAmount("1.000", "0.0050")).toBe("0.01");
  });

  it("takes a per-use rate once and a per-hour rate by the minute", () => {
    expect(equipmentAmount("per_use", 600, "15.00")).toBe("15.00");
    expect(equipmentAmount("per_hour", 90, "15.00")).toBe("22.50");
    expect(equipmentAmount("per_hour", 1, "0.30")).toBe("0.01");
  });
});
