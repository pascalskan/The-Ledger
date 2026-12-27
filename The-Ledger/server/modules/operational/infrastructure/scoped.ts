import { eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";

// A scope as a condition of a WHERE, beside `tenantWhere` and never instead of it.

export function sameCompany(uow: UnitOfWork, scope: Scope): void {
  if (scope.companyId !== uow.context.companyId) {
    throw new Error("The scope is of another company than the unit of work");
  }
}

/** For clients, sites, contacts and previous addresses. */
export function accountsIn(uow: UnitOfWork, scope: Scope): SQL | undefined {
  sameCompany(uow, scope);
  return scope.accounts === "all" ? undefined : sql`false`;
}

/** For worker and PM profiles, by their user column. */
export function profilesIn(uow: UnitOfWork, scope: Scope, userId: AnyPgColumn): SQL | undefined {
  sameCompany(uow, scope);
  if (scope.profiles === "all") return undefined;
  return scope.profiles === "own" && scope.userId !== null ? eq(userId, scope.userId) : sql`false`;
}

/** For shifts, held records and the assignments a record command reads, by their worker column. */
export function shiftsIn(uow: UnitOfWork, scope: Scope, workerId: AnyPgColumn): SQL | undefined {
  sameCompany(uow, scope);
  if (scope.shifts === "all") return undefined;
  return scope.shifts === "own" && scope.userId !== null ? eq(workerId, scope.userId) : sql`false`;
}

/** Ids as one array parameter, whatever their number. */
export const anyOf = (column: AnyPgColumn, ids: readonly string[]): SQL =>
  sql`${column} = ANY(${sql.param([...ids])}::uuid[])`;

/** An update that changes anything but one row is a fault, never a quiet success. */
export function onlyRow(rows: readonly unknown[]): void {
  if (rows.length !== 1) throw new Error(`Expected to write one operational row, wrote ${rows.length}`);
}
