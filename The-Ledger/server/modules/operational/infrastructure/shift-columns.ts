import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

// Times as the shift repositories read them: a `Date` drops the last three digits.

/** As text to the microsecond, in UTC: a cursor's form (§6.5), which a `Date` also parses. */
export const asText = (column: AnyPgColumn | SQL): SQL<string> =>
  sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Microseconds since 1970, as text for a `bigint`; null for a null column. */
export const asMicros = (column: AnyPgColumn): SQL<string | null> =>
  sql<string | null>`(extract(epoch FROM ${column}) * 1000000)::bigint::text`;
