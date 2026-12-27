import { InvalidValueError } from "./errors";
import type { UserId } from "./ids";

// Money and which base rate is in force (§3.5). Amounts are decimal text and whole pence, never
// floating point.

/** The only currency in v1 (OQ3-27). */
export const RATE_CURRENCY = "GBP";

// numeric(10,2): at most eight digits before the point and two after.
const DECIMAL = /^(\d{1,8})(?:\.(\d{1,2}))?$/;

export class Rate {
  /** Canonical text: no leading zero, always two decimals. */
  readonly value: string;

  constructor(raw: unknown) {
    if (typeof raw !== "string") {
      throw new InvalidValueError("rate", "type", "Enter the rate as text, such as 12.50.");
    }
    const match = DECIMAL.exec(raw);
    if (!match) {
      throw new InvalidValueError(
        "rate",
        "format",
        "Enter an amount with at most two decimal places, such as 12.50.",
      );
    }
    const pounds = match[1]!.replace(/^0+(?=\d)/, "");
    const pence = (match[2] ?? "").padEnd(2, "0");
    if (pounds === "0" && pence === "00") {
      throw new InvalidValueError("rate", "out_of_range", "The rate must be more than zero.");
    }
    this.value = `${pounds}.${pence}`;
    Object.freeze(this);
  }

  private get pence(): bigint {
    return BigInt(this.value.replace(".", ""));
  }

  /** Negative, zero or positive, as `this` is below, equal to or above `other`. */
  compare(other: Rate): number {
    const difference = this.pence - other.pence;
    if (difference === BigInt(0)) return 0;
    return difference < BigInt(0) ? -1 : 1;
  }

  equals(other: Rate): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}

/** One row of a worker's base rates. Rows are only ever added (INV3-04). */
export interface BaseRate {
  readonly rateId: string;
  readonly workerId: UserId;
  readonly rate: Rate;
  readonly currency: string;
  readonly setBy: UserId;
  /** `set_at` in microseconds since 1970: a `Date` would drop the last three digits. */
  readonly setAtMicros: bigint;
  readonly seq: bigint;
}

/** What the order of a rate row reads: the rows of a base and of a special rate both have it. */
type RateRow = Pick<BaseRate, "workerId" | "setAtMicros" | "seq">;

function isNewer(row: RateRow, than: RateRow): boolean {
  if (row.setAtMicros !== than.setAtMicros) return row.setAtMicros > than.setAtMicros;
  return row.seq > than.seq;
}

/**
 * The base rate in force at a moment: the newest row set at or before it, newest by `set_at` and
 * then `seq`. A moment before the first row takes the first row. Null only if there is no row.
 * The rows may come in any order, but must be one worker's: a batch read holds several, so rows of
 * two workers are a fault and throw. The moment is in microseconds since 1970, as `set_at` is: read
 * into a `Date`, it would fall before a row set in the same millisecond.
 */
export function baseRateInForce<Row extends RateRow>(rows: readonly Row[], atMicros: bigint): Row | null {
  let inForce: Row | null = null;
  let first: Row | null = null;
  for (const row of rows) {
    if (row.workerId !== rows[0]!.workerId) {
      throw new Error("baseRateInForce was given the rates of more than one worker");
    }
    if (first === null || isNewer(first, row)) first = row;
    if (row.setAtMicros <= atMicros && (inForce === null || isNewer(row, inForce))) inForce = row;
  }
  return inForce ?? first;
}

/**
 * The row in force now, which is the newest. Every `set_at` is the database's clock at its insert,
 * so no row is later than now; the server's own clock is not asked, which could be behind it.
 */
export function latestBaseRate(rows: readonly BaseRate[]): BaseRate | null {
  const newest = rows.reduce((at, row) => (row.setAtMicros > at ? row.setAtMicros : at), 0n);
  return baseRateInForce(rows, newest);
}
