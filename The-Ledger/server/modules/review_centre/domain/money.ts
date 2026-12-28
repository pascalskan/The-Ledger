import { InvalidValueError } from "./errors";

// Money is decimal text and whole pence in a bigint, never floating point. The module's own: domain
// code may import nothing outside this folder.

// numeric(20,2), the widest money column of the schema: a gross value. It may be 0.00.
const DECIMAL = /^(\d{1,18})(?:\.(\d{1,2}))?$/;
const CURRENCY = /^[A-Z]{3}$/;

export class Money {
  /** Canonical text: no leading zero, always two decimals. */
  readonly amount: string;
  readonly currency: string;

  constructor(amount: unknown, currency: unknown) {
    if (typeof amount !== "string") {
      throw new InvalidValueError("amount", "type", "Enter the amount as text, such as 12.50.");
    }
    const match = DECIMAL.exec(amount);
    if (!match) {
      throw new InvalidValueError(
        "amount",
        "format",
        "Enter an amount with at most two decimal places, such as 12.50.",
      );
    }
    if (typeof currency !== "string" || !CURRENCY.test(currency)) {
      throw new InvalidValueError("currency", "format", "Enter a three-letter currency code.");
    }
    this.amount = `${match[1]!.replace(/^0+(?=\d)/, "")}.${(match[2] ?? "").padEnd(2, "0")}`;
    this.currency = currency;
    Object.freeze(this);
  }

  /** The amount in hundredths. */
  get minor(): bigint {
    return BigInt(this.amount.replace(".", ""));
  }
}

// numeric(12,3) of a stock line.
const QUANTITY = /^(\d{1,9})(?:\.(\d{1,3}))?$/;

/** A quantity of stock: decimal text above nothing, canonical with three decimals as the column returns it. */
export function stockQuantity(raw: unknown): string {
  const match = typeof raw === "string" ? QUANTITY.exec(raw) : null;
  const value = match === null ? "" : `${match[1]!.replace(/^0+(?=\d)/, "")}.${(match[2] ?? "").padEnd(3, "0")}`;
  if (match === null || /^0\.000$/.test(value)) {
    throw new InvalidValueError("quantity", "out_of_range", "Enter a quantity above 0, with at most three decimals.");
  }
  return value;
}

// numeric(12,2) and at least 0.01 (invariant 19).
const LARGEST_EXPENSE_MINOR = 999_999_999_999n;

/** The amount a person claims: more than nothing, and no wider than its column. */
export function expenseAmount(amount: unknown, currency: unknown): Money {
  const money = new Money(amount, currency);
  if (money.minor < 1n || money.minor > LARGEST_EXPENSE_MINOR) {
    throw new InvalidValueError("amount", "out_of_range", "Enter an amount from 0.01 to 9999999999.99.");
  }
  return money;
}
