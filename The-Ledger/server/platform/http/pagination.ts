import type { ZodType, ZodTypeDef } from "zod";
import { ValidationError } from "../errors/app-error";

// PA-01, Phase 1 spec section 5.5 (Phase 0 OQ-17): the pagination helper every list endpoint uses.
// `limit` is rejected, never clamped. A cursor carries sort keys only: it is not a credential and
// never decides tenancy (the repository applies tenantWhere to every page). Cursors are never logged
// and never echoed in an error.

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
const MAX_CURSOR_LENGTH = 1024;
const MAX_KEY_FIELDS = 8;
const LIMIT_MESSAGE = "The limit must be a whole number from 1 to 200.";
const CURSOR_MESSAGE = "The cursor is not valid.";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type CursorValue = string | number | boolean | null;
/** A flat sort key: at most eight string, number, boolean or null values. */
export type CursorKey = { readonly [field: string]: CursorValue };

export interface PageQuery {
  readonly limit: number;
  readonly cursor?: string;
}

export interface Page<T> {
  readonly data: T[];
  readonly pagination: { readonly nextCursor: string | null; readonly hasMore: boolean; readonly limit: number };
}

/**
 * Reads `limit` and `cursor` from a query object (Express's `req.query`). `limit`: a base-10
 * integer string, 1 to 200, default 50; anything else (0, 201, negative, decimal, empty,
 * non-numeric, repeated) is a ValidationError on `limit`. `cursor`: an optional string of at most
 * 1 024 characters; an empty one counts as absent.
 */
export function parsePageQuery(query: Readonly<Record<string, unknown>>): PageQuery {
  const details: Record<string, string[]> = {};

  let limit = DEFAULT_LIMIT;
  const rawLimit = query.limit;
  if (rawLimit !== undefined) {
    if (typeof rawLimit === "string" && /^[0-9]+$/.test(rawLimit) && Number(rawLimit) >= 1 && Number(rawLimit) <= MAX_LIMIT) {
      limit = Number(rawLimit);
    } else {
      details.limit = [LIMIT_MESSAGE];
    }
  }

  let cursor: string | undefined;
  const rawCursor = query.cursor;
  if (rawCursor !== undefined) {
    if (typeof rawCursor === "string" && rawCursor.length <= MAX_CURSOR_LENGTH) {
      if (rawCursor !== "") cursor = rawCursor;
    } else {
      details.cursor = [CURSOR_MESSAGE];
    }
  }

  if (Object.keys(details).length > 0) throw new ValidationError(undefined, details);
  return cursor === undefined ? { limit } : { limit, cursor };
}

function isCursorValue(value: unknown): value is CursorValue {
  return value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

/**
 * The base64url encoding (no padding) of the key's JSON. A key that breaks the shape is a programming
 * error, and so is one whose cursor would be over 1 024 characters, which decodeCursor refuses: sort
 * keys must be short (an id or a timestamp, not free text).
 */
export function encodeCursor(key: CursorKey): string {
  const entries = Object.entries(key);
  if (entries.length > MAX_KEY_FIELDS) throw new Error("A cursor key has at most 8 fields");
  for (const [name, value] of entries) {
    if (FORBIDDEN_KEYS.has(name) || !isCursorValue(value)) throw new Error("A cursor key is a flat object of strings, numbers, booleans and nulls");
  }
  const cursor = Buffer.from(JSON.stringify(key), "utf8").toString("base64url");
  if (cursor.length > MAX_CURSOR_LENGTH) throw new Error("A cursor is at most 1 024 characters: use a shorter sort key");
  return cursor;
}

const invalidCursor = () => new ValidationError(undefined, { cursor: [CURSOR_MESSAGE] });

/**
 * Decodes a cursor (base64url or standard base64, padded or not), refuses anything that is not a flat
 * object of at most eight scalar values (nesting, arrays, __proto__, constructor and prototype keys),
 * then applies the calling endpoint's strict Zod schema. Any failure is a ValidationError on
 * `cursor` that does not echo the cursor; it never throws anything else.
 */
export function decodeCursor<T>(cursor: string, schema: ZodType<T, ZodTypeDef, unknown>): T {
  try {
    if (typeof cursor !== "string" || cursor === "" || cursor.length > MAX_CURSOR_LENGTH) throw invalidCursor();
    if (!/^[A-Za-z0-9_+/-]+={0,2}$/.test(cursor)) throw invalidCursor();
    const unpadded = cursor.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
    if (unpadded.length % 4 === 1) throw invalidCursor();
    const bytes = Buffer.from(unpadded, "base64");
    // Canonical form only: re-encoding must give the same text (no stray trailing bits or garbage).
    if (bytes.toString("base64").replace(/=+$/, "") !== unpadded) throw invalidCursor();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw invalidCursor();
    const keys = Object.keys(parsed);
    if (keys.length > MAX_KEY_FIELDS) throw invalidCursor();
    for (const name of keys) {
      if (FORBIDDEN_KEYS.has(name) || !isCursorValue((parsed as Record<string, unknown>)[name])) throw invalidCursor();
    }
    const result = schema.safeParse(parsed);
    if (!result.success) throw invalidCursor();
    return result.data;
  } catch {
    throw invalidCursor();
  }
}

/**
 * The caller queries `limit + 1` rows in a total order. Returns the first `limit` rows and the
 * pagination block; `nextCursor` is the encoded key of the last returned row, or null when there is
 * no further page.
 */
export function buildPage<T>(rows: readonly T[], limit: number, keyOf: (row: T) => CursorKey): Page<T> {
  const hasMore = rows.length > limit;
  const data = rows.slice(0, limit);
  const last = data[data.length - 1];
  return {
    data,
    pagination: { nextCursor: hasMore && last !== undefined ? encodeCursor(keyOf(last)) : null, hasMore, limit },
  };
}
