import { asc, desc, eq, gte, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import type { CancellationRequestRepository } from "../domain/request-repositories";
import type { CancellationRequestRecord, RequestId, RequestStatus } from "../domain/requests";
import { afterLatestLift } from "./lift-repository";
import { requestsIn } from "./job-scoped";
import { cancellationRequests } from "./schema";
import { onlyRow } from "./scoped";

// T3-15. The insert is a SQL template because the grants are column by column.

const columns = {
  requestId: cancellationRequests.requestId,
  jobId: cancellationRequests.jobId,
  reason: cancellationRequests.reason,
  requestedBy: cancellationRequests.requestedBy,
  requestedAt: cancellationRequests.requestedAt,
  position: sql<string>`to_char(${cancellationRequests.requestedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  status: cancellationRequests.status,
  decidedBy: cancellationRequests.decidedBy,
  decidedAt: cancellationRequests.decidedAt,
  decisionNote: cancellationRequests.decisionNote,
};

const requests = (uow: UnitOfWork) => uow.tx.select(columns).from(cancellationRequests);

function toRequest(row: Awaited<ReturnType<typeof requests>>[number]): CancellationRequestRecord {
  return {
    ...row,
    requestId: row.requestId as RequestId,
    jobId: row.jobId as JobId,
    requestedBy: row.requestedBy as UserId,
    status: row.status as RequestStatus,
    decidedBy: row.decidedBy as UserId | null,
  };
}

export const cancellationRequestRepository: CancellationRequestRepository<UnitOfWork> = {
  async insertRequest(uow, request) {
    const row = tenantValues(cancellationRequests, uow.context, {
      requestId: request.requestId,
      jobId: request.jobId,
      reason: request.reason.value,
      requestedBy: request.requestedBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${cancellationRequests} (company_id, request_id, job_id, reason, requested_by)
          VALUES (${row.companyId}, ${row.requestId}, ${row.jobId}, ${row.reason}, ${row.requestedBy})
          ON CONFLICT DO NOTHING RETURNING request_id`,
    );
    return result.rows.length === 1;
  },

  async lockRequest(uow, requestId) {
    const rows = await uow.tx
      .select({ requestId: cancellationRequests.requestId })
      .from(cancellationRequests)
      .where(tenantWhere(cancellationRequests, uow.context, eq(cancellationRequests.requestId, requestId)))
      .for("no key update");
    return rows.length === 1;
  },

  async hasRequestId(uow, requestId) {
    const rows = await uow.tx
      .select({ requestId: cancellationRequests.requestId })
      .from(cancellationRequests)
      .where(tenantWhere(cancellationRequests, uow.context, eq(cancellationRequests.requestId, requestId)));
    return rows.length === 1;
  },

  async findRequest(uow, scope, requestId) {
    const [row] = await requests(uow).where(
      tenantWhere(
        cancellationRequests,
        uow.context,
        requestsIn(uow, scope, cancellationRequests.requestedBy),
        eq(cancellationRequests.requestId, requestId),
      ),
    );
    return row === undefined ? null : toRequest(row);
  },

  async listRequests(uow, scope, { status }, after, limit) {
    const rows = await requests(uow)
      .where(
        tenantWhere(
          cancellationRequests,
          uow.context,
          requestsIn(uow, scope, cancellationRequests.requestedBy),
          status === undefined ? undefined : eq(cancellationRequests.status, status),
          after === null
            ? undefined
            : sql`(${cancellationRequests.requestedAt}, ${cancellationRequests.requestId}) < (${after.requestedAt}::timestamptz, ${after.requestId}::uuid)`,
        ),
      )
      .orderBy(desc(cancellationRequests.requestedAt), desc(cancellationRequests.requestId))
      .limit(limit);
    return rows.map(toRequest);
  },

  async hasPendingRequest(uow, scope, requestedBy, jobId) {
    const rows = await uow.tx
      .select({ requestId: cancellationRequests.requestId })
      .from(cancellationRequests)
      .where(
        tenantWhere(
          cancellationRequests,
          uow.context,
          requestsIn(uow, scope, cancellationRequests.requestedBy),
          eq(cancellationRequests.requestedBy, requestedBy),
          eq(cancellationRequests.jobId, jobId),
          eq(cancellationRequests.status, "pending"),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async listPendingIds(uow, scope, jobId) {
    const rows = await uow.tx
      .select({ requestId: cancellationRequests.requestId })
      .from(cancellationRequests)
      .where(
        tenantWhere(
          cancellationRequests,
          uow.context,
          requestsIn(uow, scope, cancellationRequests.requestedBy),
          eq(cancellationRequests.jobId, jobId),
          eq(cancellationRequests.status, "pending"),
        ),
      )
      .orderBy(asc(cancellationRequests.requestId));
    return rows.map((row) => row.requestId as RequestId);
  },

  async readClock(uow) {
    // Milliseconds, so that no driver setting decides how a timestamp is read.
    const result = await uow.tx.execute(sql`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms`);
    return new Date(Number((result.rows[0] as { ms: number }).ms));
  },

  async listRequestTimes(uow, scope, requestedBy, since) {
    const rows = await uow.tx
      .select({ requestedAt: cancellationRequests.requestedAt })
      .from(cancellationRequests)
      .where(
        tenantWhere(
          cancellationRequests,
          uow.context,
          requestsIn(uow, scope, cancellationRequests.requestedBy),
          eq(cancellationRequests.requestedBy, requestedBy),
          gte(cancellationRequests.requestedAt, since),
          afterLatestLift(uow, cancellationRequests.requestedAt, requestedBy),
        ),
      );
    return rows.map((row) => row.requestedAt);
  },

  async decideRequest(uow, scope, requestId, { status, decidedBy, note }) {
    onlyRow(
      await uow.tx
        .update(cancellationRequests)
        .set({
          status,
          decidedBy,
          decidedAt: sql`clock_timestamp()`,
          decisionNote: note?.value ?? null,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(
          tenantWhere(
            cancellationRequests,
            uow.context,
            requestsIn(uow, scope, cancellationRequests.requestedBy),
            eq(cancellationRequests.requestId, requestId),
          ),
        )
        .returning({ requestId: cancellationRequests.requestId }),
    );
  },
};
