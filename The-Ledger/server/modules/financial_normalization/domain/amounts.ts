import { MONEY_SCALE, UNIT_SCALE, QUANTITY_SCALE, divideRounded, fromUnits, toUnits } from "./decimal";
import type { CostModel } from "./values";

// The one rounding of a record (§3.1): two places, half away from zero, once. The database's triggers
// compute the same; a void is not a formula and never comes here.

/** A penny is 100 ten-thousandths, the scale of a unit value. */
const UNITS_PER_PENNY = 10n ** BigInt(UNIT_SCALE - MONEY_SCALE);

const money = (pennies: bigint): string => fromUnits(pennies, MONEY_SCALE);

/** `round(rate × worked_seconds / 3600, 2)`: hours worked, never billable time (D-47). */
export const timesheetAmount = (rate: string, workedSeconds: number): string =>
  money(divideRounded(toUnits(rate, UNIT_SCALE) * BigInt(workedSeconds), 3600n * UNITS_PER_PENNY));

/** `round(quantity × unit_cost, 2)`. */
export const materialAmount = (quantity: string, unitCost: string): string =>
  money(
    divideRounded(
      toUnits(quantity, QUANTITY_SCALE) * toUnits(unitCost, UNIT_SCALE),
      10n ** BigInt(QUANTITY_SCALE) * UNITS_PER_PENNY,
    ),
  );

/** `per_hour`: `round(minutes × cost_rate / 60, 2)`. `per_use`: the rate, whatever the minutes. */
export const equipmentAmount = (costModel: CostModel, durationMinutes: number, costRate: string): string =>
  costModel === "per_use"
    ? money(divideRounded(toUnits(costRate, UNIT_SCALE), UNITS_PER_PENNY))
    : money(divideRounded(toUnits(costRate, UNIT_SCALE) * BigInt(durationMinutes), 60n * UNITS_PER_PENNY));
