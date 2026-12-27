import { describe, expect, it } from "vitest";
import { InvalidValueError } from "./domain/errors";
import type { UserId } from "./domain/ids";
import { baseRateInForce, Rate, RATE_CURRENCY, type BaseRate } from "./domain/rate";

// Phase 3 spec §3.5: a rate is numeric(10,2) above zero, and which row is in force.

describe("Rate", () => {
  it.each([
    ["12", "12.00"],
    ["12.5", "12.50"],
    ["12.50", "12.50"],
    ["007.05", "7.05"],
    ["0.01", "0.01"],
    ["99999999.99", "99999999.99"],
  ])("writes %s as %s", (raw, text) => {
    expect(new Rate(raw).value).toBe(text);
    expect(String(new Rate(raw))).toBe(text);
  });

  it.each(["0", "0.00", "00000000.0"])("refuses zero written %s", (raw) => {
    expect(() => new Rate(raw)).toThrow(InvalidValueError);
  });

  it.each([
    "", " 1", "1 ", "-1", "+1", "1e3", "1,000", "1.", ".5", "1.005", "1.500", "100000000", "NaN",
    "Infinity", "0x10", "１２",
  ])("refuses %j", (raw) => {
    expect(() => new Rate(raw)).toThrow(InvalidValueError);
  });

  it.each([12.5, 12, null, undefined, {}])("refuses %j, which is not text", (raw) => {
    expect(() => new Rate(raw)).toThrow(InvalidValueError);
  });

  it("compares by amount, not as text", () => {
    expect(new Rate("9").compare(new Rate("10"))).toBe(-1);
    expect(new Rate("10").compare(new Rate("9.99"))).toBe(1);
    expect(new Rate("12.5").compare(new Rate("12.50"))).toBe(0);
    expect(new Rate("12.5").equals(new Rate("12.50"))).toBe(true);
    expect(new Rate("12.5").equals(new Rate("12.51"))).toBe(false);
  });

  it("is in pounds sterling", () => {
    expect(RATE_CURRENCY).toBe("GBP");
  });
});

describe("baseRateInForce", () => {
  const at = new Date("2026-03-01T12:00:00.000Z");
  const micros = BigInt(at.getTime()) * 1000n;
  const row = (rateId: string, offset: bigint, seq: bigint): BaseRate => ({
    rateId,
    workerId: "w1" as UserId,
    rate: new Rate("10"),
    currency: RATE_CURRENCY,
    setBy: "ceo" as UserId,
    setAtMicros: micros + offset,
    seq,
  });
  const inForce = (rows: BaseRate[]) => baseRateInForce(rows, micros)?.rateId ?? null;

  it("takes the newest row set at or before the moment, in any order", () => {
    const rows = [row("later", 5_000_000n, 3n), row("old", -9_000_000n, 1n), row("new", -1n, 2n)];
    expect(inForce(rows)).toBe("new");
    expect(inForce([...rows].reverse())).toBe("new");
  });

  it("counts a row set exactly at the moment, and not one a microsecond later", () => {
    expect(inForce([row("old", -1000n, 1n), row("exact", 0n, 2n)])).toBe("exact");
    expect(inForce([row("old", -1000n, 1n), row("after", 1n, 2n)])).toBe("old");
  });

  it("tells moments apart within one millisecond", () => {
    const rows = [row("old", -1000n, 1n), row("new", 400n, 2n)];
    expect(baseRateInForce(rows, micros + 900n)?.rateId).toBe("new");
    expect(baseRateInForce(rows, micros + 399n)?.rateId).toBe("old");
  });

  it("breaks equal set_at by seq, compared as a number", () => {
    expect(inForce([row("ten", -5n, 10n), row("nine", -5n, 9n)])).toBe("ten");
    expect(inForce([row("nine", -5n, 9n), row("ten", -5n, 10n)])).toBe("ten");
  });

  it("orders by set_at before seq", () => {
    expect(inForce([row("lowSeqNewer", -1n, 1n), row("highSeqOlder", -2n, 2n)])).toBe("lowSeqNewer");
  });

  it("applies the first row to a moment before it", () => {
    const rows = [row("second", 2000n, 2n), row("first", 1000n, 1n)];
    expect(inForce(rows)).toBe("first");
    expect(inForce([row("b", 1000n, 2n), row("a", 1000n, 1n)])).toBe("a");
  });

  it("refuses the rows of two workers, wherever the second one is", () => {
    const own = row("a", -2n, 1n);
    const other = { ...row("b", -1n, 2n), workerId: "w2" as UserId };
    expect(() => inForce([own, other])).toThrow("more than one worker");
    expect(() => inForce([other, own])).toThrow("more than one worker");
    // Also when the other worker's row would never be in force.
    expect(() => inForce([own, { ...other, setAtMicros: micros + 1n }])).toThrow("more than one worker");
  });

  it("answers null only when there is no row", () => {
    expect(inForce([])).toBeNull();
  });
});
