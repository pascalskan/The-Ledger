import { parseExpenseCategory, parseObservationType, type SubmissionStatus, type SubmissionType } from "./codes";
import { InvalidValueError, RefusedError } from "./errors";
import { assertDateIncurred, isCalendarDate } from "./intake";
import { expenseAmount, Money, stockQuantity } from "./money";
import { cleanLines } from "./text-rule";
import { WorkedTime } from "./worked-time";

// Corrections on top of a decided item (§4.16a, D-36): a note of the right facts beside it, which
// changes nothing of it. What each type lets be noted, and the order of the refusals.

export type CorrectionValue = string | number | boolean | null;

/** A change as it is asked for: the value not yet checked. */
export interface RequestedChange {
  readonly field: string;
  readonly lineNo: number | null;
  readonly value: unknown;
}

export interface ItemChange {
  readonly field: string;
  readonly lineNo: number | null;
  /** The server's: the last correction's value for this field, else what is stored. */
  readonly previous: CorrectionValue;
  readonly value: CorrectionValue;
}

export type LineKind = "observations" | "stockLines" | "equipmentLines";

/** What the item stores: its own fields by name, and each line's by the name after the dot. */
export interface OriginalContent {
  readonly fields: Readonly<Record<string, CorrectionValue>>;
  readonly lines: Readonly<Partial<Record<LineKind, readonly Readonly<Record<string, CorrectionValue>>[]>>>;
}

interface Field {
  /** The value as it is stored and compared; refuses a wrong shape. */
  readonly parse: (raw: unknown) => CorrectionValue;
  /** Words somebody wrote: kept in the correction alone, never in the audit log. */
  readonly freeText?: true;
}

const MOST = 2_147_483_647;
const wrong = () => new InvalidValueError("changes", "format", "That value is not valid for this field.");

const wholeNumber = (min: number) => (raw: unknown) => {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > MOST) throw wrong();
  return raw;
};

// A date and a time with its offset, to the millisecond at most, as Operational reads one.
const INSTANT = /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

const instant = (raw: unknown): string => {
  const match = typeof raw === "string" ? INSTANT.exec(raw) : null;
  if (match === null) throw wrong();
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // `Date` would roll 30 February over into March.
  const onCalendar =
    year >= 1 && month >= 1 && month <= 12 && new Date(Date.UTC(2000 + (year % 400), month - 1, day)).getUTCDate() === day;
  const at = onCalendar ? new Date(match[0]) : null;
  // The year in UTC, after the offset.
  if (at === null || at.getUTCFullYear() < 100 || at.getUTCFullYear() > 9999) throw wrong();
  return at.toISOString();
};

const calendarDate = (raw: unknown): string => {
  if (typeof raw !== "string" || !isCalendarDate(raw)) throw wrong();
  return raw;
};

const words = (name: "description" | "notes" | "workSummary", max: number): Field => ({
  parse: (raw) => cleanLines(name, raw, 1, max),
  freeText: true,
});

/** Notes may be cleared: absent text and blank text are none, as when they are sent. */
const notes = (max: number): Field => ({
  parse: (raw) => (raw === null || (typeof raw === "string" && raw.trim() === "") ? null : cleanLines("notes", raw, 1, max)),
  freeText: true,
});

interface TypeFields {
  readonly item: Readonly<Record<string, Field>>;
  readonly lines: Readonly<Partial<Record<LineKind, Readonly<Record<string, Field>>>>>;
}

/** How many corrections one item takes (§4.16a). */
export const MAX_CORRECTIONS = 100;

/** The table of §4.16a. A file, the job, a line's item or asset and every field not here: never. */
const FIELDS: Readonly<Record<SubmissionType, TypeFields>> = {
  timesheet: {
    item: {
      startedAt: { parse: instant },
      endedAt: { parse: instant },
      breakMinutes: { parse: wholeNumber(0) },
      workedSeconds: { parse: (raw) => new WorkedTime(raw).seconds },
      notes: notes(2000),
    },
    lines: {},
  },
  expense: {
    item: {
      amount: { parse: (raw) => expenseAmount(raw, "GBP").amount },
      currency: { parse: (raw) => new Money("1", raw).currency },
      category: { parse: parseExpenseCategory },
      dateIncurred: { parse: calendarDate },
      description: words("description", 500),
      billableToClient: {
        parse: (raw) => {
          if (typeof raw !== "boolean") throw wrong();
          return raw;
        },
      },
    },
    lines: {},
  },
  report: {
    item: { workSummary: words("workSummary", 2000) },
    lines: {
      observations: { type: { parse: parseObservationType }, description: words("description", 500) },
      stockLines: { quantity: { parse: stockQuantity }, notes: notes(200) },
      equipmentLines: { durationMinutes: { parse: wholeNumber(1) }, notes: notes(200) },
    },
  },
};

interface Found {
  readonly spec: Field;
  readonly line: { readonly kind: LineKind; readonly name: string } | null;
}

const own = <T>(of: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(of, key) ? of[key] : undefined;

function fieldOf(type: SubmissionType, field: string): Found | null {
  const { item, lines } = FIELDS[type];
  const plain = own(item, field);
  if (plain !== undefined) return { spec: plain, line: null };
  const [kind, name, more] = field.split(".");
  if (name === undefined || more !== undefined) return null;
  const table = own(lines as Record<string, Readonly<Record<string, Field>>>, kind!);
  const spec = table === undefined ? undefined : own(table, name);
  return spec === undefined ? null : { spec, line: { kind: kind as LineKind, name } };
}

export const isFreeText = (type: SubmissionType, field: string): boolean =>
  fieldOf(type, field)?.spec.freeText === true;

/**
 * The refusals that the item's own state decides, before its content is read: nobody corrects their
 * own, only a decided item is corrected, and what has become a money record is corrected there.
 */
export function assertCorrectionAllowed(
  item: {
    readonly type: SubmissionType;
    readonly status: SubmissionStatus;
    readonly submitterId: string;
    readonly workOf: string | null;
  },
  actorId: string,
  changes: readonly RequestedChange[],
): void {
  if (actorId === item.submitterId || actorId === item.workOf) throw new RefusedError("OWN_SUBMISSION");
  if (item.status !== "approved" && item.status !== "rejected") throw new RefusedError("CORRECTION_NOT_ALLOWED");
  if (item.status !== "approved") return;
  const linesAlone = (field: string) => field.startsWith("stockLines.") || field.startsWith("equipmentLines.");
  if (item.type !== "report" || changes.some((change) => linesAlone(change.field))) {
    throw new RefusedError("CORRECT_THE_RECORD");
  }
}

/** The values asked for, as they would be stored; null where one is no value of its field. */
export function asStored(type: SubmissionType, changes: readonly RequestedChange[]) {
  try {
    return changes.map(({ field, lineNo, value }) => {
      const found = fieldOf(type, field);
      if (found === null) throw wrong();
      return { field, lineNo, value: found.spec.parse(value) };
    });
  } catch (error) {
    if (error instanceof InvalidValueError) return null;
    throw error;
  }
}

/** A refused value names the list it was sent in, whatever the field's own name. */
function newValue(spec: Field, field: string, raw: unknown, now: Date): CorrectionValue {
  try {
    const value = spec.parse(raw);
    if (field === "dateIncurred") assertDateIncurred(value as string, now);
    // Hours already worked: no time of them is ahead of the database's clock.
    if ((field === "startedAt" || field === "endedAt") && Date.parse(value as string) > now.getTime()) {
      throw new InvalidValueError("changes", "out_of_range", "The time cannot be in the future.");
    }
    return value;
  } catch (error) {
    if (!(error instanceof InvalidValueError)) throw error;
    throw new InvalidValueError("changes", error.rule, error.message);
  }
}

/**
 * What a field says now: the last correction's value for it, else what is stored. `changes` is every
 * change of the item's corrections, oldest first. A value of null is a value.
 */
export function correctedValue(
  changes: readonly ItemChange[],
  field: string,
  lineNo: number | null,
  stored: CorrectionValue,
): CorrectionValue {
  const last = changes.filter((change) => change.field === field && change.lineNo === lineNo).at(-1);
  return last === undefined ? stored : last.value;
}

/**
 * The changes to store, each with what it replaces. `earlier` is every change of the item's earlier
 * corrections, oldest first. `now` is the database's: neither a time nor a cost's date is in the future.
 */
export function planChanges(
  type: SubmissionType,
  requested: readonly RequestedChange[],
  original: OriginalContent,
  earlier: readonly ItemChange[],
  now: Date,
): ItemChange[] {
  const seen = new Set<string>();
  return requested.map(({ field, lineNo, value }) => {
    const found = fieldOf(type, field);
    if (found === null) throw new InvalidValueError("changes", "not_allowed", "That field cannot be corrected.");
    const { line, spec } = found;
    const stored = line === null ? original.fields : lineNo === null ? undefined : original.lines[line.kind]?.[lineNo - 1];
    if (stored === undefined || (line === null && lineNo !== null)) {
      throw new InvalidValueError("changes", "out_of_range", "There is no such line.");
    }
    const key = `${field} ${lineNo ?? ""}`;
    if (seen.has(key)) throw new InvalidValueError("changes", "not_allowed", "A field is corrected once at a time.");
    seen.add(key);
    const next = newValue(spec, field, value, now);
    const previous = correctedValue(earlier, field, lineNo, stored[line === null ? field : line.name]!);
    if (next === previous) throw new InvalidValueError("changes", "not_allowed", "That is what it says already.");
    return { field, lineNo, previous, value: next };
  });
}
