import type { Response } from "express";
import { z } from "zod";

// The shapes of §6. An answer that does not fit is a failure, never sent.

export const settingsSchema = z.strictObject({
  version: z.number().int(),
  defaultProvider: z.string().nullable(),
  syncMode: z.string(),
  retryEnabled: z.boolean(),
  retryMinutes: z.number().int(),
  sendFrom: z.string().nullable(),
});

export const providerSchema = z.strictObject({
  provider: z.string(),
  availability: z.enum(["not_available", "available"]),
  enabled: z.boolean(),
  isDefault: z.boolean(),
  canUpdate: z.boolean(),
  canVoid: z.boolean(),
  simulated: z.boolean(),
});

const record = {
  recordId: z.string(),
  jobId: z.string(),
  jobTitle: z.string(),
  provider: z.string().nullable(),
  accountingStatus: z.string(),
  blocked: z.literal("provider_off").nullable(),
  correctionRequired: z.boolean(),
  simulated: z.boolean(),
  failureCode: z.string().nullable(),
  attemptCount: z.number().int(),
  nextAttemptAt: z.string().nullable(),
  excludedReason: z.string().nullable(),
  version: z.string(),
  unsettledAttemptId: z.string().nullable(),
  checkAttemptId: z.string().nullable(),
  answerNote: z.string().nullable(),
  current: z.strictObject({
    amount: z.string(),
    currency: z.string(),
    entryDate: z.string(),
    category: z.string(),
    voided: z.boolean(),
    sequence: z.number().int(),
  }),
  held: z.strictObject({
    state: z.string(),
    amount: z.string().nullable(),
    entryDate: z.string().nullable(),
    category: z.string().nullable(),
    externalId: z.string().nullable(),
    confirmedAt: z.string().nullable(),
    how: z.string().nullable(),
  }),
};

export const recordSchema = z.strictObject(record);

const attempt = z.strictObject({
  attemptId: z.string(),
  operation: z.string(),
  amount: z.string(),
  sequence: z.number().int(),
  requestedBy: z.string().nullable(),
  createdAt: z.string(),
  outcome: z.string().nullable(),
  errorCode: z.string().nullable(),
  externalId: z.string().nullable(),
  lateOutcome: z.string().nullable(),
  settledAs: z.string().nullable(),
  simulated: z.boolean(),
});

const pagination = z.strictObject({
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  limit: z.number().int(),
});

export const recordDetailSchema = z.strictObject({
  ...record,
  attempts: z.strictObject({ data: z.array(attempt), pagination }),
});

export const summarySchema = z.strictObject({
  counts: z.record(z.string(), z.number().int()),
  correctionRequired: z.number().int(),
  simulated: z.number().int(),
});

export const sendSchema = z.strictObject({
  requestId: z.string(),
  provider: z.string(),
  scope: z.enum(["all", "records"]),
  recordCount: z.number().int(),
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  endedHow: z.string().nullable(),
});

function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("A response does not fit its schema");
  return parsed.data;
}

export const sendOne = (res: Response, schema: z.ZodTypeAny, value: unknown): void => {
  res.status(200).json({ data: shaped(schema, value) });
};

export const sendList = (res: Response, schema: z.ZodTypeAny, values: readonly unknown[]): void => {
  res.status(200).json({ data: values.map((value) => shaped(schema, value)) });
};

export const sendPage = (
  res: Response,
  schema: z.ZodTypeAny,
  page: { readonly data: readonly unknown[]; readonly pagination: object },
): void => {
  res.status(200).json({ data: page.data.map((item) => shaped(schema, item)), pagination: page.pagination });
};
