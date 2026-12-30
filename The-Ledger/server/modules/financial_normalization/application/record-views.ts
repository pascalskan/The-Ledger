import type { UsageNames } from "../../inventory";
import { chargeAmounts, type ChargeAmounts } from "../domain/correction";
import { fromUnits, toUnits, MONEY_SCALE, QUANTITY_SCALE, UNIT_SCALE } from "../domain/decimal";
import type { StoredCorrection, StoredRecord, StoredRequest } from "../domain/read-model";
import type { CorrectionKind, CostModel, RecordStatus, RecordType, RequestStatus } from "../domain/values";
import type { Sight } from "./context";
import type { People, PersonRef } from "./people";

// The answers of §6.2, made for one reader. What a reader may not see is never put in: each shape is
// built up field by field, so that nothing arrives by a spread of a stored row. A record whose figures
// are hidden has types of its own, with no place for a rate, a unit cost or an amount.

/** Seconds, minutes and counts are numbers; money, unit values and stock quantities are text. */
export type Units = string | number;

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

export interface HoursDetail {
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
export interface LabourDetail extends HoursDetail {
  readonly rate: string;
  readonly rateSource: string;
  readonly billableAdjustmentReason: string | null;
}
export interface StockQuantityDetail {
  readonly stockItemId: string;
  readonly stockItemName: string;
  readonly quantity: string;
  readonly unit: string;
  readonly locationId: string;
  readonly locationName: string;
}
export interface StockDetail extends StockQuantityDetail {
  readonly unitCost: string;
}
export interface UsageMinutesDetail {
  readonly assetId: string;
  readonly assetName: string;
  readonly durationMinutes: number;
  readonly costModel: CostModel;
}
export interface UsageDetail extends UsageMinutesDetail {
  readonly costRate: string;
}
export interface ExpenseFacts {
  readonly category: string;
  readonly dateIncurred: string;
  readonly description: string;
}
export interface ExpenseDetail extends ExpenseFacts {
  readonly billableToClient: boolean;
  readonly receiptFileId: string | null;
  readonly receiptOverrideReason: string | null;
  readonly directReason: string | null;
}
export interface LineDetail {
  readonly sourceRecordId: string;
  readonly description: string;
  readonly inclusionStatus: string;
}

export interface Hours {
  readonly workedSeconds: number;
  readonly billableSeconds: number;
}

type Kind<Type extends RecordType, Detail, Current> = Head & {
  readonly recordType: Type;
  readonly detail: Detail;
  readonly current: Current;
};

/** A record with everything it holds. */
export type WholeRecordView = Amounts &
  (
    | Kind<"timesheet_entry", LabourDetail, Hours & { readonly rate: string }>
    | Kind<"inventory_mutation", StockDetail, { readonly quantity: string; readonly unitCost: string }>
    | Kind<"equipment_usage_record", UsageDetail, { readonly durationMinutes: number; readonly costRate: string }>
    | Kind<"expense_entry", ExpenseDetail, ExpenseFacts>
    | Kind<"invoice_line_item", LineDetail, null>
  );

/** A record whose figures the reader does not see: quantities and times only. */
export type FiguresHiddenRecordView =
  | Kind<"timesheet_entry", HoursDetail, Hours>
  | Kind<"inventory_mutation", StockQuantityDetail, { readonly quantity: string }>
  | Kind<"equipment_usage_record", UsageMinutesDetail, { readonly durationMinutes: number }>;

export type RecordView = WholeRecordView | FiguresHiddenRecordView;

interface CorrectionHead {
  readonly correctionId: string;
  readonly requestId: string;
  readonly sequence: number;
  readonly kind: CorrectionKind;
  /** In the units of `current`; null for a cost and its charge. */
  readonly correctedQuantity: Units | null;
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
export interface WholeCorrectionView extends CorrectionHead {
  readonly previousAmount: string;
  readonly correctedAmount: string;
  readonly delta: string;
  readonly correctedUnitValue: string | null;
}
/** Of a record whose figures are hidden. */
export type FiguresHiddenCorrectionView = CorrectionHead;
export type CorrectionView = WholeCorrectionView | FiguresHiddenCorrectionView;

/** The values a request states, named as its record's kind names them; only those stated (§6). */
export interface HoursValues {
  readonly workedSeconds?: number;
  readonly billableSeconds?: number;
}
export interface LabourValues extends HoursValues {
  readonly rate?: string;
}
export interface StockQuantityValues {
  readonly quantity?: string;
}
export interface StockValues extends StockQuantityValues {
  readonly unitCost?: string;
}
export interface MinutesValues {
  readonly durationMinutes?: number;
}
export interface UsageValues extends MinutesValues {
  readonly costRate?: string;
}
export interface ExpenseValues {
  readonly amount?: string;
  readonly category?: string;
  readonly dateIncurred?: string;
  readonly description?: string;
}
export interface LineValues {
  readonly amount?: string;
}

interface RequestHead {
  readonly requestId: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly kind: CorrectionKind;
  readonly reason: string;
  readonly baseSequence: number;
  readonly requestedBy: PersonRef;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly decidedBy: PersonRef | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}
/** `values` is null for a void. */
type Stated<Type extends RecordType, Values> = { readonly recordType: Type; readonly values: Values | null };

export type WholeRequestView = RequestHead &
  (
    | Stated<"timesheet_entry", LabourValues>
    | Stated<"inventory_mutation", StockValues>
    | Stated<"equipment_usage_record", UsageValues>
    | Stated<"expense_entry", ExpenseValues>
    | Stated<"invoice_line_item", LineValues>
  );
/** A manager's: it says that a value was left out of `values`, and never an amount (§4.4). */
export type ManagerRequestView = RequestHead & { readonly valuesHidden: boolean } & (
    | Stated<"timesheet_entry", HoursValues>
    | Stated<"inventory_mutation", StockQuantityValues>
    | Stated<"equipment_usage_record", MinutesValues>
    | Stated<"expense_entry", ExpenseValues>
    | Stated<"invoice_line_item", LineValues>
  );
export type RequestView = WholeRequestView | ManagerRequestView;

/** A request of a list also says whose record it is, and of which job, as a record does. */
export type ListedRequestView = RequestView & { readonly jobTitle: string; readonly worker: PersonRef | null };

export type RecordDetailView = RecordView & {
  readonly corrections: readonly CorrectionView[];
  readonly requests: readonly RequestView[];
};

const places = (value: string, scale: number): string => fromUnits(toUnits(value, scale), scale);
const money = (value: string) => places(value, MONEY_SCALE);
const quantity = (value: string) => places(value, QUANTITY_SCALE);
const unitCost = (value: string) => places(value, UNIT_SCALE);
/** A whole number stored with places. */
const count = (value: string) => Number(toUnits(value, 0));

/** How the quantity and the unit value of each kind are written (§6); a cost and its charge have none. */
function units(recordType: RecordType) {
  switch (recordType) {
    case "timesheet_entry":
    case "equipment_usage_record":
      return { quantity: count, unitValue: money };
    case "inventory_mutation":
      return { quantity, unitValue: unitCost };
    case "expense_entry":
    case "invoice_line_item":
      return null;
  }
}

function needed<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("A record lacks a value of its kind");
  return value;
}

export function recordView(
  sight: Sight,
  record: StoredRecord,
  jobTitle: string,
  people: People,
  names: UsageNames,
): RecordView {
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
    ...(sight.payrollFacts ? { payrollRecordId: record.payrollRecordId } : {}),
  };
  const amounts = (): Amounts => ({
    originalAmount: money(record.originalAmount),
    currentAmount: money(record.currentAmount),
  });

  switch (detail.recordType) {
    case "timesheet_entry": {
      const hours: HoursDetail = {
        shiftId: detail.shiftId,
        startedAt: detail.startedAt,
        endedAt: detail.endedAt,
        workDate: detail.workDate,
        breakMinutes: detail.breakMinutes,
        workedSeconds: detail.workedSeconds,
        billableSeconds: detail.billableSeconds,
        pmClosed: detail.pmClosed,
        ...(sight.classification ? { classification: detail.classification } : {}),
      };
      const now: Hours = {
        workedSeconds: needed(current.workedSeconds),
        billableSeconds: count(needed(current.quantity)),
      };
      if (sight.hides(detail.recordType)) return { ...head, recordType: detail.recordType, detail: hours, current: now };
      return {
        ...head,
        ...amounts(),
        recordType: detail.recordType,
        detail: {
          ...hours,
          rate: money(detail.rate),
          rateSource: detail.rateSource,
          billableAdjustmentReason: detail.billableAdjustmentReason,
        },
        current: { ...now, rate: money(needed(current.unitValue)) },
      };
    }
    case "inventory_mutation": {
      const counted: StockQuantityDetail = {
        stockItemId: detail.stockItemId,
        stockItemName: needed(names.stockItems.get(detail.stockItemId)),
        quantity: quantity(detail.quantity),
        unit: detail.unit,
        locationId: detail.locationId,
        locationName: needed(names.locations.get(detail.locationId)),
      };
      const now = { quantity: quantity(needed(current.quantity)) };
      if (sight.hides(detail.recordType)) return { ...head, recordType: detail.recordType, detail: counted, current: now };
      return {
        ...head,
        ...amounts(),
        recordType: detail.recordType,
        detail: { ...counted, unitCost: unitCost(detail.unitCost) },
        current: { ...now, unitCost: unitCost(needed(current.unitValue)) },
      };
    }
    case "equipment_usage_record": {
      const used: UsageMinutesDetail = {
        assetId: detail.assetId,
        assetName: needed(names.assets.get(detail.assetId)),
        durationMinutes: detail.durationMinutes,
        costModel: detail.costModel,
      };
      const now = { durationMinutes: count(needed(current.quantity)) };
      if (sight.hides(detail.recordType)) return { ...head, recordType: detail.recordType, detail: used, current: now };
      return {
        ...head,
        ...amounts(),
        recordType: detail.recordType,
        detail: { ...used, costRate: money(detail.costRate) },
        current: { ...now, costRate: money(needed(current.unitValue)) },
      };
    }
    case "expense_entry":
      return {
        ...head,
        ...amounts(),
        recordType: detail.recordType,
        detail: {
          category: detail.category,
          dateIncurred: detail.dateIncurred,
          description: detail.description,
          billableToClient: detail.billableToClient,
          receiptFileId: detail.receiptFileId,
          receiptOverrideReason: detail.receiptOverrideReason,
          directReason: detail.directReason,
        },
        current: {
          category: needed(current.category),
          dateIncurred: needed(current.dateIncurred),
          description: needed(current.description),
        },
      };
    case "invoice_line_item":
      return {
        ...head,
        ...amounts(),
        recordType: detail.recordType,
        detail: {
          sourceRecordId: detail.sourceRecordId,
          description: detail.description,
          inclusionStatus: detail.inclusionStatus,
        },
        current: null,
      };
  }
}

/** A cost's facts, in the chain: none of another kind. */
type Facts = { readonly [Name in keyof ExpenseFacts]: string | null };
const NO_FACTS: Facts = { category: null, dateIncurred: null, description: null };

/**
 * The chain, oldest first. A cost's earlier facts are walked from the record as approved: each row
 * holds the state its correction left (§3.5).
 */
export function correctionViews(
  sight: Sight,
  record: StoredRecord,
  corrections: readonly StoredCorrection[],
  people: People,
): CorrectionView[] {
  const { detail } = record;
  const write = units(detail.recordType);
  let previous: Facts =
    detail.recordType === "expense_entry"
      ? { category: detail.category, dateIncurred: detail.dateIncurred, description: detail.description }
      : NO_FACTS;
  return corrections.map((correction) => {
    const before = previous;
    previous = {
      category: correction.correctedCategory,
      dateIncurred: correction.correctedDateIncurred,
      description: correction.correctedDescription,
    };
    const head: CorrectionHead = {
      correctionId: correction.correctionId,
      requestId: correction.requestId,
      sequence: correction.sequence,
      kind: correction.kind,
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
    if (sight.hides(detail.recordType)) return head;
    return {
      ...head,
      previousAmount: money(correction.previousAmount),
      correctedAmount: money(correction.correctedAmount),
      delta: money(correction.delta),
      correctedUnitValue:
        correction.correctedUnitValue === null || write === null ? null : write.unitValue(correction.correctedUnitValue),
    };
  });
}

/** The key and its value, or no key where nothing is stated. */
const stated = <Name extends string, Value>(name: Name, value: Value | null): { readonly [K in Name]?: Value } =>
  (value === null ? {} : { [name]: value }) as { readonly [K in Name]?: Value };

const mapped = <Value>(value: string | null, write: (value: string) => Value): Value | null =>
  value === null ? null : write(value);

/** The values of one kind's request: a hidden kind's have no place for a unit value. */
function requestValues(recordType: RecordType, hidden: boolean, request: StoredRequest) {
  const { newQuantity, newUnitValue, newAmount } = request;
  switch (recordType) {
    case "timesheet_entry": {
      const values: HoursValues = {
        ...stated("workedSeconds", request.newWorkedSeconds),
        ...stated("billableSeconds", mapped(newQuantity, count)),
      };
      const whole: LabourValues = { ...values, ...(hidden ? {} : stated("rate", mapped(newUnitValue, money))) };
      return { recordType, values: hidden ? values : whole };
    }
    case "inventory_mutation": {
      const values: StockQuantityValues = stated("quantity", mapped(newQuantity, quantity));
      const whole: StockValues = { ...values, ...(hidden ? {} : stated("unitCost", mapped(newUnitValue, unitCost))) };
      return { recordType, values: hidden ? values : whole };
    }
    case "equipment_usage_record": {
      const values: MinutesValues = stated("durationMinutes", mapped(newQuantity, count));
      const whole: UsageValues = { ...values, ...(hidden ? {} : stated("costRate", mapped(newUnitValue, money))) };
      return { recordType, values: hidden ? values : whole };
    }
    case "expense_entry": {
      const values: ExpenseValues = {
        ...stated("amount", mapped(newAmount, money)),
        ...stated("category", request.newCategory),
        ...stated("dateIncurred", request.newDateIncurred),
        ...stated("description", request.newDescription),
      };
      return { recordType, values };
    }
    case "invoice_line_item": {
      const values: LineValues = stated("amount", mapped(newAmount, money));
      return { recordType, values };
    }
  }
}

export function requestView(
  sight: Sight,
  record: { readonly recordId: string; readonly jobId: string; readonly recordType: RecordType },
  request: StoredRequest,
  people: People,
): RequestView {
  const hidden = sight.hides(record.recordType);
  const made = requestValues(record.recordType, hidden, request);
  const view = {
    requestId: request.requestId,
    recordId: record.recordId,
    jobId: record.jobId,
    kind: request.kind,
    reason: request.reason,
    baseSequence: request.baseSequence,
    requestedBy: people(request.requestedBy),
    requestedAt: request.requestedAt,
    status: request.status,
    decidedBy: request.decidedBy === null ? null : people(request.decidedBy),
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
    ...made,
    ...(request.kind === "void" ? { values: null } : {}),
  };
  return sight.marksHidden ? { ...view, valuesHidden: hidden && request.newUnitValue !== null } : view;
}
