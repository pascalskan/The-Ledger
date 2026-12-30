import { describe, expect, it } from "vitest";
import { Money } from "./domain/money";
import { requiresCeo } from "./domain/requires-ceo";

const expense = (amount: string, over: { billable?: boolean; isDirect?: boolean; predecessorRequiredCeo?: boolean; currency?: string } = {}) =>
  requiresCeo({
    type: "expense",
    amount: new Money(amount, over.currency ?? "GBP"),
    billable: over.billable ?? false,
    isDirect: over.isDirect ?? false,
    predecessorRequiredCeo: over.predecessorRequiredCeo ?? false,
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

  it("takes a direct cost of any size", () => {
    expect(expense("0.01", { isDirect: true })).toBe(true);
  });

  it("keeps the correction or re-entry of a CEO-only expense, however small", () => {
    expect(expense("0.01", { predecessorRequiredCeo: true })).toBe(true);
  });

  it("is false for timesheets and reports", () => {
    expect(requiresCeo({ type: "timesheet" })).toBe(false);
    expect(requiresCeo({ type: "report" })).toBe(false);
  });

  it("takes another currency for the CEO, whatever the amount (D-37)", () => {
    for (const currency of ["EUR", "USD", "GBX"]) {
      for (const amount of ["0.01", "500.00", "900.00"]) {
        expect([currency, amount, expense(amount, { currency })]).toEqual([currency, amount, true]);
      }
    }
  });
});
