import { sql, type SQL } from "drizzle-orm";

export const at = (time: Date): SQL => sql`${time.toISOString()}::timestamptz`;
export const atOrNull = (time: Date | null): SQL => (time === null ? sql`NULL` : at(time));
export const milliseconds = (ms: number): SQL => sql`${ms}::bigint * interval '1 millisecond'`;
