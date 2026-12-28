import { sql, type SQL } from "drizzle-orm";

// Times of a raw statement. A time is read as milliseconds since 1970, since the driver's own timestamp
// text is not relied on; a sort position is kept as text, to the microsecond.

export const epoch = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
export const date = (value: unknown) => new Date(Number(value));
export const optionalDate = (value: unknown) => (value === null ? null : date(value));
export const micros = (column: SQL) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
