import { asc, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UserId } from "../domain/ids";
import { Rate, RATE_CURRENCY } from "../domain/rate";
import { BASE_RATE_WORKERS_MAX, type RateRepository } from "../domain/rate-repository";
import { workerRates } from "./schema";
import { onlyRow } from "./scoped";

// The pay rates (§4.4): only `dependencies.ts` may import this file.

export const rateRepository: RateRepository<UnitOfWork> = {
  async insertBaseRate(uow, { workerId, rate, setBy }) {
    const row = tenantValues(workerRates, uow.context, {
      workerId,
      rate: rate.value,
      rateCurrency: RATE_CURRENCY,
      setBy,
    });
    const inserted = await uow.tx.execute<{ rate_id: string }>(
      sql`INSERT INTO ${workerRates} (company_id, rate_id, worker_id, rate, rate_currency, set_by)
          VALUES (${row.companyId}, gen_random_uuid(), ${row.workerId}, ${row.rate}, ${row.rateCurrency},
                  ${row.setBy})
          RETURNING rate_id`,
    );
    onlyRow(inserted.rows);
    return inserted.rows[0]!.rate_id;
  },

  async listBaseRates(uow, workerIds) {
    if (workerIds.length > BASE_RATE_WORKERS_MAX) {
      throw new Error(`listBaseRates takes at most ${BASE_RATE_WORKERS_MAX} workers`);
    }
    if (workerIds.length === 0) return [];
    const rows = await uow.tx
      .select({
        rateId: workerRates.rateId,
        workerId: workerRates.workerId,
        rate: workerRates.rate,
        currency: workerRates.rateCurrency,
        setBy: workerRates.setBy,
        // Whole microseconds, worked out as numeric (exact): a Date would drop the last three digits.
        setAtMicros: sql<string>`(extract(epoch FROM ${workerRates.setAt}) * 1000000)::bigint::text`,
        seq: workerRates.seq,
      })
      .from(workerRates)
      .where(
        tenantWhere(
          workerRates,
          uow.context,
          // One array parameter, whatever the number of ids.
          sql`${workerRates.workerId} = ANY(${sql.param([...workerIds])}::uuid[])`,
        ),
      )
      .orderBy(asc(workerRates.workerId), asc(workerRates.setAt), asc(workerRates.seq));
    return rows.map((row) => ({
      ...row,
      workerId: row.workerId as UserId,
      setBy: row.setBy as UserId,
      rate: new Rate(row.rate),
      setAtMicros: BigInt(row.setAtMicros),
    }));
  },
};
