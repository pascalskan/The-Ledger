import { describe, expect, it } from "vitest";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { planCorrection, type Current, type RecordState } from "./domain/correction";
import { recordEventOf, stockChange } from "./domain/correction-events";

// §7: the correction types, and the signed change a correction makes to a count (§4.8, D-51).

const place = { stockItemId: "item", locationId: "van" };
const stock = (quantity: string, unitCost = "1.5000"): RecordState => ({
  recordType: "inventory_mutation",
  quantity,
  unitCost,
});

describe("the change to a count", () => {
  it("is previous minus corrected, signed, to the record's own item and place", () => {
    expect(stockChange(stock("10.000"), stock("8"), place)).toEqual({ ...place, quantity: "2.000" });
    expect(stockChange(stock("8"), stock("10.000"), place)).toEqual({ ...place, quantity: "-2.000" });
    expect(stockChange(stock("0.000"), stock("0.001"), place)).toEqual({ ...place, quantity: "-0.001" });
    expect(stockChange(stock("999999999.999"), stock("0.000"), place)?.quantity).toBe("999999999.999");
  });

  it("is nothing where the quantity is the same, however written, and for every other record", () => {
    expect(stockChange(stock("2.500"), stock("2.5", "9.0000"), place)).toBeNull();
    const used: RecordState = {
      recordType: "equipment_usage_record",
      durationMinutes: 90,
      costModel: "per_hour",
      costRate: "15.00",
    };
    expect(stockChange(used, { ...used, durationMinutes: 0 }, null)).toBeNull();
    expect(stockChange({ recordType: "invoice_line_item" }, { recordType: "invoice_line_item" }, null)).toBeNull();
  });

  it("follows a void, a reinstatement and a change of cost as the plan says each", () => {
    const run = (kind: "void" | "adjustment", current: Current, values: object) => {
      const planned = planCorrection(kind, current, values, null);
      return stockChange(current.state, planned.state, place)?.quantity ?? null;
    };
    const counted: Current = { status: "normalized", amount: "3.75", state: stock("2.500") };
    expect(run("void", counted, {})).toBe("2.500");
    expect(run("adjustment", { status: "voided", amount: "0.00", state: stock("0.000") }, { quantity: "3.000" })).toBe(
      "-3.000",
    );
    expect(run("adjustment", counted, { unitCost: "2.0000" })).toBeNull();
  });

  it("names the event of the record by the kind", () => {
    expect([recordEventOf("void"), recordEventOf("adjustment")].map((name) => EVENT_CATALOGUE[name].type)).toEqual([
      "VoidRecordCreated",
      "AdjustmentRecordCreated",
    ]);
  });
});

describe("the correction types", () => {
  it("are those of the plan, each of a job", () => {
    const audit = Object.values(AUDIT_CATALOGUE).filter((entry) => /correction|request/.test(entry.type));
    expect(audit.map((entry) => entry.type)).toEqual([
      "void_request_created",
      "adjustment_request_created",
      "correction_approved",
      "correction_rejected",
      "payroll_record_correction_required",
    ]);
    const events = Object.values(EVENT_CATALOGUE).filter((event) => /Correction|VoidRecord|AdjustmentRecord/.test(event.type));
    expect(events.map((event) => event.type)).toEqual([
      "CorrectionRequestCreated",
      "CorrectionApproved",
      "CorrectionRejected",
      "VoidRecordCreated",
      "AdjustmentRecordCreated",
    ]);
    expect([...audit, ...events].every((type) => type.jobRequired)).toBe(true);
  });
});
