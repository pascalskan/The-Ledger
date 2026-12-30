import { InvalidValueError, type FieldName } from "./errors";

// Quantities and money are decimal text and are never a JavaScript number (§3, §4.4). Arithmetic is
// done on whole thousandths (quantities and levels) and ten-thousandths (unit costs), in BigInt. The
// canonical form is the one PostgreSQL returns for the column's scale, so that values compare as text.

const QUANTITY_SCALE = 3;
const COST_SCALE = 4;

/** `numeric(12,3)`: at most 999,999,999.999. */
const QUANTITY = /^(\d{1,9})(?:\.(\d{1,3}))?$/;
/** `numeric(12,4)`: at most 99,999,999.9999. */
const UNIT_COST = /^(\d{1,8})(?:\.(\d{1,4}))?$/;

function canonical(match: RegExpExecArray, scale: number): string {
  const whole = match[1]!.replace(/^0+(?=\d)/, "");
  return `${whole}.${(match[2] ?? "").padEnd(scale, "0")}`;
}

/** A quantity a person moves or asks to write off: above 0, at most 3 decimals. */
export function parseQuantity(field: FieldName, raw: unknown): string {
  const match = typeof raw === "string" ? QUANTITY.exec(raw) : null;
  if (match === null) {
    throw new InvalidValueError(field, "format", "Enter a quantity with at most three decimal places.");
  }
  const value = canonical(match, QUANTITY_SCALE);
  if (units(value) === 0n) throw new InvalidValueError(field, "out_of_range", "Enter a quantity above zero.");
  return value;
}

/** A change to a count, of either sign and never 0, at most 3 decimals (§4.16). */
export function parseChange(field: FieldName, raw: unknown): string {
  const taken = typeof raw === "string" && raw.startsWith("-");
  const size = parseQuantity(field, taken ? (raw as string).slice(1) : raw);
  return taken ? `-${size}` : size;
}

/** A unit cost: 0 or more, at most 4 decimals. */
export function parseUnitCost(field: FieldName, raw: unknown): string {
  const match = typeof raw === "string" ? UNIT_COST.exec(raw) : null;
  if (match === null) {
    throw new InvalidValueError(field, "format", "Enter an amount with at most four decimal places.");
  }
  return canonical(match, COST_SCALE);
}

/** `numeric(10,2)` for an asset's rate and `numeric(12,2)` for its purchase cost: 0 or more. */
const AMOUNTS = { costRate: /^(\d{1,8})(?:\.(\d{1,2}))?$/, purchaseCost: /^(\d{1,10})(?:\.(\d{1,2}))?$/ } as const;

/** An amount of an asset, at most 2 decimals, in the form PostgreSQL returns it. */
export function parseAmount(field: keyof typeof AMOUNTS, raw: unknown): string {
  const match = typeof raw === "string" ? AMOUNTS[field].exec(raw) : null;
  if (match === null) {
    throw new InvalidValueError(field, "format", "Enter an amount with at most two decimal places.");
  }
  return canonical(match, 2);
}

/** The digits of a canonical decimal as a whole number of its smallest unit. */
function units(value: string): bigint {
  return BigInt(value.replace(".", ""));
}

/** A level or a quantity, of either sign, in thousandths. The database's text has 3 decimals. */
export function thousandths(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(value);
  if (match === null) throw new Error("Not a stored quantity");
  const size = BigInt(match[2]! + (match[3] ?? "").padEnd(QUANTITY_SCALE, "0"));
  return match[1] === "-" ? -size : size;
}

export function fromThousandths(value: bigint): string {
  const size = value < 0n ? -value : value;
  const text = size.toString().padStart(QUANTITY_SCALE + 1, "0");
  return `${value < 0n ? "-" : ""}${text.slice(0, -QUANTITY_SCALE)}.${text.slice(-QUANTITY_SCALE)}`;
}

export const addQuantities = (a: string, b: string): string => fromThousandths(thousandths(a) + thousandths(b));
export const negate = (value: string): string => fromThousandths(-thousandths(value));
export const isNegative = (value: string): boolean => thousandths(value) < 0n;
export const isAtLeast = (value: string, floor: string): boolean => thousandths(value) >= thousandths(floor);
export const isZeroCost = (cost: string): boolean => units(cost) === 0n;

/**
 * `round(quantity × unit_cost, 2)`, half away from zero (Phase 5 §3.1), of the quantity's size: a
 * write-off's movement is negative and its cost is not.
 */
export function totalCost(quantity: string, unitCost: string): string {
  const size = thousandths(quantity);
  // Thousandths by ten-thousandths are ten-millionths; a penny is 100,000 of them.
  const exact = (size < 0n ? -size : size) * units(unitCost);
  const pennies = (exact + 50_000n) / 100_000n;
  const text = pennies.toString().padStart(3, "0");
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}
