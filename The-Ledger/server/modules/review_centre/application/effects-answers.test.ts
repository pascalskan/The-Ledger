import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError } from "../../../platform";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { ApprovalRefused, checkedApplied, checkedRecords, checkedReportRecords, fromPort } from "./effects-answers";

const record = (recordType: string, recordId: string = randomUUID()) => ({ recordType, recordId });

describe("what the port throws", () => {
  const thrown = (error: unknown) => fromPort(() => Promise.reject(error));

  it("answers as given, and lets a business refusal and a fault of ours through", async () => {
    await expect(fromPort(async () => 7)).resolves.toBe(7);
    const unavailable = new AppError("APPROVAL_UNAVAILABLE", 503, "Try again later.");
    for (const error of [new ApprovalRefused("LOCATION_NOT_AVAILABLE", [1]), unavailable, new Error("down")]) {
      await expect(thrown(error)).rejects.toBe(error);
    }
  });

  it("turns what would ask something of the caller into a fault that carries no message of it", async () => {
    const notFound = new AppError("NOT_FOUND", 404, "Not found: 12.50");
    const badBody = z.string().safeParse(1).error;
    const badValue = new InvalidValueError("reason", "type", "Too long: 12.50");
    for (const error of [notFound, badBody, badValue, new RefusedError("FORBIDDEN")]) {
      await expect(thrown(error)).rejects.toThrow(/^The approval effects port failed with \w+$/);
    }
  });
});

describe("the records of an answer", () => {
  it("are a list of different records with at least so many of each type named", () => {
    const [one, two] = [record("timesheet_entry"), record("cost")];
    expect(checkedRecords([one, two], { timesheet_entry: 1 })).toEqual([one, two]);
    for (const [answer, what] of [
      [null, "a list of records"],
      [[record("x", "not-a-uuid")], "a list of records"],
      [[one, record("cost", one.recordId.toUpperCase())], "records that differ"],
      [[two], "timesheet_entry"],
    ] as const) {
      expect(() => checkedRecords(answer, { timesheet_entry: 1 })).toThrow(`answered without ${what}`);
    }
  });

  it("are for a report one for each line and no more, pointing at none without lines", () => {
    const [stock, equipment, other] = [record("inventory_mutation"), record("equipment_usage_record"), record("cost")];
    expect(checkedReportRecords([other, equipment, stock], 1, 1).destination).toEqual(equipment);
    expect(checkedReportRecords([other], 0, 0).destination).toBeNull();
    expect(() => checkedReportRecords([stock, record("inventory_mutation")], 1, 0)).toThrow("one record for each line");
  });
});

describe("what was applied", () => {
  const [chosen, elsewhere] = [randomUUID(), randomUUID()];
  const stock = (lineNo: number, locationId = chosen) => ({
    lineNo, locationId, locationName: "Store", unitCost: "1.00", currency: "GBP",
  });
  const equipment = (lineNo: number) => ({ lineNo, costModel: "per_use", costRate: "2", currency: "GBP" });

  it("has each of the report's lines once, at the location the reviewer chose", () => {
    const answer = { stockLines: [stock(1), stock(2, elsewhere)], equipmentLines: [equipment(1)] };
    expect(checkedApplied(answer, 2, 1, [{ lineNo: 1, locationId: chosen }])).toEqual(answer);
    expect(() => checkedApplied(answer, 2, 1, [{ lineNo: 2, locationId: chosen }])).toThrow("the chosen location");
    // An id is the same id in either case.
    const shouted = { ...answer, stockLines: [stock(1, chosen.toUpperCase() as typeof chosen), stock(2, elsewhere)] };
    expect(checkedApplied(shouted, 2, 1, [{ lineNo: 1, locationId: chosen }])).toEqual(shouted);
    for (const lines of [[stock(1)], [stock(1), stock(1)], [stock(1), stock(3)], [stock(0), stock(1)]]) {
      expect(() => checkedApplied({ ...answer, stockLines: lines }, 2, 1, [])).toThrow("each line once");
    }
    expect(() => checkedApplied({ ...answer, equipmentLines: [] }, 2, 1, [])).toThrow("each line once");
    for (const wrong of [
      {},
      { ...answer, extra: 1 },
      { ...answer, stockLines: [{ ...stock(1), unitCost: "-1.00" }, stock(2)] },
      { ...answer, stockLines: [{ ...stock(1), unitCost: "1,50" }, stock(2)] },
      { ...answer, equipmentLines: [{ ...equipment(1), costModel: "per_day" }] },
    ]) {
      expect(() => checkedApplied(wrong, 2, 1, [])).toThrow("what was applied");
    }
  });
});
