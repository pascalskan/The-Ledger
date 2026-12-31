import { z } from "zod";
import { decodeCursor, parsePageQuery, ValidationError } from "../../../platform";
import { REQUEST_STATUSES, REQUEST_TYPES } from "../domain/request";
import type { RequestPosition } from "../domain/request-repository";

// The bodies and queries of the request routes (§6). Every schema refuses unknown fields; the rules
// of the text are the domain's. A refusal never repeats what was sent.

const id = z.string().uuid().transform((value) => value.toLowerCase());
const text = z.string().max(5000);

export const submitFields = z.strictObject({
  requestKey: id,
  type: z.enum(REQUEST_TYPES),
  subject: text,
  details: text,
  siteId: id.optional(),
  jobId: id.optional(),
});
export const resolveFields = z.strictObject({ note: text });
export const declineFields = z.strictObject({ reason: text });
export const linkFields = z.strictObject({ jobId: id });

const SEND_JSON = "Send the request details as JSON.";
const SENTENCES: Readonly<Record<string, string>> = {
  requestKey: "Send a request key.",
  type: "Choose a type of request.",
  subject: "Enter a subject.",
  details: "Enter the details.",
  siteId: "Choose a site.",
  jobId: "Choose a job.",
  note: "Enter a note.",
  reason: "Enter a reason.",
};

export function requestFields<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError(undefined, { body: [SEND_JSON] });
  }
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const [field] = issue.path;
    if (typeof field === "string") details[field] = [SENTENCES[field] ?? SEND_JSON];
    else details.body = [issue.code === z.ZodIssueCode.unrecognized_keys ? "The request contains a field that is not allowed." : SEND_JSON];
  }
  throw new ValidationError(undefined, details);
}

// As the repository writes a position: a moment that exists, or PostgreSQL would be the one to refuse.
const MOMENT = /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
export const isMoment = (value: string): boolean => {
  const time = Date.parse(`${value.slice(0, 23)}Z`);
  return MOMENT.test(value) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(value.slice(0, 23));
};
const cursorSchema = z.strictObject({ submittedAt: z.string().refine(isMoment), requestId: z.string().uuid() });

/** `limit` and `cursor`, with the filters the route allows; anything else is refused. */
export function requestQuery<S extends z.ZodRawShape>(query: Readonly<Record<string, unknown>>, filters: S) {
  const { limit: _limit, cursor: _cursor, ...rest } = query;
  const parsed = z.strictObject(filters).safeParse(rest);
  if (!parsed.success) throw new ValidationError(undefined, { query: ["This list does not take that filter."] });
  const { limit, cursor } = parsePageQuery(query);
  let after: RequestPosition | null = null;
  if (cursor !== undefined) {
    const key = decodeCursor(cursor, cursorSchema);
    after = { position: key.submittedAt, requestId: key.requestId };
  }
  return { limit, after, filters: parsed.data };
}

export const listFilters = {
  // Any text: what is no visible job answers 404, as an unknown id does.
  client: { jobId: z.string().max(64).optional() },
  staff: { status: z.enum(REQUEST_STATUSES).optional(), escalated: z.enum(["true", "false"]).optional() },
};

export const pageKey = (row: { readonly position: string; readonly requestId: string }) => ({
  submittedAt: row.position,
  requestId: row.requestId,
});
