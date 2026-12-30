import { InvalidValueError, type FieldName } from "./errors";

// Money, unit values and quantities are decimal text and are never a JavaScript number (§3.1, §4.2).
// Arithmetic is on whole smallest units in BigInt. Values are compared by their size, never as text:
// a rate is given with 2 places and comes back from `numeric(12,4)` with 4.

export const MONEY_SCALE = 2;
export const QUANTITY_SCALE = 3;
export const UNIT_SCALE = 4;

/** The whole smallest units of a stored or parsed decimal, of either sign, at `scale` places. */
export function toUnits(value: string, scale: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  const places = match?.[3]?.replace(/0+$/, "") ?? "";
  if (match === null || places.length > scale) throw new Error("Not a stored decimal of this scale");
  const size = BigInt(match[2]! + places.padEnd(scale, "0"));
  return match[1] === "-" ? -size : size;
}

export function fromUnits(units: bigint, scale: number): string {
  const size = units < 0n ? -units : units;
  const text = size.toString().padStart(scale + 1, "0");
  return `${units < 0n ? "-" : ""}${text.slice(0, -scale)}.${text.slice(-scale)}`;
}

/** Half away from zero, as PostgreSQL's `round` of a numeric. `divisor` is positive. */
export function divideRounded(dividend: bigint, divisor: bigint): bigint {
  const size = dividend < 0n ? -dividend : dividend;
  const rounded = (size * 2n + divisor) / (divisor * 2n);
  return dividend < 0n ? -rounded : rounded;
}

interface Shape {
  /** Digits before the point, as the column allows. */
  readonly digits: number;
  readonly places: number;
}

/** What a person sends: unsigned decimal text within the column's width, canonical at `places`. */
export function parseDecimal(field: FieldName, raw: unknown, shape: Shape): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter the value as text, such as 12.50.");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  const whole = match?.[1]!.replace(/^0+(?=\d)/, "");
  if (match === null || whole!.length > shape.digits || (match[2]?.length ?? 0) > shape.places) {
    throw new InvalidValueError(field, "format", "Enter a number with no more decimal places than the field allows.");
  }
  return `${whole}.${(match[2] ?? "").padEnd(shape.places, "0")}`;
}

/** Whether two decimals are the same number, however many places each is written with. */
export const sameDecimal = (a: string, b: string): boolean => toUnits(a, UNIT_SCALE) === toUnits(b, UNIT_SCALE);
export const isZero = (value: string): boolean => toUnits(value, UNIT_SCALE) === 0n;

export const addMoney = (a: string, b: string): string =>
  fromUnits(toUnits(a, MONEY_SCALE) + toUnits(b, MONEY_SCALE), MONEY_SCALE);
export const subtractMoney = (a: string, b: string): string =>
  fromUnits(toUnits(a, MONEY_SCALE) - toUnits(b, MONEY_SCALE), MONEY_SCALE);
