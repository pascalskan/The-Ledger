import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { RowLock } from "../domain/repositories";

export const LOCK_STRENGTH = { share: "share", no_key_update: "no key update" } as const satisfies Record<
  RowLock,
  string
>;

/** Ids as one array parameter, whatever their number. */
export const anyOf = (column: AnyPgColumn, ids: readonly string[]): SQL =>
  sql`${column} = ANY(${sql.param([...ids])}::uuid[])`;

/** A timestamp as text to the microsecond, for a cursor. */
export const positionOf = (column: SQLWrapper) =>
  sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** An update that changes anything but one row is a fault, never a quiet success. */
export function onlyRow(rows: readonly unknown[]): void {
  if (rows.length !== 1) throw new Error(`Expected to write one inventory row, wrote ${rows.length}`);
}
