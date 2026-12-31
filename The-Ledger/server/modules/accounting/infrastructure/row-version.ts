import { sql, type SQL } from "drizzle-orm";
import { syncRecords } from "./schema";

// A row's version (§6) is its `updated_at` in microseconds: every writer of a row sets it with `TOUCHED`.

export const micros = <Text extends string | null = string | null>(time: SQL) =>
  sql<Text>`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Later than the version the row had, whatever the clock says: writers queue on the row's lock. */
export const TOUCHED = sql`greatest(clock_timestamp(), ${syncRecords.updatedAt} + interval '1 microsecond')`;

export const VERSION = micros(sql`${syncRecords.updatedAt}`);
