import { describe, expect, it } from "vitest";
import {
  assertConfirmed,
  chargeAmounts,
  chargeStands,
  confirmationNeeded,
  decisionStep,
  flagsPay,
  isAboveShift,
  assertValuesFit,
  parseStated,
  planCorrection,
  raisesWorked,
  type Current,
  type RecordState,
  type ShiftLimits,
  type Values,
} from "./domain/correction";
import { InvalidValueError, RefusalError } from "./domain/errors";

const NOW = new Date("2026-03-10T12:00:00Z");
const LIMITS: ShiftLimits = { shiftSpanSeconds: 30_600, originalWorkedSeconds: 28_800 };

const sheet = (change: Partial<{ workedSeconds: number; billableSeconds: number; status: Current["status"] }> = {}): Current => ({
  status: change.status ?? "normalized",
  amount: change.status === "voided" ? "0.00" : "160.00",
  state: {
    recordType: "timesheet_entry",
    workedSeconds: change.workedSeconds ?? 28_800,
    billableSeconds: change.billableSeconds ?? change.workedSeconds ?? 28_800,
    rate: "20.0000",
  },
});
const usage = (costModel: "per_hour" | "per_use", status: Current["status"] = "normalized"): Current => ({
  status,
  amount: status === "voided" ? "0.00" : "15.00",
  state: { recordType: "equipment_usage_record", durationMinutes: status === "voided" ? 0 : 60, costModel, costRate: "15.00" },
});
const stock: Current = {
  status: "normalized",
  amount: "20.00",
  state: { recordType: "inventory_mutation", quantity: "10.000", unitCost: "2.0000" },
};
const expense = (status: Current["status"] = "normalized"): Current => ({
  status,
  amount: status === "voided" ? "0.00" : "185.00",
  state: { recordType: "expense_entry", category: "travel", dateIncurred: "2026-03-01", description: "Train" },
});

const adjust = (current: Current, values: Values) =>
  planCorrection("adjustment", current, values, current.state.recordType === "timesheet_entry" ? LIMITS : null);
const times = (state: RecordState) => {
  const s = state as Extract<RecordState, { recordType: "timesheet_entry" }>;
  return [s.workedSeconds, s.billableSeconds];
};
const code = (work: () => unknown): string => {
  try {
    work();
    return "accepted";
  } catch (error) {
    if (error instanceof RefusalError) return error.code;
    if (error instanceof InvalidValueError) return `400 ${error.field} ${error.rule}`;
    throw error;
  }
};

// As a request is read: what is stated, then whether it belongs to the record.
const parseValues = (
  kind: Parameters<typeof parseStated>[0],
  type: Parameters<typeof assertValuesFit>[0],
  raw: Readonly<Record<string, unknown>>,
  now: Date,
) => {
  const values = parseStated(kind, raw, now);
  assertValuesFit(type, values);
  return values;
};

describe("a request's values", () => {
  it("refuses a value of another kind, any value on a void, and each value beyond its limit", () => {
    const refused = (kind: "void" | "adjustment", type: Current["state"]["recordType"], raw: Record<string, unknown>) =>
      code(() => parseValues(kind, type, raw, NOW)).startsWith("400");
    expect(refused("void", "expense_entry", { amount: "1.00" })).toBe(true);
    expect(refused("adjustment", "invoice_line_item", { category: "travel" })).toBe(true);
    for (const [type, raw] of [
      ["timesheet_entry", { rate: "0.00" }],
      ["timesheet_entry", { rate: 12 }],
      ["timesheet_entry", { billableSeconds: 0 }],
      ["timesheet_entry", { workedSeconds: 1.5 }],
      ["inventory_mutation", { quantity: "0" }],
      ["equipment_usage_record", { durationMinutes: 0 }],
      ["expense_entry", { amount: "0.00" }],
      ["expense_entry", { category: "fuel" }],
      ["expense_entry", { dateIncurred: "2026-03-12" }],
      ["expense_entry", { description: "" }],
    ] as const) {
      expect.soft(refused("adjustment", type, raw), JSON.stringify(raw)).toBe(true);
    }
    expect(parseValues("adjustment", "inventory_mutation", { unitCost: "0", quantity: undefined }, NOW)).toEqual({
      unitCost: "0.0000",
    });
    expect(parseValues("void", "expense_entry", {}, NOW)).toEqual({});
  });
});

describe("a void", () => {
  it("is zero before any formula, keeps the unit value, and is refused twice", () => {
    const made = planCorrection("void", usage("per_use"), {}, null);
    expect(made).toEqual({
      amount: "0.00",
      state: { recordType: "equipment_usage_record", durationMinutes: 0, costModel: "per_use", costRate: "15.00" },
    });
    expect(times(planCorrection("void", sheet(), {}, LIMITS).state)).toEqual([0, 0]);
    expect(code(() => planCorrection("void", usage("per_use", "voided"), {}, null))).toBe("ALREADY_VOIDED");
  });
});

describe("an adjustment", () => {
  it("prices worked time, never billable time", () => {
    expect(adjust(sheet(), { billableSeconds: 3600 })).toMatchObject({ amount: "160.00" });
    expect(adjust(sheet(), { workedSeconds: 36_000 })).toMatchObject({ amount: "200.00" });
  });

  it("takes billable time up with worked time only where the two are equal now and none is stated", () => {
    expect(times(adjust(sheet(), { workedSeconds: 36_000 }).state)).toEqual([36_000, 36_000]);
    expect(times(adjust(sheet({ billableSeconds: 3600 }), { workedSeconds: 36_000 }).state)).toEqual([36_000, 3600]);
    expect(times(adjust(sheet(), { workedSeconds: 36_000, billableSeconds: 100 }).state)).toEqual([36_000, 100]);
  });

  it("never lowers billable time silently", () => {
    expect(code(() => adjust(sheet(), { workedSeconds: 3600 }))).toBe("BILLABLE_OUT_OF_RANGE");
    expect(times(adjust(sheet(), { workedSeconds: 3600, billableSeconds: 3600 }).state)).toEqual([3600, 3600]);
    expect(code(() => adjust(sheet(), { billableSeconds: 28_801 }))).toBe("BILLABLE_OUT_OF_RANGE");
  });

  it("holds worked time to the greatest of 16 hours, the shift and the first approval", () => {
    const at = (limits: ShiftLimits, workedSeconds: number) =>
      code(() => planCorrection("adjustment", sheet(), { workedSeconds }, limits));
    expect(at(LIMITS, 57_600)).toBe("accepted");
    expect(at(LIMITS, 57_601)).toBe("400 workedSeconds out_of_range");
    expect(at({ ...LIMITS, shiftSpanSeconds: 70_000 }, 70_000)).toBe("accepted");
    expect(at({ ...LIMITS, originalWorkedSeconds: 80_000 }, 80_000)).toBe("accepted");
    // A change of rate alone is never refused for the hours.
    expect(code(() => planCorrection("adjustment", sheet({ workedSeconds: 90_000 }), { rate: "21.00" }, LIMITS))).toBe(
      "accepted",
    );
  });

  it("must change something, by size, but a timesheet may record a reason alone", () => {
    expect(code(() => adjust(stock, { unitCost: "2.00", quantity: "10" }))).toBe("400 values unchanged");
    expect(code(() => adjust(sheet(), { rate: "20.00" }))).toBe("400 values unchanged");
    expect(code(() => adjust(expense(), {}))).toBe("400 values unchanged");
    expect(adjust(sheet(), {})).toMatchObject({ amount: "160.00" });
  });

  it("needs the values again after a void, and then puts the record back", () => {
    const gone = sheet({ status: "voided", workedSeconds: 0, billableSeconds: 0 });
    expect(code(() => adjust(gone, {}))).toBe("400 values required");
    expect(code(() => adjust(gone, { workedSeconds: 3600 }))).toBe("400 values required");
    expect(adjust(gone, { workedSeconds: 3600, billableSeconds: 3600 })).toMatchObject({ amount: "20.00" });
    expect(code(() => adjust(usage("per_use", "voided"), { costRate: "16.00" }))).toBe("400 values required");
    expect(adjust(usage("per_use", "voided"), { durationMinutes: 5 })).toMatchObject({ amount: "15.00" });
    expect(code(() => adjust(expense("voided"), { category: "other" }))).toBe("400 values required");
  });

  it("keeps the amount for minutes alone on a per-use rate, and keeps the amount of a change of text", () => {
    expect(adjust(usage("per_use"), { durationMinutes: 5 })).toMatchObject({ amount: "15.00" });
    expect(adjust(usage("per_hour"), { durationMinutes: 30 })).toMatchObject({ amount: "7.50" });
    expect(adjust(expense(), { description: "Taxi" })).toMatchObject({
      amount: "185.00",
      state: { category: "travel", description: "Taxi" },
    });
  });

  it("moves a charge above or below on its own", () => {
    const line: Current = { status: "normalized", amount: "185.00", state: { recordType: "invoice_line_item" } };
    expect(adjust(line, { amount: "200.00" })).toMatchObject({ amount: "200.00" });
  });
});

describe("what a correction says about pay and the charge", () => {
  const state = sheet().state;
  const changed = (values: Values) => adjust(sheet(), values).state;

  it("flags pay for a void, worked time or rate, even by less than a penny, and never for billable alone", () => {
    expect(flagsPay("adjustment", state, changed({ billableSeconds: 1 }))).toBe(false);
    expect(flagsPay("adjustment", state, changed({ workedSeconds: 28_801 }))).toBe(true);
    expect(flagsPay("adjustment", state, changed({ rate: "20.01" }))).toBe(true);
    expect(flagsPay("void", state, planCorrection("void", sheet(), {}, LIMITS).state)).toBe(true);
    expect(flagsPay("void", stock.state, stock.state)).toBe(false);
  });

  it("knows a raise and time above the shift", () => {
    expect(raisesWorked(state, changed({ workedSeconds: 28_801 }))).toBe(true);
    expect(raisesWorked(state, changed({ billableSeconds: 1 }))).toBe(false);
    expect([isAboveShift(30_600, 30_600), isAboveShift(30_601, 30_600)]).toEqual([false, true]);
  });

  it("says whether cost and charge differ, and whether a charge stays behind", () => {
    expect(chargeAmounts("5.00", "5.0000").chargeDiffers).toBe(false);
    expect(chargeAmounts("0.00", "5.00").chargeDiffers).toBe(true);
    expect(chargeStands("expense_entry", "5.00", "0.00", "5.00")).toBe(true);
    expect(chargeStands("expense_entry", "5.00", "5.00", "5.00")).toBe(false);
    expect(chargeStands("expense_entry", "5.00", "0.00", "0.00")).toBe(false);
    expect(chargeStands("expense_entry", "5.00", "0.00", null)).toBe(false);
    expect(chargeStands("invoice_line_item", "5.00", "0.00", "5.00")).toBe(false);
  });
});

describe("confirmations and decisions", () => {
  it("asks only when an adjustment reverses a void of hours or of a cost", () => {
    expect(confirmationNeeded("timesheet_entry", "adjustment", "voided")).toBe("overlaps");
    expect(confirmationNeeded("expense_entry", "adjustment", "voided")).toBe("costs");
    expect(confirmationNeeded("inventory_mutation", "adjustment", "voided")).toBeNull();
    expect(confirmationNeeded("invoice_line_item", "adjustment", "voided")).toBeNull();
    expect(confirmationNeeded("timesheet_entry", "adjustment", "adjusted")).toBeNull();
    expect(confirmationNeeded("timesheet_entry", "void", "normalized")).toBeNull();
  });

  it("refuses a missing name with its code and a name that is not asked for with 400", () => {
    expect(code(() => assertConfirmed("confirmedOverlaps", ["a", "b"], ["b", "a"]))).toBe("accepted");
    expect(code(() => assertConfirmed("confirmedOverlaps", ["a", "b"], ["a"]))).toBe("OVERLAP_NOT_CONFIRMED");
    expect(code(() => assertConfirmed("confirmedCosts", ["a"], []))).toBe("COST_NOT_CONFIRMED");
    expect(code(() => assertConfirmed("confirmedCosts", [], ["a"]))).toBe("400 confirmedCosts unknown");
    const many = Array.from({ length: 5001 }, (_, i) => String(i));
    expect(code(() => assertConfirmed("confirmedCosts", many, many))).toBe("400 confirmedCosts too_long");
  });

  it("decides once", () => {
    expect(decisionStep("pending", "approved")).toBe("decide");
    expect(decisionStep("rejected", "rejected")).toBe("repeat");
    expect(code(() => decisionStep("approved", "rejected"))).toBe("ALREADY_DECIDED");
  });
});
