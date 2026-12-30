import { z } from "zod";

// The strict output schemas of the payroll answers (§6.2): a key that is not listed fails the request.

const text = z.string();
const whole = z.number().int();
const time = z.date().transform((at) => at.toISOString());
const money = z.string().regex(/^-?\d+\.\d{2}$/);
const person = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });

export const unexportedFiguresSchema = z.strictObject({
  entryCount: whole,
  grossValue: money,
  selectionDigest: text,
  pendingRequests: whole,
  hoursAboveShift: whole,
});

export const unexportedEntrySchema = z.strictObject({
  recordId: text,
  worker: person,
  classification: text,
  jobId: text,
  jobTitle: text,
  workDate: text,
  workedSeconds: whole,
  billableSeconds: whole,
  grossValue: money,
  requestWaiting: z.boolean(),
  hoursAboveShift: z.boolean(),
});

export const exportSchema = z.strictObject({
  exportId: text,
  periodStart: text,
  periodEnd: text,
  createdBy: person,
  createdAt: time,
  entryCount: whole,
  grossValue: money,
  pendingRequests: whole,
  hoursAboveShift: whole,
});

export const payrollRecordSchema = z.strictObject({
  payrollRecordId: text,
  worker: person,
  classification: text,
  workedSeconds: whole,
  billableSeconds: whole,
  grossValue: money,
  entryCount: whole,
  correctedSinceExport: z.boolean(),
  requestWaiting: z.boolean(),
});

export const correctedAfterExportSchema = z.strictObject({
  recordId: text,
  worker: person,
  jobId: text,
  jobTitle: text,
  workDate: text,
  exportId: text,
  exportedGross: money,
  currentGross: money,
  difference: money,
  lastCorrectedAt: time,
});
