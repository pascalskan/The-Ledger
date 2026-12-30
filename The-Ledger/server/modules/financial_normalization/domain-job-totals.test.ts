import { describe, expect, it } from "vitest";
import { jobTotals, type KindSum } from "./domain/job-totals";

const sum = (recordType: KindSum["recordType"], amount: string, currency = "GBP"): KindSum => ({
  recordType,
  currency,
  amount,
});

describe("the job mini-ledger (§4.6)", () => {
  it("is the prototype's seeded job: four costs, the recharge, and no margin", () => {
    const totals = jobTotals([
      sum("timesheet_entry", "896.00"),
      sum("inventory_mutation", "84.00"),
      sum("equipment_usage_record", "1200.00"),
      sum("expense_entry", "185.00"),
      sum("invoice_line_item", "185.00"),
    ]);
    expect(totals).toEqual({
      currency: "GBP",
      labourCost: "896.00",
      expenseCost: "185.00",
      materialsCost: "84.00",
      equipmentCost: "1200.00",
      totalCost: "2365.00",
      rechargedExpenses: "185.00",
      notYetInvoiced: "185.00",
      margin: null,
      marginPercent: null,
      marginUnavailableReason: "no_invoiced_line",
      otherCurrencies: [],
    });
  });

  it("lists another currency apart and adds it to nothing", () => {
    const totals = jobTotals([
      sum("expense_entry", "1.00"),
      sum("expense_entry", "7.00", "USD"),
      sum("invoice_line_item", "8.00", "EUR"),
    ]);
    expect(totals.totalCost).toBe("1.00");
    expect(totals.rechargedExpenses).toBe("0.00");
    expect(totals.otherCurrencies).toEqual([
      { currency: "EUR", expenseCost: "0.00", rechargedExpenses: "8.00" },
      { currency: "USD", expenseCost: "7.00", rechargedExpenses: "0.00" },
    ]);
    expect(() => jobTotals([sum("timesheet_entry", "1.00", "EUR")])).toThrow();
  });
});
