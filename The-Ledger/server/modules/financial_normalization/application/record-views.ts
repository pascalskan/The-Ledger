import { chargeAmounts, type ChargeAmounts } from "../domain/correction";
import { fromUnits, toUnits, MONEY_SCALE, QUANTITY_SCALE, UNIT_SCALE } from "../domain/decimal";
import { hidesLabourValues, may, type Person } from "../domain/access-policy";
import type { StoredCorrection, StoredDetail, StoredRecord, StoredRequest } from "../domain/read-model";
import type { CorrectionKind, RecordStatus, RecordType, RequestStatus } from "../domain/values";
import type { People, PersonRef } from "./people";

// The answers of §6.2, made for one reader. What a reader may not see is never put in: each shape is
// built up field by field, so that a key left out here cannot arrive by a spread of the stored row.
// A manager's labour record has hours and no rate, value or billable adjustment reason (D-26).

/** Seconds, minutes and counts are numbers; money, unit values and stock quantities are text. */
export type Units = string | number;

export interface LabourHoursDetail {
  readonly shiftId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly workDate: string;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly pmClosed: boolean;
  readonly classification?: string;
}

export interface LabourDetail extends LabourHoursDetail {
  readonly rate: string;
  readonly rateSource: string;
  readonly billableAdjustmentReason: string | null;
}

interface Head {
  readonly recordId: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly worker: PersonRef | null;
  readonly isDirect: boolean;
  /** Who added a direct cost; null for everything else. */
  readonly addedBy: PersonRef | null;
  readonly submissionId: string;
  readonly lineNo: number;
  readonly currency: string;
  readonly status: RecordStatus;
  readonly sequence: number;
  readonly pendingRequestId: string | null;
  readonly approvedBy: PersonRef;
  readonly approvedAt: Date;
  readonly charge: ({ readonly expenseRecordId: string; readonly lineRecordId: string } & ChargeAmounts) | null;
  /** Present only for a reader who may see payroll facts. */
  readonly payrollRecordId?: string | null;
}

interface Amounts {
  readonly originalAmount: string;
  readonly currentAmount: string;
}

type Current<Value> = { readonly quantity: Units; readonly unitValue: Value; readonly workedSeconds: number | null };

/** A record with everything it holds. */
export type WholeRecordView = Head &
  Amounts &
  (
    | { readonly recordType: "timesheet_entry"; readonly detail: LabourDetail; readonly current: Current<string> }
    | { readonly recordType: "inventory_mutation"; readonly detail: object; readonly current: Current<string> }
    | { readonly recordType: "equipment_usage_record"; readonly detail: object; readonly current: Current<string> }
    | {
        readonly recordType: "expense_entry";
        readonly detail: object;
        readonly current: { readonly category: string; readonly dateIncurred: string; readonly description: string };
      }
    | { readonly recordType: "invoice_line_item"; readonly detail: object; readonly current: null }
  );

/** A labour record as a manager reads it: a type of its own, with no place for a figure of pay. */
export type HoursRecordView = Head & {
  readonly recordType: "timesheet_entry";
  readonly detail: LabourHoursDetail;
  readonly current: { readonly quantity: Units; readonly workedSeconds: number | null };
};

export type RecordView = WholeRecordView | HoursRecordView;

export interface CorrectionView {
  readonly correctionId: string;
  readonly requestId: string;
  readonly sequence: number;
  readonly kind: CorrectionKind;
  readonly previousAmount?: string;
  readonly correctedAmount?: string;
  readonly delta?: string;
  readonly correctedQuantity: Units | null;
  readonly correctedUnitValue?: string | null;
  readonly correctedWorkedSeconds: number | null;
  readonly previousCategory: string | null;
  readonly correctedCategory: string | null;
  readonly previousDateIncurred: string | null;
  readonly correctedDateIncurred: string | null;
  readonly previousDescription: string | null;
  readonly correctedDescription: string | null;
  readonly reason: string;
  readonly approvedBy: PersonRef;
  readonly approvedAt: Date;
}

export interface RequestView {
  readonly requestId: string;
  readonly recordId: string;
  readonly recordType: RecordType;
  readonly jobId: string;
  readonly kind: CorrectionKind;
  readonly reason: string;
  /** Only those stated; null for a void. */
  readonly values: Readonly<Record<string, Units>> | null;
  readonly baseSequence: number;
  readonly requestedBy: PersonRef;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly decidedBy: PersonRef | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
  /** A manager's only: a value was left out of `values` (§4.4). It never says an amount. */
  readonly valuesHidden?: boolean;
}

export type RecordDetailView = RecordView & {
  readonly corrections: readonly CorrectionView[];
  readonly requests: readonly RequestView[];
};

const places = (value: string, scale: number): string => fromUnits(toUnits(value, scale), scale);
const money = (value: string) => places(value, MONEY_SCALE);
/** A whole number stored with places. */
const count = (value: string) => Number(toUnits(value, 0));

/** How the quantity and the unit value of each kind are written (§6); a cost and its charge have none. */
function units(recordType: RecordType) {
  switch (recordType) {
    case "timesheet_entry":
    case "equipment_usage_record":
      return { quantity: count, unitValue: money };
    case "inventory_mutation":
      return {
        quantity: (value: string): Units => places(value, QUANTITY_SCALE),
        unitValue: (value: string) => places(value, UNIT_SCALE),
      };
    case "expense_entry":
    case "invoice_line_item":
      return null;
  }
}

const needed = <T>(value: T | null): T => {
  if (value === null) throw new Error("A record lacks a value of its kind");
  return value;
};

function detailView(actor: Person, detail: StoredDetail) {
  switch (detail.recordType) {
    case "timesheet_entry": {
      const hours: LabourHoursDetail = {
        shiftId: detail.shiftId,
        startedAt: detail.startedAt,
        endedAt: detail.endedAt,
        workDate: detail.workDate,
        breakMinutes: detail.breakMinutes,
        workedSeconds: detail.workedSeconds,
        billableSeconds: detail.billableSeconds,
        pmClosed: detail.pmClosed,
        ...(may(actor.role, "seeClassification") ? { classification: detail.classification } : {}),
      };
      return hours;
    }
    case "expense_entry": {
      const { recordType: _, ...fields } = detail;
      return fields;
    }
    case "inventory_mutation":
      return {
        stockItemId: detail.stockItemId,
        quantity: places(detail.quantity, QUANTITY_SCALE),
        unit: detail.unit,
        locationId: detail.locationId,
        unitCost: places(detail.unitCost, UNIT_SCALE),
      };
    case "equipment_usage_record":
      return {
        assetId: detail.assetId,
        durationMinutes: detail.durationMinutes,
        costModel: detail.costModel,
        costRate: money(detail.costRate),
      };
    case "invoice_line_item": {
      const { recordType: _, ...fields } = detail;
      return fields;
    }
  }
}

export function recordView(actor: Person, record: StoredRecord, jobTitle: string, people: People): RecordView {
  const { detail, current, charge } = record;
  const head: Head = {
    recordId: record.recordId,
    jobId: record.jobId,
    jobTitle,
    worker: record.workerId === null ? null : people(record.workerId),
    isDirect: record.isDirect,
    addedBy: record.isDirect ? people(record.submittedBy) : null,
    submissionId: record.submissionId,
    lineNo: record.lineNo,
    currency: record.currency,
    status: record.status,
    sequence: record.sequence,
    pendingRequestId: record.pendingRequestId,
    approvedBy: people(record.approvedBy),
    approvedAt: record.approvedAt,
    charge:
      charge === null
        ? null
        : {
            expenseRecordId: charge.expenseRecordId,
            lineRecordId: charge.lineRecordId,
            ...chargeAmounts(money(charge.expenseAmount), money(charge.chargeAmount)),
          },
    ...(may(actor.role, "seePayrollFacts") ? { payrollRecordId: record.payrollRecordId } : {}),
  };
  const amounts: Amounts = { originalAmount: money(record.originalAmount), currentAmount: money(record.currentAmount) };
  const write = units(detail.recordType);

  if (detail.recordType === "timesheet_entry") {
    const quantity = count(needed(current.quantity));
    const hours = detailView(actor, detail) as LabourHoursDetail;
    if (hidesLabourValues(actor, detail.recordType)) {
      return {
        ...head,
        recordType: detail.recordType,
        detail: hours,
        current: { quantity, workedSeconds: current.workedSeconds },
      };
    }
    return {
      ...head,
      ...amounts,
      recordType: detail.recordType,
      detail: {
        ...hours,
        rate: money(detail.rate),
        rateSource: detail.rateSource,
        billableAdjustmentReason: detail.billableAdjustmentReason,
      },
      current: { quantity, unitValue: money(needed(current.unitValue)), workedSeconds: current.workedSeconds },
    };
  }
  const shown = detailView(actor, detail);
  if (detail.recordType === "invoice_line_item") {
    return { ...head, ...amounts, recordType: detail.recordType, detail: shown, current: null };
  }
  if (detail.recordType === "expense_entry") {
    return {
      ...head,
      ...amounts,
      recordType: detail.recordType,
      detail: shown,
      current: {
        category: needed(current.category),
        dateIncurred: needed(current.dateIncurred),
        description: needed(current.description),
      },
    };
  }
  return {
    ...head,
    ...amounts,
    recordType: detail.recordType,
    detail: shown,
    current: {
      quantity: write!.quantity(needed(current.quantity)),
      unitValue: write!.unitValue(needed(current.unitValue)),
      workedSeconds: null,
    },
  };
}

/**
 * The chain, oldest first. A cost's earlier facts are walked from the record as approved: each row
 * holds the state its correction left (§3.5).
 */
export function correctionViews(
  actor: Person,
  record: StoredRecord,
  corrections: readonly StoredCorrection[],
  people: People,
): CorrectionView[] {
  const { detail } = record;
  const write = units(detail.recordType);
  const hidden = hidesLabourValues(actor, detail.recordType);
  let previous =
    detail.recordType === "expense_entry"
      ? { category: detail.category, dateIncurred: detail.dateIncurred, description: detail.description }
      : { category: null, dateIncurred: null, description: null };
  return corrections.map((correction) => {
    const before = previous;
    previous = {
      category: correction.correctedCategory as string,
      dateIncurred: correction.correctedDateIncurred as string,
      description: correction.correctedDescription as string,
    };
    const unitValue =
      correction.correctedUnitValue === null || write === null ? null : write.unitValue(correction.correctedUnitValue);
    return {
      correctionId: correction.correctionId,
      requestId: correction.requestId,
      sequence: correction.sequence,
      kind: correction.kind,
      ...(hidden
        ? {}
        : {
            previousAmount: money(correction.previousAmount),
            correctedAmount: money(correction.correctedAmount),
            delta: money(correction.delta),
            correctedUnitValue: unitValue,
          }),
      correctedQuantity:
        correction.correctedQuantity === null || write === null ? null : write.quantity(correction.correctedQuantity),
      correctedWorkedSeconds: correction.correctedWorkedSeconds,
      previousCategory: before.category,
      correctedCategory: correction.correctedCategory,
      previousDateIncurred: before.dateIncurred,
      correctedDateIncurred: correction.correctedDateIncurred,
      previousDescription: before.description,
      correctedDescription: correction.correctedDescription,
      reason: correction.reason,
      approvedBy: people(correction.approvedBy),
      approvedAt: correction.approvedAt,
    };
  });
}

/** The values a request states, named as its record's kind names them (§6). */
function requestValues(recordType: RecordType, request: StoredRequest): Record<string, Units> {
  const write = units(recordType);
  const stated: [string, Units | null][] = (() => {
    const { newQuantity: quantity, newUnitValue: unit, newAmount: amount } = request;
    const q = quantity === null || write === null ? null : write.quantity(quantity);
    const u = unit === null || write === null ? null : write.unitValue(unit);
    const a = amount === null ? null : money(amount);
    switch (recordType) {
      case "timesheet_entry":
        return [["workedSeconds", request.newWorkedSeconds], ["billableSeconds", q], ["rate", u]];
      case "inventory_mutation":
        return [["quantity", q], ["unitCost", u]];
      case "equipment_usage_record":
        return [["durationMinutes", q], ["costRate", u]];
      case "expense_entry":
        return [
          ["amount", a],
          ["category", request.newCategory],
          ["dateIncurred", request.newDateIncurred],
          ["description", request.newDescription],
        ];
      case "invoice_line_item":
        return [["amount", a]];
    }
  })();
  return Object.fromEntries(stated.filter((pair): pair is [string, Units] => pair[1] !== null));
}

export function requestView(actor: Person, record: StoredRecord, request: StoredRequest, people: People): RequestView {
  const { recordType } = record.detail;
  const values = request.kind === "void" ? null : requestValues(recordType, request);
  const hidden = hidesLabourValues(actor, recordType);
  const left = hidden && values !== null && "rate" in values;
  if (left) delete values.rate;
  return {
    requestId: request.requestId,
    recordId: record.recordId,
    recordType,
    jobId: record.jobId,
    kind: request.kind,
    reason: request.reason,
    values,
    baseSequence: request.baseSequence,
    requestedBy: people(request.requestedBy),
    requestedAt: request.requestedAt,
    status: request.status,
    decidedBy: request.decidedBy === null ? null : people(request.decidedBy),
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
    ...(may(actor.role, "seeLabourValues") ? {} : { valuesHidden: left }),
  };
}
