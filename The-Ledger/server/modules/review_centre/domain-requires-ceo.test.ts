import { describe, expect, it } from "vitest";
import { NotDecidedError } from "./domain/errors";
import { Money } from "./domain/money";
import { requiresCeo } from "./domain/requires-ceo";

const expense = (amount: string, over: { billable?: boolean; correctsCeoOnly?: boolean; currency?: string } = {}) =>
  requiresCeo({
    type: "expense",
    amount: new Money(amount, over.currency ?? "GBP"),
    billable: over.billable ?? false,
    correctsCeoOnly: over.correctsCeoOnly ?? false,
  });

describe("requires_ceo", () => {
  it("leaves £500.00 to a PM and takes £500.01", () => {
    expect(expense("0.01")).toBe(false);
    expect(expense("500.00")).toBe(false);
    expect(expense("500")).toBe(false);
    expect(expense("500.01")).toBe(true);
  });

  it("takes a billable expense of any size", () => {
    expect(expense("0.01", { billable: true })).toBe(true);
  });

  it("keeps the correction of a CEO-only expense, however small", () => {
    expect(expense("0.01", { correctsCeoOnly: true })).toBe(true);
  });

  it("is false for timesheets and reports", () => {
    expect(requiresCeo({ type: "timesheet" })).toBe(false);
    expect(requiresCeo({ type: "report" })).toBe(false);
  });

  it("answers neither way for another currency, whatever else is true (OQ4-11)", () => {
    for (const over of [{}, { billable: true }, { correctsCeoOnly: true }]) {
      for (const amount of ["1.00", "900.00"]) {
        expect(() => expense(amount, { ...over, currency: "EUR" })).toThrow(NotDecidedError);
      }
    }
  });
});
