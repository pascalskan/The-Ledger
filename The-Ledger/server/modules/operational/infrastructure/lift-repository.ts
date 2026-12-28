import { desc, eq, sql, type SQLWrapper } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { LiftId, UserId } from "../domain/ids";
import type { LimitLiftRecord, LimitLiftRepository } from "../domain/lift-repository";
import { limitLifts } from "./schema";
import { accountsIn } from "./scoped";

// T3-18. The insert is a SQL template because the grants are column by column.

/**
 * What a count of one account's records adds (§4.15): only those stored after its latest lift. In
 * the count's own statement, as a `Date` holds milliseconds and the columns microseconds.
 */
export const afterLatestLift = (uow: UnitOfWork, storedAt: SQLWrapper, userId: UserId) =>
  sql`${storedAt} > coalesce((SELECT max(${limitLifts.liftedAt}) FROM ${limitLifts}
        WHERE ${tenantWhere(limitLifts, uow.context, eq(limitLifts.userId, userId))}), '-infinity')`;

export const limitLiftRepository: LimitLiftRepository<UnitOfWork> = {
  async insertLift(uow, lift) {
    const row = tenantValues(limitLifts, uow.context, lift);
    const result = await uow.tx.execute(
      sql`INSERT INTO ${limitLifts} (company_id, lift_id, user_id, lifted_by)
          VALUES (${row.companyId}, ${row.liftId}, ${row.userId}, ${row.liftedBy})
          ON CONFLICT DO NOTHING RETURNING lift_id`,
    );
    return result.rows.length === 1;
  },

  async findLift(uow, scope, liftId) {
    const [row] = await uow.tx
      .select({
        liftId: limitLifts.liftId,
        userId: limitLifts.userId,
        liftedBy: limitLifts.liftedBy,
        liftedAt: limitLifts.liftedAt,
      })
      .from(limitLifts)
      .where(tenantWhere(limitLifts, uow.context, accountsIn(uow, scope), eq(limitLifts.liftId, liftId)));
    return row === undefined
      ? null
      : ({ ...row, liftId: row.liftId as LiftId, userId: row.userId as UserId, liftedBy: row.liftedBy as UserId } satisfies LimitLiftRecord);
  },

  async readLiftedAt(uow, scope, userId) {
    const [row] = await uow.tx
      .select({ liftedAt: limitLifts.liftedAt })
      .from(limitLifts)
      .where(tenantWhere(limitLifts, uow.context, accountsIn(uow, scope), eq(limitLifts.userId, userId)))
      .orderBy(desc(limitLifts.liftedAt))
      .limit(1);
    return row?.liftedAt ?? null;
  },
};
