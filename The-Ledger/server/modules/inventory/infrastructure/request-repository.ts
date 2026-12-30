import { asc, desc, eq, gte, ne, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { RequestStatus } from "../domain/request";
import type { TimePosition, WriteOffRequestRecord, WriteOffRequestRepository } from "../domain/repositories";
import { onlyRow, positionOf } from "./common";
import { writeOffRequests as requests } from "./schema";

// T4a-14.

const columns = {
  requestId: requests.requestId,
  itemId: requests.stockItemId,
  locationId: requests.locationId,
  quantity: requests.quantity,
  reason: requests.reason,
  requestedBy: requests.requestedBy,
  requestedAt: requests.requestedAt,
  position: positionOf(requests.requestedAt),
  status: requests.status,
  decidedBy: requests.decidedBy,
  decidedAt: requests.decidedAt,
  decisionNote: requests.decisionNote,
};

const select = (uow: UnitOfWork) => uow.tx.select(columns).from(requests);

const toRequest = (row: Awaited<ReturnType<typeof select>>[number]): WriteOffRequestRecord => ({
  ...row,
  status: row.status as RequestStatus,
});

const byId = (uow: UnitOfWork, requestId: string) =>
  tenantWhere(requests, uow.context, eq(requests.requestId, requestId));

export const writeOffRequestRepository: WriteOffRequestRepository<UnitOfWork> = {
  async insert(uow, request) {
    const row = tenantValues(requests, uow.context, {
      requestId: request.requestId,
      stockItemId: request.itemId,
      locationId: request.locationId,
      quantity: request.quantity,
      reason: request.reason,
      requestedBy: request.requestedBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${requests} (company_id, request_id, stock_item_id, location_id, quantity, reason, requested_by)
          VALUES (${row.companyId}, ${row.requestId}, ${row.stockItemId}, ${row.locationId}, ${row.quantity},
            ${row.reason}, ${row.requestedBy})
          ON CONFLICT DO NOTHING RETURNING request_id`,
    );
    return result.rows.length === 1;
  },

  async lock(uow, requestId) {
    const rows = await uow.tx
      .select({ requestId: requests.requestId })
      .from(requests)
      .where(byId(uow, requestId))
      .for("no key update");
    return rows.length === 1;
  },

  async find(uow, requestId, requestedBy) {
    const [row] = await select(uow).where(
      tenantWhere(
        requests,
        uow.context,
        eq(requests.requestId, requestId),
        requestedBy === null ? undefined : eq(requests.requestedBy, requestedBy),
      ),
    );
    return row === undefined ? null : toRequest(row);
  },

  async list(uow, { status, requestedBy }, after: TimePosition | null, limit) {
    // Those waiting are a queue, the oldest first; every other list is newest first (§3.12).
    const queue = status === "pending";
    const rows = await select(uow)
      .where(
        tenantWhere(
          requests,
          uow.context,
          requestedBy === null ? undefined : eq(requests.requestedBy, requestedBy),
          status === undefined ? undefined : eq(requests.status, status),
          after === null
            ? undefined
            : sql`(${requests.requestedAt}, ${requests.requestId}) ${queue ? sql`>` : sql`<`} (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(...(queue ? [asc(requests.requestedAt), asc(requests.requestId)] : [desc(requests.requestedAt), desc(requests.requestId)]))
      .limit(limit);
    return rows.map(toRequest);
  },

  async decide(uow, requestId, { status, decidedBy, note }) {
    onlyRow(
      await uow.tx
        .update(requests)
        .set({ status, decidedBy, decidedAt: sql`clock_timestamp()`, decisionNote: note })
        .where(byId(uow, requestId))
        .returning({ requestId: requests.requestId }),
    );
  },

  async hasPending(uow, requestedBy, itemId, locationId) {
    const rows = await uow.tx
      .select({ requestId: requests.requestId })
      .from(requests)
      .where(
        tenantWhere(
          requests,
          uow.context,
          eq(requests.requestedBy, requestedBy),
          eq(requests.stockItemId, itemId),
          eq(requests.locationId, locationId),
          eq(requests.status, "pending"),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async otherPending(uow, itemId, locationId, exceptRequestId, limit) {
    const rows = await select(uow)
      .where(
        tenantWhere(
          requests,
          uow.context,
          eq(requests.stockItemId, itemId),
          eq(requests.locationId, locationId),
          eq(requests.status, "pending"),
          ne(requests.requestId, exceptRequestId),
        ),
      )
      .orderBy(desc(requests.requestedAt), desc(requests.requestId))
      .limit(limit);
    return rows.map(toRequest);
  },

  async readClock(uow) {
    // Milliseconds, so that no driver setting decides how a timestamp is read.
    const result = await uow.tx.execute(sql`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms`);
    return new Date(Number((result.rows[0] as { ms: number }).ms));
  },

  async requestTimes(uow, requestedBy, since, after) {
    const rows = await uow.tx
      .select({ requestedAt: requests.requestedAt })
      .from(requests)
      .where(
        tenantWhere(
          requests,
          uow.context,
          eq(requests.requestedBy, requestedBy),
          gte(requests.requestedAt, since),
          after === null ? undefined : sql`${requests.requestedAt} > ${after.toISOString()}::timestamptz`,
        ),
      );
    return rows.map((row) => row.requestedAt);
  },
};
