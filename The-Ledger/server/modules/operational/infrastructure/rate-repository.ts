import { asc, desc, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UserId } from "../domain/ids";
import { Rate, RATE_CURRENCY, type BaseRate } from "../domain/rate";
import { BASE_RATE_WORKERS_MAX, type RateRepository } from "../domain/rate-repository";
import { workerRates } from "./schema";
import { onlyRow } from "./scoped";

// The pay rates (§4.4): only `dependencies.ts` may import this file.

const columns = {
  rateId: workerRates.rateId,
  workerId: workerRates.workerId,
  rate: workerRates.rate,
  currency: workerRates.rateCurrency,
  setBy: workerRates.setBy,
  // Whole microseconds, worked out as numeric (exact): a Date would drop the last three digits.
  setAtMicros: sql<string>`(extract(epoch FROM ${workerRates.setAt}) * 1000000)::bigint::text`,
  seq: workerRates.seq,
};

type Selected = Pick<BaseRate, "rateId" | "currency" | "seq"> & {
  readonly workerId: string;
  readonly setBy: string;
  readonly rate: string;
  readonly setAtMicros: string;
};

const toBaseRate = (row: Selected): BaseRate => ({
  ...row,
  workerId: row.workerId as UserId,
  setBy: row.setBy as UserId,
  rate: new Rate(row.rate),
  setAtMicros: BigInt(row.setAtMicros),
});

/** False for none: there is then nothing to read. */
function anyWorkers(workerIds: readonly UserId[]): boolean {
  if (workerIds.length > BASE_RATE_WORKERS_MAX) {
    throw new Error(`A rate read takes at most ${BASE_RATE_WORKERS_MAX} workers`);
  }
  return workerIds.length > 0;
}

// One array parameter, whatever the number of ids.
const ofWorkers = (uow: UnitOfWork, workerIds: readonly UserId[]) =>
  tenantWhere(workerRates, uow.context, sql`${workerRates.workerId} = ANY(${sql.param([...workerIds])}::uuid[])`);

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
    if (!anyWorkers(workerIds)) return [];
    const rows = await uow.tx
      .select(columns)
      .from(workerRates)
      .where(ofWorkers(uow, workerIds))
      .orderBy(asc(workerRates.workerId), asc(workerRates.setAt), asc(workerRates.seq));
    return rows.map(toBaseRate);
  },

  async listCurrentBaseRates(uow, workerIds) {
    if (!anyWorkers(workerIds)) return [];
    const rows = await uow.tx
      .selectDistinctOn([workerRates.workerId], columns)
      .from(workerRates)
      .where(ofWorkers(uow, workerIds))
      .orderBy(asc(workerRates.workerId), desc(workerRates.setAt), desc(workerRates.seq));
    return rows.map(toBaseRate);
  },
};
