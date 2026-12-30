import { addMoney } from "./decimal";
import type { RecordType } from "./values";

// The job mini-ledger (§4.6). The database sums the current amounts by kind and currency; this puts
// those sums in their places. There is one total for everybody who may read it (D-50), and no margin:
// that needs invoiced revenue, which only D-07 adds.

export interface KindSum {
  readonly recordType: RecordType;
  readonly currency: string;
  readonly amount: string;
}

export interface OtherCurrency {
  readonly currency: string;
  readonly expenseCost: string;
  readonly rechargedExpenses: string;
}

export interface JobTotals {
  readonly currency: "GBP";
  readonly labourCost: string;
  readonly expenseCost: string;
  readonly materialsCost: string;
  readonly equipmentCost: string;
  readonly totalCost: string;
  /** What is marked to charge the client, and nothing else. */
  readonly rechargedExpenses: string;
  /** Lines `pending_inclusion`: today all of them. */
  readonly notYetInvoiced: string;
  readonly margin: null;
  readonly marginPercent: null;
  readonly marginUnavailableReason: "no_invoiced_line";
  readonly otherCurrencies: readonly OtherCurrency[];
}

export function jobTotals(sums: readonly KindSum[]): JobTotals {
  // Only expenses and their lines can be in another currency: anything else there is a fault.
  if (sums.some((s) => s.currency !== "GBP" && s.recordType !== "expense_entry" && s.recordType !== "invoice_line_item")) {
    throw new Error("Only a cost or its charge can be in another currency");
  }
  const of = (currency: string, recordType: RecordType): string =>
    sums
      .filter((sum) => sum.currency === currency && sum.recordType === recordType)
      .reduce((total, sum) => addMoney(total, sum.amount), "0.00");

  const labourCost = of("GBP", "timesheet_entry");
  const expenseCost = of("GBP", "expense_entry");
  const materialsCost = of("GBP", "inventory_mutation");
  const equipmentCost = of("GBP", "equipment_usage_record");
  const rechargedExpenses = of("GBP", "invoice_line_item");
  const others = [...new Set(sums.map((sum) => sum.currency))].filter((currency) => currency !== "GBP").sort();

  return {
    currency: "GBP",
    labourCost,
    expenseCost,
    materialsCost,
    equipmentCost,
    totalCost: [expenseCost, materialsCost, equipmentCost].reduce(addMoney, labourCost),
    rechargedExpenses,
    notYetInvoiced: rechargedExpenses,
    margin: null,
    marginPercent: null,
    marginUnavailableReason: "no_invoiced_line",
    otherCurrencies: others.map((currency) => ({
      currency,
      expenseCost: of(currency, "expense_entry"),
      rechargedExpenses: of(currency, "invoice_line_item"),
    })),
  };
}
