import { z } from "zod";
import { decodeCursor, MAX_FILE_BYTES, parsePageQuery, ValidationError } from "../../../platform";
import { SHARE_CATEGORIES } from "../domain/document";
import { UPLOAD_TYPES } from "../domain/upload";
import { isMoment } from "./request-inputs";

// The bodies and queries of the document routes (§6). Every schema refuses unknown fields, so a
// client, site or job sent with a share is refused: they come from the source (§4.5).

const id = z.string().uuid().transform((value) => value.toLowerCase());
const common = { title: z.string().max(5000), category: z.enum(SHARE_CATEGORIES) };

export const shareFields = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("report_summary"),
    submissionId: id,
    correctionNo: z.number().int().min(0),
    observationLines: z
      .array(z.number().int().min(1))
      .max(200)
      .refine((lines) => new Set(lines).size === lines.length),
    ...common,
  }),
  z.strictObject({ kind: z.literal("report_photo"), fileId: id, ...common }),
  z.strictObject({ kind: z.literal("file"), uploadId: id, ...common }),
]);

/** A site, and a job on it or none for the site's own document. */
export const uploadFields = z.strictObject({
  siteId: id,
  jobId: id.optional(),
  contentType: z.enum(UPLOAD_TYPES),
  sizeBytes: z.number().int().min(1).max(MAX_FILE_BYTES),
});

const SEND_JSON = "Send the document details as JSON.";
const SENTENCES: Readonly<Record<string, string>> = {
  kind: "Choose what to share.",
  submissionId: "Choose a report.",
  fileId: "Choose a photo.",
  correctionNo: "Send the correction number of the report you looked at.",
  observationLines: "Choose observations of this report, each once.",
  title: "Enter a title.",
  category: "Choose a category.",
  uploadId: "Choose an uploaded file.",
  siteId: "Choose a site.",
  jobId: "Choose a job.",
  contentType: "Choose a PDF, JPEG or PNG file.",
  sizeBytes: "A file can be at most 10 MB.",
};

export function documentFields<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError(undefined, { body: [SEND_JSON] });
  }
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const [field] = issue.path;
    if (typeof field === "string") details[field] = [SENTENCES[field] ?? SEND_JSON];
    else {
      details.body = [
        issue.code === z.ZodIssueCode.unrecognized_keys ? "The request contains a field that is not allowed." : SEND_JSON,
      ];
    }
  }
  throw new ValidationError(undefined, details);
}

/** `limit` and `cursor`, with the filters the route allows; a cursor is a moment and an id. */
export function documentQuery<S extends z.ZodRawShape>(
  query: Readonly<Record<string, unknown>>,
  filters: S,
  idKey: "shareId" | "submissionId" | "uploadId",
) {
  const { limit: _limit, cursor: _cursor, ...rest } = query;
  const parsed = z.strictObject(filters).safeParse(rest);
  if (!parsed.success) throw new ValidationError(undefined, { query: ["This list does not take that filter."] });
  const { limit, cursor } = parsePageQuery(query);
  let after: { readonly position: string; readonly id: string } | null = null;
  if (cursor !== undefined) {
    const schema = z.strictObject({ at: z.string().refine(isMoment), [idKey]: z.string().uuid() });
    const key = decodeCursor(cursor, schema) as Record<string, string>;
    after = { position: key.at!, id: key[idKey]! };
  }
  return { limit, after, filters: parsed.data };
}

export const documentFilters = {
  client: { siteId: id.optional(), jobId: id.optional(), category: z.enum(SHARE_CATEGORIES).optional() },
  staff: { jobId: id.optional(), siteId: id.optional() },
  // One of the two: a job's reports and documents, or a site's own documents.
  shareable: { jobId: id.optional(), siteId: id.optional() },
};

export const shareKey = (row: { readonly position: string; readonly shareId: string }) => ({
  at: row.position,
  shareId: row.shareId,
});
