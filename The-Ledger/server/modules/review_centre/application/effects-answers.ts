import { z, ZodError } from "zod";
import { AppError } from "../../../platform";
import { InvalidValueError, RefusedError } from "../domain/errors";
import type { AppliedReport, FinancialRecordRef } from "./approval-effects";

// What the effects port of an approval answers or throws, checked before any of it is used (§4.7).

/** A business refusal of the effects port (§4.7): the caller gets it, and nothing is written. */
export class ApprovalRefused extends AppError {
  constructor(code: "LOCATION_NOT_AVAILABLE", lineNos?: readonly number[]) {
    super(code, 422, "Choose a stock location that can be used.", lineNos === undefined ? undefined : { lineNos });
  }
}

/** What the port throws is a refusal or a fault of ours: never a `4xx` the caller could act on. */
export async function fromPort<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ApprovalRefused) throw error;
    const askedOfTheCaller =
      (error instanceof AppError && error.status < 500) ||
      error instanceof ZodError ||
      error instanceof RefusedError ||
      error instanceof InvalidValueError;
    // No message or cause is carried on: it could hold an amount.
    if (askedOfTheCaller) throw new Error(`The approval effects port failed with ${(error as Error).name}`);
    throw error;
  }
}

const recordRefs = z.array(z.object({ recordType: z.string(), recordId: z.string().uuid() }));
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const appliedShape = z.strictObject({
  stockLines: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      locationId: z.string().uuid(),
      locationName: z.string(),
      unitCost: decimal,
      currency: z.string(),
    }),
  ),
  equipmentLines: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      costModel: z.enum(["per_hour", "per_use"]),
      costRate: decimal,
      currency: z.string(),
    }),
  ),
});

/** An answer of the port that does not hold: a plain error that names no value of it. */
const wrongAnswer = (what: string) => new Error(`The approval effects port answered without ${what}`);

/** The records of an answer, each a different one, with at least so many of each type named. */
export function checkedRecords(answer: unknown, atLeast: Readonly<Record<string, number>>): readonly FinancialRecordRef[] {
  const parsed = recordRefs.safeParse(answer);
  if (!parsed.success) throw wrongAnswer("a list of records");
  const records = parsed.data as FinancialRecordRef[];
  if (new Set(records.map((record) => record.recordId.toLowerCase())).size !== records.length) {
    throw wrongAnswer("records that differ");
  }
  for (const [type, count] of Object.entries(atLeast)) {
    if (records.filter((record) => record.recordType === type).length < count) throw wrongAnswer(type);
  }
  return records;
}

const LINE_RECORDS = ["inventory_mutation", "equipment_usage_record"] as const;

/** A report has one record for each of its lines and no more; without lines it points at none. */
export function checkedReportRecords(answer: unknown, stockCount: number, equipmentCount: number): Records {
  const counts = { inventory_mutation: stockCount, equipment_usage_record: equipmentCount };
  const records = checkedRecords(answer, counts);
  for (const type of LINE_RECORDS) {
    if (records.filter((record) => record.recordType === type).length > counts[type]) {
      throw wrongAnswer("one record for each line");
    }
  }
  const lineRecord = records.find((record) => (LINE_RECORDS as readonly string[]).includes(record.recordType));
  return { records, destination: lineRecord ?? null };
}

export type LocationOverride = { readonly lineNo: number; readonly locationId: string };

/** `applied` has exactly the report's lines, each once, at the location the reviewer chose if any. */
export function checkedApplied(
  answer: unknown,
  stockCount: number,
  equipmentCount: number,
  overrides: readonly LocationOverride[],
): AppliedReport {
  const parsed = appliedShape.safeParse(answer);
  if (!parsed.success) throw wrongAnswer("what was applied");
  const applied = parsed.data as AppliedReport;
  const eachOnce = (lines: readonly { readonly lineNo: number }[], count: number) =>
    lines.length === count &&
    new Set(lines.map((line) => line.lineNo)).size === count &&
    lines.every((line) => line.lineNo >= 1 && line.lineNo <= count);
  if (!eachOnce(applied.stockLines, stockCount) || !eachOnce(applied.equipmentLines, equipmentCount)) {
    throw wrongAnswer("each line once");
  }
  for (const { lineNo, locationId } of overrides) {
    const line = applied.stockLines.find((applied) => applied.lineNo === lineNo)!;
    if (line.locationId.toLowerCase() !== locationId) throw wrongAnswer("the chosen location");
  }
  return applied;
}

export interface Records {
  readonly records: readonly FinancialRecordRef[];
  /** The record the approval entry points at, or none for a report without lines. */
  readonly destination: FinancialRecordRef | null;
}
