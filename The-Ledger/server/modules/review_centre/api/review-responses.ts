import { z } from "zod";
import { SUBMISSION_FLAGS } from "../application/review-reads";
import { fileRef, maybe, personRef, summary, text, time, whole } from "./responses";

// What the managers' routes of §6.3 send: submissions as a list and one at a time. Each shape is
// strict, so a key that is not listed here fails the request.

const summaryFields = summary.shape;

export const queueItem = summary
  .omit({ decidedAt: true, decidedBy: true })
  .extend({ canDecide: z.boolean() });

export const limitNotice = z.strictObject({
  account: personRef,
  jobs: z.array(z.strictObject({ jobId: text, title: text })),
  warning: z.boolean(),
  limits: z.array(text),
  handEntries: z.boolean(),
  enteredBy: z.array(personRef),
});

export const historyItem = summary.extend({ correctionCount: whole });

export const download = z.strictObject({ url: text, expiresAt: time });

const value = z.union([text, z.number(), z.boolean(), z.null()]);
export const itemCorrection = z.strictObject({
  correctionId: text,
  submissionId: text,
  correctionNo: whole,
  correctedBy: personRef,
  correctedAt: time,
  reason: text,
  changes: z.array(z.strictObject({ field: text, lineNo: whole.nullable(), previous: value, value })),
});

const code = z.enum(SUBMISSION_FLAGS);
const flag = z.union([
  z.strictObject({ code }),
  z.strictObject({
    code,
    rows: z.array(
      z.strictObject({
        jobId: text,
        startedAt: time,
        endedAt: time,
        status: text,
        managerId: text,
        submissionId: text.optional(),
      }),
    ),
  }),
  z.strictObject({
    code,
    rows: z.array(z.strictObject({ submissionId: text, status: text, requiresCeo: z.boolean() })),
  }),
  z.strictObject({ code, lines: z.array(z.strictObject({ lineNo: whole, id: text })) }),
]);

const unopened = z.strictObject({
  ...summaryFields,
  correctionCount: whole,
  openRequired: z.literal(true),
  canDecide: z.literal(true),
});

const common = {
  ...summaryFields,
  correctionCount: whole,
  openRequired: z.literal(false),
  canDecide: z.boolean(),
  canApprove: z.boolean(),
  canReenter: z.boolean(),
  reviewToken: text,
  openedBy: personRef.nullable(),
  capturedAt: time.nullable(),
  offlineQueued: z.boolean(),
  flags: z.array(flag),
  rejectionReason: maybe,
  corrections: z.array(itemCorrection),
  chain: z.array(z.strictObject({ submissionId: text, status: text, submittedAt: time, correctionCount: whole })),
  chainHasHidden: z.boolean(),
};

const timesheet = z.strictObject({
  ...common,
  shiftId: text,
  startedAt: time,
  endedAt: time,
  breakMinutes: whole,
  workedSeconds: whole,
  firstHours: z.strictObject({ submissionId: text, workedSeconds: whole, breakMinutes: whole }).nullable(),
  notes: maybe,
  pmClosed: z.boolean(),
  pmClosedBy: personRef.nullable(),
  pmCloseReason: maybe,
  recordedBy: personRef,
  startReceivedAt: time,
  endReceivedAt: time.nullable(),
  // Null for a PM who could not check this timesheet (§4.4).
  pricing: z
    .strictObject({
      rate: text,
      rateCurrency: text,
      rateSource: text,
      rateSetBy: personRef,
      billableSeconds: whole,
      grossValue: text,
      billableAdjustmentReason: maybe,
    })
    .nullable(),
  heldShiftId: maybe,
});

const report = z.strictObject({
  ...common,
  shiftId: text,
  shiftStartedAt: time,
  shiftEndedAt: time.nullable(),
  workSummary: text,
  stockLines: z.array(
    z.strictObject({
      lineNo: whole,
      stockItemId: text,
      name: text,
      unit: text,
      status: text,
      quantity: text,
      notes: maybe,
      suggestedLocation: z.strictObject({ locationId: text, name: text }).nullable(),
    }),
  ),
  equipmentLines: z.array(
    z.strictObject({
      lineNo: whole,
      assetId: text,
      name: text,
      status: text,
      durationMinutes: whole,
      notes: maybe,
    }),
  ),
  observations: z.array(
    z.strictObject({ observationNo: whole, type: text, description: text, photos: z.array(fileRef) }),
  ),
  photos: z.array(fileRef),
});

const expense = z.strictObject({
  ...common,
  amount: text,
  currency: text,
  category: text,
  dateIncurred: text,
  description: text,
  billableToClient: z.boolean(),
  sourceIssueId: maybe,
  assignmentRemovedAt: time.nullable(),
  receipt: fileRef.nullable(),
  receiptOverrideReason: maybe,
  directReason: maybe,
});

/** The answer of an added direct cost: a sender whose scope has left the job is given no token. */
export const directCostDetail = expense.extend({ reviewToken: maybe });

const OPENED = { timesheet, report, expense } as const;

/** The schema of a detail: the summary alone until a possible decider opens it (§4.2). */
export const detailSchema = (value: { readonly openRequired: boolean; readonly type: keyof typeof OPENED }) =>
  value.openRequired ? unopened : OPENED[value.type];

/** What the approved report's lines were priced at: in the answer of an approval and nowhere else. */
const applied = z.strictObject({
  stockLines: z.array(
    z.strictObject({ lineNo: whole, locationId: text, locationName: text, unitCost: text, currency: text }),
  ),
  equipmentLines: z.array(z.strictObject({ lineNo: whole, costModel: text, costRate: text, currency: text })),
});
const approvedReport = report.extend({ applied: applied.nullable() });

export const approvalSchema = (value: Parameters<typeof detailSchema>[0]) =>
  !value.openRequired && value.type === "report" ? approvedReport : detailSchema(value);
