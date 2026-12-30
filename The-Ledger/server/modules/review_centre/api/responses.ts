import type { Response } from "express";
import { z } from "zod";

// The shapes of §6.3 that several routes share. Every body passes its schema on the way out, and each
// is strict: a key that is not listed fails the request instead of being sent.

export const time = z.date().transform((at) => at.toISOString());
export const text = z.string();
export const maybe = text.nullable();
export const whole = z.number().int();

export const personRef = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });

export const fileRef = z.strictObject({
  fileId: text,
  purpose: text,
  position: whole,
  observationNo: whole.nullable(),
  contentType: text,
  byteSize: whole,
  arrived: z.boolean(),
});

/** An entry of a history: the queue's entry without what the viewer may do. */
export const summary = z.strictObject({
  submissionId: text,
  type: text,
  job: z.strictObject({ jobId: text, title: text }),
  submitter: personRef,
  isDirect: z.boolean(),
  enteredFor: personRef.nullable(),
  submittedAt: time,
  status: text,
  requiresCeo: z.boolean(),
  arrivedLate: z.boolean(),
  opened: z.boolean(),
  isCorrection: z.boolean(),
  decidedAt: time.nullable(),
  decidedBy: personRef.nullable(),
});

/**
 * A body that does not fit its schema is a fault of ours: a plain error, so a `500`. A `ZodError`
 * would be answered as the caller's mistake, naming the keys.
 */
function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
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
