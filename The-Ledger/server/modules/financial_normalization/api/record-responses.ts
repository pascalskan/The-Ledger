import type { Response } from "express";
import { z } from "zod";
import { may } from "../domain/access-policy";
import { CORRECTION_KINDS, RECORD_STATUSES, RECORD_TYPES, REQUEST_STATUSES } from "../domain/values";

// The strict output schemas of §6.2, one for each reader's shape: a key that is not listed fails the
// request instead of being sent. What a reader may not see has no key in that reader's schema.

const text = z.string();
const maybe = text.nullable();
const whole = z.number().int();
const time = z.date().transform((at) => at.toISOString());
const money = z.string().regex(/^-?\d+\.\d{2}$/);
const unitCost = z.string().regex(/^\d+\.\d{4}$/);
const quantity = z.string().regex(/^\d+\.\d{3}$/);
const person = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });

export interface Sight {
  readonly labourValues: boolean;
  readonly payrollFacts: boolean;
  readonly classification: boolean;
}

export const sightOf = (role: string): Sight => ({
  labourValues: may(role, "seeLabourValues"),
  payrollFacts: may(role, "seePayrollFacts"),
  classification: may(role, "seeClassification"),
});

function recordShape(sight: Sight) {
  const head = {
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
  const amounts = { originalAmount: money, currentAmount: money };
  const hours = {
    shiftId: text,
    startedAt: time,
    endedAt: time,
    workDate: text,
    breakMinutes: whole,
    workedSeconds: whole,
    billableSeconds: whole,
    pmClosed: z.boolean(),
    ...(sight.classification ? { classification: text } : {}),
  };
  const labour = sight.labourValues
    ? {
        ...amounts,
        detail: z.strictObject({ ...hours, rate: money, rateSource: text, billableAdjustmentReason: maybe }),
        current: z.strictObject({ quantity: whole, unitValue: money, workedSeconds: whole }),
      }
    : { detail: z.strictObject(hours), current: z.strictObject({ quantity: whole, workedSeconds: whole }) };

  return [
    { ...head, recordType: z.literal("timesheet_entry"), ...labour },
    {
      ...head,
      ...amounts,
      recordType: z.literal("inventory_mutation"),
      detail: z.strictObject({ stockItemId: text, quantity, unit: text, locationId: text, unitCost }),
      current: z.strictObject({ quantity, unitValue: unitCost, workedSeconds: z.null() }),
    },
    {
      ...head,
      ...amounts,
      recordType: z.literal("equipment_usage_record"),
      detail: z.strictObject({ assetId: text, durationMinutes: whole, costModel: text, costRate: money }),
      current: z.strictObject({ quantity: whole, unitValue: money, workedSeconds: z.null() }),
    },
    {
      ...head,
      ...amounts,
      recordType: z.literal("expense_entry"),
      detail: z.strictObject({
        category: text,
        dateIncurred: text,
        description: text,
        billableToClient: z.boolean(),
        receiptFileId: maybe,
        receiptOverrideReason: maybe,
        directReason: maybe,
      }),
      current: z.strictObject({ category: text, dateIncurred: text, description: text }),
    },
    {
      ...head,
      ...amounts,
      recordType: z.literal("invoice_line_item"),
      detail: z.strictObject({ sourceRecordId: text, description: text, inclusionStatus: text }),
      current: z.null(),
    },
  ] as const;
}

const units = z.union([text, whole]);

function correctionShape(sight: Sight, labour: boolean) {
  const figures = {
    previousAmount: money,
    correctedAmount: money,
    delta: money,
    correctedUnitValue: maybe,
  };
  return z.strictObject({
    correctionId: text,
    requestId: text,
    sequence: whole,
    kind: z.enum(CORRECTION_KINDS),
    ...(labour && !sight.labourValues ? {} : figures),
    correctedQuantity: units.nullable(),
    correctedWorkedSeconds: whole.nullable(),
    previousCategory: maybe,
    correctedCategory: maybe,
    previousDateIncurred: maybe,
    correctedDateIncurred: maybe,
    previousDescription: maybe,
    correctedDescription: maybe,
    reason: text,
    approvedBy: person,
    approvedAt: time,
  });
}

/** The values each kind states; a labour request shows `rate` only to who may see labour values. */
function requestShape(sight: Sight, labour: boolean) {
  const values = z.strictObject({
    ...(labour
      ? { workedSeconds: whole, billableSeconds: whole, ...(sight.labourValues ? { rate: money } : {}) }
      : {
          quantity: units,
          unitCost,
          durationMinutes: whole,
          costRate: money,
          amount: money,
          category: text,
          dateIncurred: text,
          description: text,
        }),
  });
  return z.strictObject({
    requestId: text,
    recordId: text,
    recordType: z.enum(RECORD_TYPES),
    jobId: text,
    kind: z.enum(CORRECTION_KINDS),
    reason: text,
    values: values.partial().nullable(),
    baseSequence: whole,
    requestedBy: person,
    requestedAt: time,
    status: z.enum(REQUEST_STATUSES),
    decidedBy: person.nullable(),
    decidedAt: time.nullable(),
    decisionNote: maybe,
    ...(sight.labourValues ? {} : { valuesHidden: z.boolean() }),
  });
}

/** A record of a list, in the shape its reader may be sent. */
export function recordSchema(sight: Sight): z.ZodTypeAny {
  const [sheet, mutation, usage, expense, line] = recordShape(sight);
  return z.discriminatedUnion("recordType", [
    z.strictObject(sheet),
    z.strictObject(mutation),
    z.strictObject(usage),
    z.strictObject(expense),
    z.strictObject(line),
  ]);
}

/** A record with its corrections and requests. */
export function recordDetailSchema(sight: Sight): z.ZodTypeAny {
  const [sheet, mutation, usage, expense, line] = recordShape(sight);
  const chain = (labour: boolean) => ({
    corrections: z.array(correctionShape(sight, labour)),
    requests: z.array(requestShape(sight, labour)),
  });
  return z.discriminatedUnion("recordType", [
    z.strictObject({ ...sheet, ...chain(true) }),
    z.strictObject({ ...mutation, ...chain(false) }),
    z.strictObject({ ...usage, ...chain(false) }),
    z.strictObject({ ...expense, ...chain(false) }),
    z.strictObject({ ...line, ...chain(false) }),
  ]);
}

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

/** A body that does not fit its schema is a fault of ours: a plain error, so a `500`. */
function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("A response does not fit its schema");
  return parsed.data;
}

export function sendOne(res: Response, schema: z.ZodTypeAny, value: unknown): void {
  res.status(200).json({ data: shaped(schema, value) });
}

export function sendPage(
  res: Response,
  schema: z.ZodTypeAny,
  page: { readonly data: readonly unknown[]; readonly pagination: object },
): void {
  res.json({ data: page.data.map((item) => shaped(schema, item)), pagination: page.pagination });
}
