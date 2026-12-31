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
