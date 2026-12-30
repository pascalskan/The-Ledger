import { describe, expect, it } from "vitest";
import { requestColumns, stateColumns, valuesOf } from "./domain/correction-state";
import type { StoredRequest } from "./domain/read-model";
import type { RecordType } from "./domain/values";
import type { Values } from "./domain/correction";

// The values of a request go to its columns and come back as they were stated.

function stored(values: Values): StoredRequest {
  const columns = requestColumns(values);
  return {
    requestId: "r",
    kind: "adjustment",
    reason: "A reason of enough length",
    newQuantity: columns.quantity,
    newUnitValue: columns.unitValue,
    newWorkedSeconds: columns.workedSeconds,
    newAmount: columns.amount,
    newCategory: columns.category,
    newDateIncurred: columns.dateIncurred,
    newDescription: columns.description,
    baseSequence: 0,
    requestedBy: "u",
    requestedAt: new Date(0),
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
  };
}

describe("a request's values and columns", () => {
  const cases: readonly [RecordType, Values][] = [
    ["timesheet_entry", { workedSeconds: 3600, billableSeconds: 0, rate: "45.00" }],
    ["expense_entry", { amount: "10.50", category: "materials", dateIncurred: "2026-01-02", description: "Nails" }],
    ["inventory_mutation", { quantity: "1.500", unitCost: "2.0001" }],
    ["equipment_usage_record", { durationMinutes: 90, costRate: "12.00" }],
    ["invoice_line_item", { amount: "99.00" }],
  ];

  it.each(cases)("come back for %s", (recordType, values) => {
    expect(valuesOf(recordType, stored(values))).toEqual(values);
  });

  it("writes the whole state of a correction", () => {
    expect(
      stateColumns({ recordType: "timesheet_entry", workedSeconds: 7200, billableSeconds: 3600, rate: "30.00" }),
    ).toEqual({
      quantity: "3600",
      unitValue: "30.00",
      workedSeconds: 7200,
      category: null,
      dateIncurred: null,
      description: null,
    });
  });
});
