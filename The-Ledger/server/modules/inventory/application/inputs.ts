import { z } from "zod";
import { decodeCursor, parsePageQuery, ValidationError } from "../../../platform";

// The shape of what is sent, checked before a unit opens (§5.1). The values are the domain's to judge.

/** A copy that holds nothing else, or `400`. Only a field of the schema is named; no value is echoed. */
export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues.slice(0, 20)) {
    const field = issue.path.join(".");
    if (issue.code === z.ZodIssueCode.unrecognized_keys) details.body = ["The request contains a field that is not allowed."];
    else if (field === "") details.body = ["Send the request details as JSON."];
    else details[field] = ["This field is missing or not valid."];
  }
  throw new ValidationError(undefined, details);
}

const sent = z.unknown();
const text = z.string();
/** A field that may be left out or cleared. */
export const optional = <T>(raw: unknown, parse: (value: unknown) => T): T | null =>
  raw === undefined || raw === null ? null : parse(raw);

const paging = { limit: text.optional(), cursor: text.optional() };

const body = <S extends z.ZodRawShape>(shape: S) => z.strictObject(shape);

export const itemBody = body({
  itemId: sent,
  name: sent,
  sku: sent,
  category: sent,
  description: sent,
  unit: sent,
  reorderThreshold: sent,
  unitCost: sent,
});
export const itemChanges = body({ name: sent, sku: sent, category: sent, description: sent, reorderThreshold: sent });
export const costBody = body({ unitCost: sent });
export const locationBody = body({ locationId: sent, type: sent, name: sent, siteId: sent, holderWorkerId: sent });
export const locationChanges = body({ name: sent, holderWorkerId: sent });
export const replenishmentBody = body({
  movementId: sent,
  itemId: sent,
  locationId: sent,
  quantity: sent,
  unitCost: sent,
  note: sent,
  updateCatalogueCost: z.boolean().optional(),
});
export const transferBody = body({
  transferId: sent,
  itemId: sent,
  fromLocationId: sent,
  toLocationId: sent,
  quantity: sent,
  note: sent,
});
export const writeOffBody = body({ movementId: sent, itemId: sent, locationId: sent, quantity: sent, reason: sent });
export const askBody = body({ requestId: sent, itemId: sent, locationId: sent, quantity: sent, reason: sent });
export const noteBody = body({ note: sent });

const assetShape = {
  name: sent,
  type: sent,
  description: sent,
  serialNumber: sent,
  purchaseDate: sent,
  locationId: sent,
};
export const assetBody = body({ assetId: sent, ...assetShape, costModel: sent, costRate: sent, purchaseCost: sent });
export const assetChanges = body(assetShape);
export const rateBody = body({ costModel: sent, costRate: sent });
export const purchaseCostBody = body({ purchaseCost: sent });
export const assignmentBody = body({
  assignmentId: sent,
  targetType: sent,
  jobId: sent,
  workerId: sent,
  siteId: sent,
  replaces: sent,
});
export const maintenanceBody = body({ maintenanceId: sent, notes: sent });
export const completionBody = body({ notes: sent });
/** The kind alone, then the strict shape of that kind. */
export const askKind = z.object({ kind: sent });
export const askNewAssetBody = body({ requestId: sent, kind: sent, ...assetShape, costModel: sent, costRate: sent, purchaseCost: sent });
export const askRateBody = body({ requestId: sent, kind: sent, assetId: sent, costModel: sent, costRate: sent, againstRateId: sent });
export const askPurchaseCostBody = body({
  requestId: sent,
  kind: sent,
  assetId: sent,
  purchaseCost: sent,
  againstPurchaseCostId: sent,
});

export const pageQuery = z.strictObject(paging);
export const assetQuery = z.strictObject({
  ...paging,
  status: text.optional(),
  jobId: text.optional(),
  workerId: text.optional(),
  siteId: text.optional(),
});
export const itemQuery = z.strictObject({ ...paging, status: text.optional() });
export const locationQuery = z.strictObject({ ...paging, type: text.optional(), status: text.optional() });
export const requestQuery = z.strictObject({ ...paging, status: text.optional() });
export const movementQuery = z.strictObject({
  ...paging,
  itemId: text.optional(),
  locationId: text.optional(),
  jobId: text.optional(),
  madeBy: z.literal("people").optional(),
});
export const catalogueQuery = z.strictObject({ ...paging, ids: z.union([text, z.array(text)]).optional() });

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
/**
 * A real time, so that the cast in the query cannot fail. `Date` rolls 30 February over, and takes year
 * 0000, which PostgreSQL does not. It holds milliseconds: the text is kept to the microsecond.
 */
const isTime = (text: string) => {
  const toMillisecond = `${text.slice(0, 23)}Z`;
  const at = Date.parse(toMillisecond);
  return !text.startsWith("0000") && !Number.isNaN(at) && new Date(at).toISOString() === toMillisecond;
};
export const timeCursor = z.strictObject({ at: z.string().regex(TIME).refine(isTime), id: z.string().uuid() });
/** A list of requests runs either way, so its cursor says which: under the other filter it is a bad one. */
export const requestCursor = (queue: boolean) => timeCursor.extend({ queue: z.literal(queue) });
export const pairCursor = z.strictObject({ first: z.string().uuid(), second: z.string().uuid() });
export const idCursor = z.strictObject({ id: z.string().uuid() });

/** The page asked for, its cursor read by the list's own schema, or `400`. */
export function pageOf<T>(query: Readonly<Record<string, unknown>>, schema: z.ZodType<T>) {
  const { limit, cursor } = parsePageQuery(query);
  return { limit, after: cursor === undefined ? null : decodeCursor(cursor, schema) };
}
