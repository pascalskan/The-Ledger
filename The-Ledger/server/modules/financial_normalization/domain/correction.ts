import { equipmentAmount, materialAmount, timesheetAmount } from "./amounts";
import { isZero, parseDecimal, sameDecimal, subtractMoney, toUnits, MONEY_SCALE } from "./decimal";
import { InvalidValueError, RefusalError, type FieldName } from "./errors";
import { cleanLines } from "./text-rule";
import {
  canVoid,
  latestExpenseDate,
  parseDate,
  EXPENSE_CATEGORIES,
  type CorrectionKind,
  type CostModel,
  type ExpenseCategory,
  type RecordStatus,
  type RecordType,
  type RequestStatus,
} from "./values";

// Corrections (§4.7). One function, `planCorrection`, says what a record becomes: the request, the
// detail shown before approval and the approval itself use it, and the database's trigger repeats it.

/** The worked ceiling of any correction, unless the shift or the entry was already longer (§4.7). */
const SIXTEEN_HOURS = 57_600;
/** The largest whole number an `integer` column holds. */
const INTEGER_MAX = 2_147_483_647;
/** How many ids an approval may name, as in Phases 3 and 4. */
export const MAX_CONFIRMED = 5_000;

/** The values of one record that a correction can change. The amount is beside them. */
export type RecordState =
  | { readonly recordType: "timesheet_entry"; readonly workedSeconds: number; readonly billableSeconds: number; readonly rate: string }
  | { readonly recordType: "inventory_mutation"; readonly quantity: string; readonly unitCost: string }
  | {
      readonly recordType: "equipment_usage_record";
      readonly durationMinutes: number;
      readonly costModel: CostModel;
      readonly costRate: string;
    }
  | {
      readonly recordType: "expense_entry";
      readonly category: ExpenseCategory;
      readonly dateIncurred: string;
      readonly description: string;
    }
  | { readonly recordType: "invoice_line_item" };

/** What a record is now: its latest correction, or itself as approved (§3.5). */
export interface Current {
  readonly status: RecordStatus;
  readonly amount: string;
  readonly state: RecordState;
}

/** The values a request states. A value not stated stays. */
export interface Values {
  readonly workedSeconds?: number;
  readonly billableSeconds?: number;
  readonly rate?: string;
  readonly quantity?: string;
  readonly unitCost?: string;
  readonly durationMinutes?: number;
  readonly costRate?: string;
  readonly amount?: string;
  readonly category?: ExpenseCategory;
  readonly dateIncurred?: string;
  readonly description?: string;
}

const STATED: Record<RecordType, readonly (keyof Values)[]> = {
  timesheet_entry: ["workedSeconds", "billableSeconds", "rate"],
  inventory_mutation: ["quantity", "unitCost"],
  equipment_usage_record: ["durationMinutes", "costRate"],
  expense_entry: ["amount", "category", "dateIncurred", "description"],
  invoice_line_item: ["amount"],
};

function count(field: FieldName, raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
    throw new InvalidValueError(field, "type", "Enter a whole number.");
  }
  if (raw < 1 || raw > INTEGER_MAX) throw new InvalidValueError(field, "out_of_range", "Enter a number of 1 or more.");
  return raw;
}

function above(field: FieldName, value: string): string {
  if (isZero(value)) {
    throw new InvalidValueError(field, "out_of_range", "Enter a value above zero. To reach zero, void the record.");
  }
  return value;
}

/** Each value's limit, that of its source column (§4.7). `now` dates a cost. */
const PARSE: { readonly [Name in keyof Values]-?: (raw: unknown, now: Date) => NonNullable<Values[Name]> } = {
  workedSeconds: (raw) => count("workedSeconds", raw),
  billableSeconds: (raw) => count("billableSeconds", raw),
  rate: (raw) => above("rate", parseDecimal("rate", raw, { digits: 8, places: 2 })),
  quantity: (raw) => above("quantity", parseDecimal("quantity", raw, { digits: 9, places: 3 })),
  unitCost: (raw) => parseDecimal("unitCost", raw, { digits: 8, places: 4 }),
  durationMinutes: (raw) => count("durationMinutes", raw),
  costRate: (raw) => parseDecimal("costRate", raw, { digits: 8, places: 2 }),
  amount: (raw) => above("amount", parseDecimal("amount", raw, { digits: 10, places: 2 })),
  category: (raw) => {
    const category = EXPENSE_CATEGORIES.find((candidate) => candidate === raw);
    if (category === undefined) throw new InvalidValueError("category", "format", "Choose one of the options.");
    return category;
  },
  dateIncurred: (raw, now) => {
    const value = parseDate("dateIncurred", raw);
    if (value > latestExpenseDate(now)) {
      throw new InvalidValueError("dateIncurred", "out_of_range", "Enter a date that is not in the future.");
    }
    return value;
  },
  description: (raw) => cleanLines("description", raw, 1, 500),
};

/**
 * The shape and limits of the values sent, whatever the record: a void states none. Whether each
 * belongs to the record is asked once the record is read.
 */
export function parseStated(kind: CorrectionKind, raw: Readonly<Record<string, unknown>>, now: Date): Values {
  const given = Object.entries(raw).filter(([, value]) => value !== undefined);
  if (kind === "void" && given.length > 0) {
    throw new InvalidValueError("values", "not_allowed", "A void states no values.");
  }
  return Object.fromEntries(
    given.map(([name, value]) => {
      if (!Object.hasOwn(PARSE, name)) throw foreign();
      return [name, PARSE[name as keyof Values](value, now)];
    }),
  );
}

const foreign = () =>
  new InvalidValueError("values", "not_allowed", "That value does not belong to this kind of record.");

export function assertValuesFit(recordType: RecordType, values: Values): void {
  if (Object.keys(values).some((name) => !STATED[recordType].includes(name as keyof Values))) throw foreign();
}

/** Both of the above: a value of another record type, or any on a void, is refused. */
export function parseValues(
  kind: CorrectionKind,
  recordType: RecordType,
  raw: Readonly<Record<string, unknown>>,
  now: Date,
): Values {
  const values = parseStated(kind, raw, now);
  assertValuesFit(recordType, values);
  return values;
}

/** Why a correction was asked for, and why one was rejected: mandatory (§3.4). */
export const correctionReason = (raw: unknown): string => cleanLines("reason", raw, 10, 1000);
export const decisionNote = (raw: unknown): string => cleanLines("decisionNote", raw, 10, 1000);

/** What a timesheet entry's worked time is measured against. */
export interface ShiftLimits {
  /** From the shift's start to its end, rounded up to a second. */
  readonly shiftSpanSeconds: number;
  /** As first approved. */
  readonly originalWorkedSeconds: number;
}

export interface Planned {
  readonly amount: string;
  /** Corrected amount less current amount. */
  readonly delta: string;
  /** The state after the correction. A void's quantities are zero; its unit value is unchanged. */
  readonly state: RecordState;
}

function requireStated(values: Values, names: readonly (keyof Values)[]): void {
  if (names.some((name) => values[name] === undefined)) {
    throw new InvalidValueError("values", "required", "A voided record needs its values stated again.");
  }
}

const DECIMALS: ReadonlySet<string> = new Set(["rate", "unitCost", "costRate", "quantity", "amount"]);

/** Whether a stated value differs from the current one, by size for the decimals. */
function changes(values: Values, current: Current): boolean {
  const now: Readonly<Record<string, unknown>> = { ...current.state, amount: current.amount };
  return Object.entries(values).some(([name, value]) =>
    DECIMALS.has(name) ? !sameDecimal(value as string, now[name] as string) : value !== now[name],
  );
}

function voided(state: RecordState): RecordState {
  switch (state.recordType) {
    case "timesheet_entry":
      return { ...state, workedSeconds: 0, billableSeconds: 0 };
    case "inventory_mutation":
      return { ...state, quantity: "0.000" };
    case "equipment_usage_record":
      return { ...state, durationMinutes: 0 };
    case "expense_entry":
    case "invoice_line_item":
      return state;
  }
}

function adjusted(current: Current, values: Values, limits: ShiftLimits | null): { amount: string; state: RecordState } {
  const state = current.state;
  const isVoided = current.status === "voided";
  switch (state.recordType) {
    case "timesheet_entry": {
      if (limits === null) throw new Error("A timesheet correction needs its shift limits");
      if (isVoided) requireStated(values, ["workedSeconds", "billableSeconds"]);
      const workedSeconds = values.workedSeconds ?? state.workedSeconds;
      const ceiling = Math.max(SIXTEEN_HOURS, limits.shiftSpanSeconds, limits.originalWorkedSeconds);
      if (values.workedSeconds !== undefined && workedSeconds > ceiling) {
        throw new InvalidValueError("workedSeconds", "out_of_range", "That is more worked time than this entry can hold.");
      }
      // A raise takes billable time with it where the two are equal now (§4.7, D-47).
      const follows = workedSeconds > state.workedSeconds && state.billableSeconds === state.workedSeconds;
      const billableSeconds = values.billableSeconds ?? (follows ? workedSeconds : state.billableSeconds);
      if (billableSeconds > workedSeconds) {
        throw new RefusalError("BILLABLE_OUT_OF_RANGE", "Billable time cannot be above the time worked.");
      }
      const rate = values.rate ?? state.rate;
      return { amount: timesheetAmount(rate, workedSeconds), state: { ...state, workedSeconds, billableSeconds, rate } };
    }
    case "inventory_mutation": {
      if (isVoided) requireStated(values, ["quantity"]);
      const quantity = values.quantity ?? state.quantity;
      const unitCost = values.unitCost ?? state.unitCost;
      return { amount: materialAmount(quantity, unitCost), state: { ...state, quantity, unitCost } };
    }
    case "equipment_usage_record": {
      if (isVoided) requireStated(values, ["durationMinutes"]);
      const durationMinutes = values.durationMinutes ?? state.durationMinutes;
      const costRate = values.costRate ?? state.costRate;
      return {
        amount: equipmentAmount(state.costModel, durationMinutes, costRate),
        state: { ...state, durationMinutes, costRate },
      };
    }
    case "expense_entry": {
      if (isVoided) requireStated(values, ["amount"]);
      return {
        amount: values.amount ?? current.amount,
        state: {
          ...state,
          category: values.category ?? state.category,
          dateIncurred: values.dateIncurred ?? state.dateIncurred,
          description: values.description ?? state.description,
        },
      };
    }
    case "invoice_line_item": {
      if (isVoided) requireStated(values, ["amount"]);
      return { amount: values.amount ?? current.amount, state };
    }
  }
}

/**
 * What the record becomes, or why not. `values` are those of `parseValues`; `limits` is for a
 * timesheet entry and null otherwise.
 */
export function planCorrection(
  kind: CorrectionKind,
  current: Current,
  values: Values,
  limits: ShiftLimits | null,
): Planned {
  if (kind === "void") {
    if (!canVoid(current.status)) throw new RefusalError("ALREADY_VOIDED", "This record is already voided.");
    return { amount: "0.00", delta: subtractMoney("0.00", current.amount), state: voided(current.state) };
  }
  // A timesheet adjustment may state nothing and record its reason alone, unless the entry is voided.
  const reasonAlone =
    current.state.recordType === "timesheet_entry" && current.status !== "voided" && Object.keys(values).length === 0;
  const next = adjusted(current, values, limits);
  if (!reasonAlone && current.status !== "voided" && !changes(values, current)) {
    throw new InvalidValueError("values", "unchanged", "Change something, or void the record.");
  }
  return { ...next, delta: subtractMoney(next.amount, current.amount) };
}

/** Pay is flagged by a void, or a change of worked time or rate; never by billable time alone (§4.9). */
export function flagsPay(kind: CorrectionKind, before: RecordState, after: RecordState): boolean {
  if (before.recordType !== "timesheet_entry" || after.recordType !== "timesheet_entry") return false;
  return kind === "void" || before.workedSeconds !== after.workedSeconds || !sameDecimal(before.rate, after.rate);
}

/** More time than from the shift's start to its end (§4.7, §4.9). */
export const isAboveShift = (workedSeconds: number, shiftSpanSeconds: number): boolean =>
  workedSeconds > shiftSpanSeconds;

export const raisesWorked = (before: RecordState, after: RecordState): boolean =>
  before.recordType === "timesheet_entry" &&
  after.recordType === "timesheet_entry" &&
  after.workedSeconds > before.workedSeconds;

/** A cost and its client charge are corrected apart; this only says whether they differ (D-49). */
export interface ChargeAmounts {
  readonly expenseAmount: string;
  readonly chargeAmount: string;
  readonly chargeDiffers: boolean;
}

export const chargeAmounts = (expenseAmount: string, chargeAmount: string): ChargeAmounts => ({
  expenseAmount,
  chargeAmount,
  chargeDiffers: !sameDecimal(expenseAmount, chargeAmount),
});

/** A correction of the cost changes its amount and leaves a charge above 0 as it is (§6.2). */
export const chargeStands = (
  recordType: RecordType,
  currentAmount: string,
  resultingAmount: string,
  chargeAmount: string | null,
): boolean =>
  recordType === "expense_entry" &&
  chargeAmount !== null &&
  toUnits(chargeAmount, MONEY_SCALE) > 0n &&
  !sameDecimal(currentAmount, resultingAmount);

/** Reversing a void of hours or of a cost asks the approver to name what may now count twice (§4.7). */
export function confirmationNeeded(
  recordType: RecordType,
  kind: CorrectionKind,
  status: RecordStatus,
): "overlaps" | "costs" | null {
  if (kind !== "adjustment" || status !== "voided") return null;
  if (recordType === "timesheet_entry") return "overlaps";
  return recordType === "expense_entry" ? "costs" : null;
}

/**
 * The names given against those that must be: a name that is not one of them is `400`, a missing one
 * `409`. `required` is empty for every other kind of approval, so that any name there is refused.
 */
export function assertConfirmed(
  field: "confirmedOverlaps" | "confirmedCosts",
  required: readonly string[],
  named: readonly string[],
  /** What a `409` shows, so that the approver can name them. */
  records: readonly Readonly<Record<string, unknown>>[] = [],
): void {
  if (named.length > MAX_CONFIRMED) throw new InvalidValueError(field, "too_long", "Too many records are named.");
  const asked = new Set(required);
  if (named.some((id) => !asked.has(id))) {
    throw new InvalidValueError(field, "unknown", "One of the named records is not one to confirm.");
  }
  const given = new Set(named);
  if (required.every((id) => given.has(id))) return;
  throw field === "confirmedOverlaps"
    ? new RefusalError("OVERLAP_NOT_CONFIRMED", "Confirm the hours that overlap these.", { records })
    : new RefusalError("COST_NOT_CONFIRMED", "Confirm the costs that match this one.", { records });
}

/** A request is decided once; asking again for the status it has is a repeat (§4.14). */
export function decisionStep(status: RequestStatus, asked: "approved" | "rejected"): "decide" | "repeat" {
  if (status === "pending") return "decide";
  if (status === asked) return "repeat";
  throw new RefusalError("ALREADY_DECIDED", "This request has already been decided.");
}

/** An audit value holds 64 KB (§8): the ids of this many, with the figures beside them. */
export const MAX_AUDITED_NAMES = 1_500;

/** More than the audit entry can hold could not be written: refused before anyone names them. */
export function assertNameable(field: "confirmedOverlaps" | "confirmedCosts", count: number): void {
  if (count <= MAX_AUDITED_NAMES) return;
  throw new InvalidValueError(field, "too_long", "Too many records would have to be confirmed to approve this.");
}
