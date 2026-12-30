import type { Response } from "express";
import { z } from "zod";
import { CORRECTION_KINDS, RECORD_STATUSES, RECORD_TYPES, REQUEST_STATUSES, type RecordType, type Sight } from "../application/context";

// The strict output schemas of §6.2, for each reader's sight and each kind of record: a key that is not
// listed fails the request instead of being sent. What a reader may not see has no key in that
// reader's schema.

const text = z.string();
const maybe = text.nullable();
const whole = z.number().int();
const time = z.date().transform((at) => at.toISOString());
const money = z.string().regex(/^-?\d+\.\d{2}$/);
const unitCost = z.string().regex(/^\d+\.\d{4}$/);
const quantity = z.string().regex(/^\d+\.\d{3}$/);
const person = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });

/** The part of a shape that only a reader of the kind's figures is given. */
const figures = <Shape extends z.ZodRawShape>(sight: Sight, recordType: RecordType, shape: Shape): Shape | Record<string, never> =>
  sight.hides(recordType) ? {} : shape;

function headShape(sight: Sight) {
  return {
    recordId: text,
    jobId: text,
    jobTitle: text,
    worker: person.nullable(),
    isDirect: z.boolean(),
    addedBy: person.nullable(),
    submissionId: text,
    lineNo: whole,
    currency: text,
    status: z.enum(RECORD_STATUSES),
    sequence: whole,
    pendingRequestId: maybe,
    approvedBy: person,
    approvedAt: time,
    charge: z
      .strictObject({
        expenseRecordId: text,
        expenseAmount: money,
        lineRecordId: text,
        chargeAmount: money,
        chargeDiffers: z.boolean(),
      })
      .nullable(),
    ...(sight.payrollFacts ? { payrollRecordId: maybe } : {}),
  };
}

/** `detail` and `current` of each kind, without the figures a reader does not see. */
function kindShapes(sight: Sight): Record<RecordType, { detail: z.ZodTypeAny; current: z.ZodTypeAny }> {
  const times = { workedSeconds: whole, billableSeconds: whole };
  const expense = { category: text, dateIncurred: text, description: text };
  return {
    timesheet_entry: {
      detail: z.strictObject({
        shiftId: text,
        startedAt: time,
        endedAt: time,
        workDate: text,
        breakMinutes: whole,
        ...times,
        pmClosed: z.boolean(),
        ...(sight.classification ? { classification: text } : {}),
        ...figures(sight, "timesheet_entry", { rate: money, rateSource: text, billableAdjustmentReason: maybe }),
      }),
      current: z.strictObject({ ...times, ...figures(sight, "timesheet_entry", { rate: money }) }),
    },
    inventory_mutation: {
      detail: z.strictObject({
        stockItemId: text,
        stockItemName: text,
        quantity,
        unit: text,
        locationId: text,
        locationName: text,
        ...figures(sight, "inventory_mutation", { unitCost }),
      }),
      current: z.strictObject({ quantity, ...figures(sight, "inventory_mutation", { unitCost }) }),
    },
    equipment_usage_record: {
      detail: z.strictObject({
        assetId: text,
        assetName: text,
        durationMinutes: whole,
        costModel: text,
        ...figures(sight, "equipment_usage_record", { costRate: money }),
      }),
      current: z.strictObject({
        durationMinutes: whole,
        ...figures(sight, "equipment_usage_record", { costRate: money }),
      }),
    },
    expense_entry: {
      detail: z.strictObject({
        ...expense,
        billableToClient: z.boolean(),
        receiptFileId: maybe,
        receiptOverrideReason: maybe,
        directReason: maybe,
      }),
      current: z.strictObject(expense),
    },
    invoice_line_item: {
      detail: z.strictObject({ sourceRecordId: text, description: text, inclusionStatus: text }),
      current: z.null(),
    },
  };
}

/** The keys of one record of this kind, to which the detail view adds its chain. */
function recordShape(sight: Sight, recordType: RecordType) {
  return {
    ...headShape(sight),
    recordType: z.literal(recordType),
    ...figures(sight, recordType, { originalAmount: money, currentAmount: money }),
    ...kindShapes(sight)[recordType],
  };
}

export function correctionSchema(sight: Sight, recordType: RecordType) {
  const nothing = z.null();
  const cost = recordType === "expense_entry";
  const kinds: Record<RecordType, readonly [z.ZodTypeAny, z.ZodTypeAny, z.ZodTypeAny]> = {
    timesheet_entry: [whole, money, whole],
    inventory_mutation: [quantity, unitCost, nothing],
    equipment_usage_record: [whole, money, nothing],
    expense_entry: [nothing, nothing, nothing],
    invoice_line_item: [nothing, nothing, nothing],
  };
  const [corrected, unit, worked] = kinds[recordType];
  const fact = cost ? text : nothing;
  return z.strictObject({
    correctionId: text,
    requestId: text,
    sequence: whole,
    kind: z.enum(CORRECTION_KINDS),
    ...figures(sight, recordType, {
      previousAmount: money,
      correctedAmount: money,
      delta: money,
      correctedUnitValue: unit,
    }),
    correctedQuantity: corrected,
    correctedWorkedSeconds: worked,
    previousCategory: fact,
    correctedCategory: fact,
    previousDateIncurred: fact,
    correctedDateIncurred: fact,
    previousDescription: fact,
    correctedDescription: fact,
    reason: text,
    approvedBy: person,
    approvedAt: time,
  });
}

/** The values each kind states, only those stated. */
function valuesShape(sight: Sight, recordType: RecordType): z.ZodRawShape {
  switch (recordType) {
    case "timesheet_entry":
      return { workedSeconds: whole, billableSeconds: whole, ...figures(sight, recordType, { rate: money }) };
    case "inventory_mutation":
      return { quantity, ...figures(sight, recordType, { unitCost }) };
    case "equipment_usage_record":
      return { durationMinutes: whole, ...figures(sight, recordType, { costRate: money }) };
    case "expense_entry":
      return { amount: money, category: text, dateIncurred: text, description: text };
    case "invoice_line_item":
      return { amount: money };
  }
}

export function requestSchema(sight: Sight, recordType: RecordType) {
  return z.strictObject({
    requestId: text,
    recordId: text,
    recordType: z.enum(RECORD_TYPES),
    jobId: text,
    kind: z.enum(CORRECTION_KINDS),
    reason: text,
    values: z.strictObject(valuesShape(sight, recordType)).partial().nullable(),
    baseSequence: whole,
    requestedBy: person,
    requestedAt: time,
    status: z.enum(REQUEST_STATUSES),
    decidedBy: person.nullable(),
    decidedAt: time.nullable(),
    decisionNote: maybe,
    ...(sight.marksHidden ? { valuesHidden: z.boolean() } : {}),
  });
}

/** One of the five shapes, chosen by `recordType`. */
function byKind(shape: (recordType: RecordType) => z.ZodRawShape): z.ZodTypeAny {
  const [first, ...rest] = RECORD_TYPES.map((recordType) =>
    z.strictObject({ ...shape(recordType), recordType: z.literal(recordType) }),
  );
  return z.discriminatedUnion("recordType", [first!, ...rest]);
}

/** A record of a list, in the shape its reader may be sent. */
export const recordSchema = (sight: Sight): z.ZodTypeAny => byKind((recordType) => recordShape(sight, recordType));

/** A record with its corrections and requests. */
export const recordDetailSchema = (sight: Sight): z.ZodTypeAny =>
  byKind((recordType) => ({
    ...recordShape(sight, recordType),
    corrections: z.array(correctionSchema(sight, recordType)),
    requests: z.array(requestSchema(sight, recordType)),
  }));

/** A request with its record and what approving it would do (§6.2). */
export const requestDetailSchema = (sight: Sight): z.ZodTypeAny => detailSchema(sight, () => ({}));

/** The answer of an approval: the detail, with the correction it made. */
export const approvalSchema = (sight: Sight): z.ZodTypeAny =>
  detailSchema(sight, (recordType) => ({
    correction: correctionSchema(sight, recordType),
    confirmedOwnEntry: z.boolean().nullable(),
  }));

function detailSchema(sight: Sight, more: (recordType: RecordType) => z.ZodRawShape): z.ZodTypeAny {
  const nullable = whole.nullable();
  const facts: z.ZodRawShape = sight.decides
    ? {
        exported: z.boolean(),
        overlaps: z.array(z.strictObject({ submissionId: text, jobId: text, startedAt: time, endedAt: time })),
        overlapsToConfirm: z.boolean(),
        costsToConfirm: z.array(z.strictObject({ recordId: text, jobId: text })),
        hoursAboveShift: z.boolean(),
        confirmedOwnEntry: z.boolean().nullable(),
      }
    : {};
  return byKind((recordType) => ({
    ...requestSchema(sight, recordType).shape,
    record: z.strictObject(recordShape(sight, recordType)),
    ...figures(sight, recordType, { resultingAmount: money.nullable() }),
    resultingWorkedSeconds: nullable,
    resultingBillableSeconds: nullable,
    chargeAfter: z
      .strictObject({ expenseAmount: money, chargeAmount: money, chargeDiffers: z.boolean() })
      .nullable(),
    chargeStands: z.boolean(),
    canDecide: z.boolean(),
    ...facts,
    ...more(recordType),
  }));
}

/** A request on its own: what asking and rejecting answer. */
export const requestAnswerSchema = (sight: Sight): z.ZodTypeAny =>
  byKind((recordType) => requestSchema(sight, recordType).shape);

/** A request of a list: with whose record it is, and of which job. */
export const listedRequestSchema = (sight: Sight): z.ZodTypeAny =>
  byKind((recordType) => ({
    ...requestSchema(sight, recordType).shape,
    jobTitle: text,
    worker: person.nullable(),
  }));

export const totalsSchema = z.strictObject({
  jobId: text,
  currency: z.literal("GBP"),
  labourCost: money,
  expenseCost: money,
  materialsCost: money,
  equipmentCost: money,
  totalCost: money,
  rechargedExpenses: money,
  notYetInvoiced: money,
  margin: z.null(),
  marginPercent: z.null(),
  marginUnavailableReason: z.literal("no_invoiced_line"),
  otherCurrencies: z.array(z.strictObject({ currency: text, expenseCost: money, rechargedExpenses: money })),
  pendingRequests: whole,
});

export const unappliedUsageSchema = z.strictObject({
  recordId: text,
  recordType: z.enum(RECORD_TYPES),
  jobId: text,
  approvedAt: time,
});

export const unappliedCorrectionSchema = unappliedUsageSchema.extend({ correctionId: text });

/** A body that does not fit its schema is a fault of ours: a plain error, so a `500`. */
export function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("A response does not fit its schema");
  return parsed.data;
}

export function sendOne(res: Response, schema: z.ZodTypeAny, value: unknown, status = 200): void {
  res.status(status).json({ data: shaped(schema, value) });
}

export function sendPage(
  res: Response,
  schema: z.ZodTypeAny,
  page: { readonly data: readonly unknown[]; readonly pagination: object },
): void {
  res.json({ data: page.data.map((item) => shaped(schema, item)), pagination: page.pagination });
}
