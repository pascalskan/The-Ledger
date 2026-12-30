import { z } from "zod";
import { fileRef, maybe, text, time, whole } from "./responses";

// `MySubmission` and `MyIssue` (§6.3): the sender's own shapes, not the reviewer's with fields removed.
// Strict, so a rate, value, flag or reviewer fails the request instead of being sent.

const common = {
  submissionId: text,
  jobId: text,
  shiftId: maybe,
  status: text,
  submittedAt: time,
  rejectedSubmissionRef: maybe,
  rejectionReason: maybe,
  canWithdraw: z.boolean(),
  canCorrect: z.boolean(),
};

export const mySubmission = z.discriminatedUnion("type", [
  z.strictObject({
    ...common,
    type: z.literal("timesheet"),
    startedAt: time,
    endedAt: time,
    breakMinutes: whole,
    workedSeconds: whole,
    notes: maybe,
    pmClosed: z.boolean(),
  }),
  z.strictObject({
    ...common,
    type: z.literal("report"),
    workSummary: text,
    stockLines: z.array(z.strictObject({ stockItemId: text, quantity: text, notes: maybe })),
    equipmentLines: z.array(z.strictObject({ assetId: text, durationMinutes: whole, notes: maybe })),
    observations: z.array(z.strictObject({ type: text, description: text, photos: z.array(fileRef) })),
    photos: z.array(fileRef),
  }),
  z.strictObject({
    ...common,
    type: z.literal("expense"),
    amount: text,
    currency: text,
    category: text,
    dateIncurred: text,
    description: text,
    billableToClient: z.boolean(),
    sourceIssueId: maybe,
    receipt: fileRef.nullable(),
    isDirect: z.boolean(),
    directReason: maybe,
  }),
]);

export const myIssue = z.strictObject({
  issueId: text,
  jobId: text,
  issueType: text,
  severity: text,
  title: text,
  description: text,
  costRequest: z.boolean(),
  status: text,
  resolutionNote: maybe,
  photos: z.array(fileRef),
});
