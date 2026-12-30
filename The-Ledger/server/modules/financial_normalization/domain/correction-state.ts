import type { Current, RecordState, ShiftLimits, Values } from "./correction";
import { fromUnits, toUnits, MONEY_SCALE, QUANTITY_SCALE, UNIT_SCALE } from "./decimal";
import type { StoredRecord, StoredRequest } from "./read-model";
import type { ExpenseCategory, RecordType } from "./values";

// Between the rows and the rules of §4.7: a record as it is now, the values a request states, and the
// columns each is written in.

const places = (value: string, scale: number) => fromUnits(toUnits(value, scale), scale);
const money = (value: string) => places(value, MONEY_SCALE);
const count = (value: string) => Number(toUnits(value, 0));

function needed<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("A record lacks a value of its kind");
  return value;
}

function stateOf({ detail, current }: StoredRecord): RecordState {
  switch (detail.recordType) {
    case "timesheet_entry":
      return {
        recordType: detail.recordType,
        workedSeconds: needed(current.workedSeconds),
        billableSeconds: count(needed(current.quantity)),
        rate: money(needed(current.unitValue)),
      };
    case "inventory_mutation":
      return {
        recordType: detail.recordType,
        quantity: places(needed(current.quantity), QUANTITY_SCALE),
        unitCost: places(needed(current.unitValue), UNIT_SCALE),
      };
    case "equipment_usage_record":
      return {
        recordType: detail.recordType,
        durationMinutes: count(needed(current.quantity)),
        costModel: detail.costModel,
        costRate: money(needed(current.unitValue)),
      };
    case "expense_entry":
      return {
        recordType: detail.recordType,
        category: needed(current.category) as ExpenseCategory,
        dateIncurred: needed(current.dateIncurred),
        description: needed(current.description),
      };
    case "invoice_line_item":
      return { recordType: detail.recordType };
  }
}

export const currentOf = (record: StoredRecord): Current => ({
  status: record.status,
  amount: money(record.currentAmount),
  state: stateOf(record),
});

export const limitsOf = ({ detail }: StoredRecord): ShiftLimits | null =>
  detail.recordType === "timesheet_entry"
    ? { shiftSpanSeconds: detail.shiftSpanSeconds, originalWorkedSeconds: detail.workedSeconds }
    : null;

/** The columns of a request (§3.4) and of a correction record (§3.5) for the values of each kind. */
export interface ValueColumns {
  readonly quantity: string | null;
  readonly unitValue: string | null;
  readonly workedSeconds: number | null;
  readonly category: string | null;
  readonly dateIncurred: string | null;
  readonly description: string | null;
}

const none: ValueColumns = {
  quantity: null,
  unitValue: null,
  workedSeconds: null,
  category: null,
  dateIncurred: null,
  description: null,
};

const text = (value: number | undefined) => (value === undefined ? null : String(value));

export function requestColumns(values: Values): ValueColumns & { readonly amount: string | null } {
  return {
    quantity: values.quantity ?? text(values.billableSeconds ?? values.durationMinutes),
    unitValue: values.rate ?? values.unitCost ?? values.costRate ?? null,
    workedSeconds: values.workedSeconds ?? null,
    category: values.category ?? null,
    dateIncurred: values.dateIncurred ?? null,
    description: values.description ?? null,
    amount: values.amount ?? null,
  };
}

/** The state a correction leaves, as its record holds it. */
export function stateColumns(state: RecordState): ValueColumns {
  switch (state.recordType) {
    case "timesheet_entry":
      return {
        ...none,
        quantity: String(state.billableSeconds),
        unitValue: state.rate,
        workedSeconds: state.workedSeconds,
      };
    case "inventory_mutation":
      return { ...none, quantity: state.quantity, unitValue: state.unitCost };
    case "equipment_usage_record":
      return { ...none, quantity: String(state.durationMinutes), unitValue: state.costRate };
    case "expense_entry":
      return { ...none, category: state.category, dateIncurred: state.dateIncurred, description: state.description };
    case "invoice_line_item":
      return none;
  }
}

/** The values a stored request states, as the rules take them. */
export function valuesOf(recordType: RecordType, request: StoredRequest): Values {
  const { newQuantity, newUnitValue, newWorkedSeconds, newAmount } = request;
  const stated = <Name extends keyof Values>(
    name: Name,
    value: string | number | null,
    write: (value: string) => string | number = (text) => text,
  ): Values => (value === null ? {} : ({ [name]: typeof value === "string" ? write(value) : value } as Values));
  switch (recordType) {
    case "timesheet_entry":
      return {
        ...stated("workedSeconds", newWorkedSeconds),
        ...stated("billableSeconds", newQuantity, count),
        ...stated("rate", newUnitValue, money),
      };
    case "inventory_mutation":
      return {
        ...stated("quantity", newQuantity, (value) => places(value, QUANTITY_SCALE)),
        ...stated("unitCost", newUnitValue, (value) => places(value, UNIT_SCALE)),
      };
    case "equipment_usage_record":
      return { ...stated("durationMinutes", newQuantity, count), ...stated("costRate", newUnitValue, money) };
    case "expense_entry":
      return {
        ...stated("amount", newAmount, money),
        ...stated("category", request.newCategory),
        ...stated("dateIncurred", request.newDateIncurred),
        ...stated("description", request.newDescription),
      };
    case "invoice_line_item":
      return stated("amount", newAmount, money);
  }
}
