import { asc, desc, eq, gte, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import { Rate, RATE_CURRENCY, type BaseRate } from "../domain/rate";
import { BASE_RATE_WORKERS_MAX, type RateRepository } from "../domain/rate-repository";
import type { RateRequestKind, RateRequestRecord, RequestId, RequestStatus } from "../domain/requests";
import { afterLatestLift } from "./lift-repository";
import { requestsIn } from "./job-scoped";
import { jobWorkerRates, rateRequests, workerRates } from "./schema";
import { anyOf, onlyRow } from "./scoped";

// The pay rates and rate requests (§4.4): only `dependencies.ts` may import this file.

const requestColumns = {
  requestId: rateRequests.requestId,
  kind: rateRequests.kind,
  jobId: rateRequests.jobId,
  workerId: rateRequests.workerId,
  amount: rateRequests.amount,
  currency: rateRequests.currency,
  note: rateRequests.note,
  requestedBy: rateRequests.requestedBy,
  requestedAt: rateRequests.requestedAt,
  position: sql<string>`to_char(${rateRequests.requestedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  status: rateRequests.status,
  decidedBy: rateRequests.decidedBy,
  decidedAt: rateRequests.decidedAt,
  decisionNote: rateRequests.decisionNote,
  rateId: rateRequests.rateId,
  jobRateId: rateRequests.jobRateId,
};

const requests = (uow: UnitOfWork) => uow.tx.select(requestColumns).from(rateRequests);

function toRequest(row: Awaited<ReturnType<typeof requests>>[number]): RateRequestRecord {
  return {
    ...row,
    requestId: row.requestId as RequestId,
    kind: row.kind as RateRequestKind,
    jobId: row.jobId as JobId,
    workerId: row.workerId as UserId,
    amount: new Rate(row.amount),
    requestedBy: row.requestedBy as UserId,
    status: row.status as RequestStatus,
    decidedBy: row.decidedBy as UserId | null,
  };
}

/** Rows of special rates, one pair's together and oldest first. */
async function specialRatesWhere(uow: UnitOfWork, ...conditions: SQL[]) {
  const rows = await uow.tx
    .select({
      jobRateId: jobWorkerRates.jobRateId,
      jobId: jobWorkerRates.jobId,
      workerId: jobWorkerRates.workerId,
      rate: jobWorkerRates.rate,
      currency: jobWorkerRates.rateCurrency,
      setBy: jobWorkerRates.setBy,
      // Whole microseconds, worked out as numeric (exact): a Date would drop the last three digits.
      setAtMicros: sql<string>`(extract(epoch FROM ${jobWorkerRates.setAt}) * 1000000)::bigint::text`,
      seq: jobWorkerRates.seq,
    })
    .from(jobWorkerRates)
    .where(
      tenantWhere(
        jobWorkerRates,
        uow.context,
        ...conditions,
      ),
    )
    .orderBy(asc(jobWorkerRates.jobId), asc(jobWorkerRates.workerId), asc(jobWorkerRates.setAt), asc(jobWorkerRates.seq));
  return rows.map((row) => ({
    ...row,
    jobId: row.jobId as JobId,
    workerId: row.workerId as UserId,
    setBy: row.setBy as UserId,
    rate: row.rate === null ? null : new Rate(row.rate),
    setAtMicros: BigInt(row.setAtMicros),
  }));
}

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

  async insertSpecialRate(uow, { jobId, workerId, rate, setBy }) {
    const row = tenantValues(jobWorkerRates, uow.context, {
      jobId,
      workerId,
      rate: rate?.value ?? null,
      rateCurrency: RATE_CURRENCY,
      setBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${jobWorkerRates} (company_id, job_rate_id, job_id, worker_id, rate, rate_currency, set_by)
          VALUES (${row.companyId}, gen_random_uuid(), ${row.jobId}, ${row.workerId}, ${row.rate},
                  ${row.rateCurrency}, ${row.setBy})
          RETURNING job_rate_id`,
    );
    return result.rows[0]!.job_rate_id as string;
  },

  async listSpecialRates(uow, jobId, workerIds) {
    if (workerIds.length > BASE_RATE_WORKERS_MAX) {
      throw new Error(`listSpecialRates takes at most ${BASE_RATE_WORKERS_MAX} workers`);
    }
    if (workerIds.length === 0) return [];
    return specialRatesWhere(uow, eq(jobWorkerRates.jobId, jobId), anyOf(jobWorkerRates.workerId, workerIds));
  },

  async listWorkerSpecialRates(uow, workerId, jobIds) {
    if (jobIds.length === 0) return [];
    return specialRatesWhere(uow, eq(jobWorkerRates.workerId, workerId), anyOf(jobWorkerRates.jobId, jobIds));
  },

  async insertRateRequest(uow, request) {
    const row = tenantValues(rateRequests, uow.context, {
      requestId: request.requestId,
      kind: request.kind,
      jobId: request.jobId,
      workerId: request.workerId,
      amount: request.amount.value,
      currency: RATE_CURRENCY,
      note: request.note?.value ?? null,
      requestedBy: request.requestedBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${rateRequests}
            (company_id, request_id, kind, job_id, worker_id, amount, currency, note, requested_by)
          VALUES (${row.companyId}, ${row.requestId}, ${row.kind}, ${row.jobId}, ${row.workerId},
                  ${row.amount}, ${row.currency}, ${row.note}, ${row.requestedBy})
          ON CONFLICT DO NOTHING RETURNING request_id`,
    );
    return result.rows.length === 1;
  },

  async lockRateRequest(uow, requestId) {
    const rows = await uow.tx
      .select({ requestId: rateRequests.requestId })
      .from(rateRequests)
      .where(tenantWhere(rateRequests, uow.context, eq(rateRequests.requestId, requestId)))
      .for("no key update");
    return rows.length === 1;
  },

  async hasRateRequestId(uow, requestId) {
    const rows = await uow.tx
      .select({ requestId: rateRequests.requestId })
      .from(rateRequests)
      .where(tenantWhere(rateRequests, uow.context, eq(rateRequests.requestId, requestId)));
    return rows.length === 1;
  },

  async findRateRequest(uow, scope, requestId) {
    const [row] = await requests(uow).where(
      tenantWhere(
        rateRequests,
        uow.context,
        requestsIn(uow, scope, rateRequests.requestedBy),
        eq(rateRequests.requestId, requestId),
      ),
    );
    return row === undefined ? null : toRequest(row);
  },

  async listRateRequests(uow, scope, { status }, after, limit) {
    const rows = await requests(uow)
      .where(
        tenantWhere(
          rateRequests,
          uow.context,
          requestsIn(uow, scope, rateRequests.requestedBy),
          status === undefined ? undefined : eq(rateRequests.status, status),
          after === null
            ? undefined
            : sql`(${rateRequests.requestedAt}, ${rateRequests.requestId}) < (${after.requestedAt}::timestamptz, ${after.requestId}::uuid)`,
        ),
      )
      .orderBy(desc(rateRequests.requestedAt), desc(rateRequests.requestId))
      .limit(limit);
    return rows.map(toRequest);
  },

  async hasPendingRateRequest(uow, scope, requestedBy, { kind, jobId, workerId }) {
    const rows = await uow.tx
      .select({ requestId: rateRequests.requestId })
      .from(rateRequests)
      .where(
        tenantWhere(
          rateRequests,
          uow.context,
          requestsIn(uow, scope, rateRequests.requestedBy),
          eq(rateRequests.requestedBy, requestedBy),
          eq(rateRequests.kind, kind),
          eq(rateRequests.workerId, workerId),
          kind === "special" ? eq(rateRequests.jobId, jobId) : undefined,
          eq(rateRequests.status, "pending"),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async listPendingRateRequestIds(uow, scope, jobId) {
    const rows = await uow.tx
      .select({ requestId: rateRequests.requestId })
      .from(rateRequests)
      .where(
        tenantWhere(
          rateRequests,
          uow.context,
          requestsIn(uow, scope, rateRequests.requestedBy),
          eq(rateRequests.jobId, jobId),
          eq(rateRequests.status, "pending"),
        ),
      )
      .orderBy(asc(rateRequests.requestId));
    return rows.map((row) => row.requestId as RequestId);
  },

  async listRateRequestTimes(uow, scope, requestedBy, since) {
    const rows = await uow.tx
      .select({ requestedAt: rateRequests.requestedAt })
      .from(rateRequests)
      .where(
        tenantWhere(
          rateRequests,
          uow.context,
          requestsIn(uow, scope, rateRequests.requestedBy),
          eq(rateRequests.requestedBy, requestedBy),
          gte(rateRequests.requestedAt, since),
          afterLatestLift(uow, rateRequests.requestedAt, requestedBy),
        ),
      );
    return rows.map((row) => row.requestedAt);
  },

  async decideRateRequest(uow, scope, requestId, { status, decidedBy, note, rateId, jobRateId }) {
    onlyRow(
      await uow.tx
        .update(rateRequests)
        .set({
          status,
          decidedBy,
          decidedAt: sql`clock_timestamp()`,
          decisionNote: note?.value ?? null,
          rateId,
          jobRateId,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(
          tenantWhere(
            rateRequests,
            uow.context,
            requestsIn(uow, scope, rateRequests.requestedBy),
            eq(rateRequests.requestId, requestId),
          ),
        )
        .returning({ requestId: rateRequests.requestId }),
    );
  },
};
