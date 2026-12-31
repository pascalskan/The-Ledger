import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { CLOSED_AFTER_MS, ESCALATE_AFTER_MS, type RequestStatus, type RequestType } from "../domain/request";
import type { RequestRecord, RequestRepository, StaffRequestFilter } from "../domain/request-repository";
import { at, milliseconds } from "./expressions";
import { clientRequests, sessions } from "./schema";

// portal.client_requests, and the one read of a session a command needs.

const table = clientRequests;

const columns = {
  requestId: table.requestId,
  requestKey: table.requestKey,
  clientId: table.clientId,
  accountId: table.accountId,
  type: table.type,
  subject: table.subject,
  details: table.details,
  siteId: table.siteId,
  jobId: table.jobId,
  status: table.status,
  submittedAt: table.submittedAt,
  position: sql<string>`to_char(${table.submittedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  acknowledgedBy: table.acknowledgedBy,
  acknowledgedAt: table.acknowledgedAt,
  startedBy: table.startedBy,
  startedAt: table.startedAt,
  resolvedBy: table.resolvedBy,
  resolvedAt: table.resolvedAt,
  resolutionNote: table.resolutionNote,
  declinedBy: table.declinedBy,
  declinedAt: table.declinedAt,
  declineReason: table.declineReason,
  closedBy: table.closedBy,
  closedAt: table.closedAt,
  resultingJobId: table.resultingJobId,
  linkedBy: table.linkedBy,
  linkedAt: table.linkedAt,
};

const record = <Row extends { type: string; status: string }>(row: Row) => ({
  ...row,
  type: row.type as RequestType,
  status: row.status as RequestStatus,
});

const rows = (uow: UnitOfWork, ...matching: (SQL | undefined)[]) =>
  uow.tx
    .select(columns)
    .from(table)
    .where(
      matching.some((condition) => condition !== undefined)
        ? tenantWhere(table, uow.context, ...matching)
        : tenantScope(table, uow.context),
    );

async function one(
  found: Promise<(Omit<RequestRecord, "type" | "status"> & { type: string; status: string })[]>,
): Promise<RequestRecord | null> {
  const [row] = await found;
  return row === undefined ? null : record(row);
}

const anyOf = (column: typeof table.siteId | typeof table.jobId, ids: readonly string[]) =>
  sql`${column} = ANY(${sql.param([...ids])}::uuid[])`;

/** No site, or one the account reaches. An empty list leaves those with no site. */
const inScope = (siteIds: "all" | readonly string[]): SQL | undefined =>
  siteIds === "all" ? undefined : sql`(${table.siteId} IS NULL OR ${anyOf(table.siteId, siteIds)})`;

const before = (after: { position: string; requestId: string } | null): SQL | undefined =>
  after === null
    ? undefined
    : sql`(${table.submittedAt}, ${table.requestId}) < (${after.position}::timestamptz, ${after.requestId}::uuid)`;

const newestFirst = [desc(table.submittedAt), desc(table.requestId)];

/** The status as read at `now`: a request resolved seven days before is `closed`. */
function readStatus(status: RequestStatus, now: Date): SQL {
  const aged = sql`${table.resolvedAt} <= ${at(now)} - ${milliseconds(CLOSED_AFTER_MS)}`;
  if (status === "closed") return sql`(${table.status} = 'closed' OR (${table.status} = 'resolved' AND ${aged}))`;
  if (status === "resolved") return sql`(${table.status} = 'resolved' AND NOT ${aged})`;
  return sql`${table.status} = ${status}`;
}

/** As `escalatedAt`, from the same figures. */
function escalated(now: Date): SQL {
  const types = Object.entries(ESCALATE_AFTER_MS).map(
    ([type, after]) => sql`(${table.type} = ${type} AND ${table.submittedAt} <= ${at(now)} - ${milliseconds(after)})`,
  );
  return sql`(${table.status} = 'open' AND (${sql.join(types, sql` OR `)}))`;
}

function staffConditions({ managed, status, escalated: wanted, now }: StaffRequestFilter): (SQL | undefined)[] {
  return [
    managed === null
      ? undefined
      : sql`(${anyOf(table.jobId, managed.jobIds)} OR (${table.jobId} IS NULL AND ${anyOf(table.siteId, managed.siteIds)}))`,
    status === null ? undefined : readStatus(status, now),
    wanted === null ? undefined : wanted ? escalated(now) : sql`NOT ${escalated(now)}`,
  ];
}

export const requestRepository: RequestRepository<UnitOfWork> = {
  async insert(uow, request) {
    const row = tenantValues(table, uow.context, request);
    const result = await uow.tx.execute(
      sql`INSERT INTO ${table} (company_id, request_key, client_id, account_id, type, subject, details, site_id, job_id)
          VALUES (${row.companyId}, ${row.requestKey}, ${row.clientId}, ${row.accountId}, ${row.type},
                  ${row.subject}, ${row.details}, ${row.siteId}, ${row.jobId})
          RETURNING request_id`,
    );
    return (result.rows[0] as { request_id: string }).request_id;
  },

  find: (uow, requestId) => one(rows(uow, eq(table.requestId, requestId))),

  lock: (uow, requestId) => one(rows(uow, eq(table.requestId, requestId)).for("no key update")),

  findByKey: (uow, clientId, requestKey) =>
    one(rows(uow, and(eq(table.clientId, clientId), eq(table.requestKey, requestKey)))),

  async usage(uow, clientId) {
    const day = sql`${table.submittedAt} > clock_timestamp() - interval '24 hours'`;
    const [row] = await uow.tx
      .select({
        lastDay: sql<number>`count(*) FILTER (WHERE ${day})::int`,
        firstOfDay: sql<string | null>`min(${table.submittedAt}) FILTER (WHERE ${day})`,
        open: sql<number>`count(*) FILTER (WHERE ${table.status} = 'open')::int`,
      })
      .from(table)
      .where(tenantWhere(table, uow.context, eq(table.clientId, clientId)));
    const found = row ?? { lastDay: 0, firstOfDay: null, open: 0 };
    return { ...found, firstOfDay: found.firstOfDay === null ? null : new Date(found.firstOfDay) };
  },

  async update(uow, requestId, { status, acknowledged, started, resolved, declined, closed, linked }) {
    try {
      await uow.tx
        .update(table)
        .set({
          ...(status === undefined ? {} : { status }),
          ...(acknowledged && { acknowledgedBy: acknowledged.by, acknowledgedAt: at(acknowledged.at) }),
          ...(started && { startedBy: started.by, startedAt: at(started.at) }),
          ...(resolved && { resolvedBy: resolved.by, resolvedAt: at(resolved.at), resolutionNote: resolved.note }),
          ...(declined && { declinedBy: declined.by, declinedAt: at(declined.at), declineReason: declined.reason }),
          ...(closed && { closedBy: closed.by, closedAt: at(closed.at) }),
          ...(linked && { resultingJobId: linked.jobId, linkedBy: linked.by, linkedAt: at(linked.at) }),
        })
        .where(tenantWhere(table, uow.context, eq(table.requestId, requestId)));
    } catch (error) {
      // Another request took the job: the transaction is over.
      for (let current = error; typeof current === "object" && current !== null; current = (current as Error).cause) {
        const found = current as { code?: unknown; constraint?: unknown };
        if (found.code === "23505" && found.constraint === "client_requests_resulting_job_id_key") return false;
      }
      throw error;
    }
    return true;
  },

  async listForClient(uow, clientId, siteIds, jobId, after, limit) {
    const found = await rows(
      uow,
      eq(table.clientId, clientId),
      inScope(siteIds),
      jobId === null ? undefined : eq(table.jobId, jobId),
      before(after),
    )
      .orderBy(...newestFirst)
      .limit(limit);
    return found.map(record);
  },

  async countOpen(uow, clientId, siteIds) {
    const [row] = await uow.tx
      .select({ count: sql<number>`count(*)::int` })
      .from(table)
      .where(tenantWhere(table, uow.context, eq(table.clientId, clientId), eq(table.status, "open"), inScope(siteIds)));
    return row?.count ?? 0;
  },

  async listForStaff(uow, filter, after, limit) {
    const found = await rows(uow, ...staffConditions(filter), before(after))
      .orderBy(...newestFirst)
      .limit(limit);
    return found.map(record);
  },

  async liveSession(uow, accountId, sessionId) {
    const [row] = await uow.tx
      .select({ clientSwitchOffs: sessions.clientSwitchOffs })
      .from(sessions)
      .where(
        tenantWhere(
          sessions,
          uow.context,
          eq(sessions.sessionId, sessionId),
          eq(sessions.accountId, accountId),
          sql`${sessions.revokedAt} IS NULL AND ${sessions.absoluteExpiresAt} > clock_timestamp()`,
        ),
      );
    return row?.clientSwitchOffs ?? null;
  },

  async readNow(uow) {
    const result = await uow.tx.execute(sql`SELECT clock_timestamp()::text AS now`);
    return new Date((result.rows[0] as { now: string }).now);
  },
};
