import { and, desc, eq, sql } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { CommandRepository } from "../domain/command-store";
import { sendRequests, syncAttempts, syncRecords } from "./schema";
import { requestColumns, requestOf, syncRowRepository } from "./sync-row-repository";

const NOW = sql`clock_timestamp()`;

export const commandRepository: CommandRepository<UnitOfWork> = {
  ...syncRowRepository,

  async settle(uow, attemptId, settledAs, settledBy) {
    await uow.tx
      .update(syncAttempts)
      .set({ settledAs, settledBy, settledAt: NOW })
      .where(tenantWhere(syncAttempts, uow.context, eq(syncAttempts.attemptId, attemptId)));
  },

  async request(uow, requestId) {
    const [row] = await uow.tx
      .select(requestColumns)
      .from(sendRequests)
      .where(tenantWhere(sendRequests, uow.context, eq(sendRequests.requestId, requestId)));
    return row === undefined ? null : requestOf(row);
  },

  async insertRequest(uow, request) {
    const [row] = await uow.tx
      .insert(sendRequests)
      .values(
        tenantValues(sendRequests, uow.context, {
          ...request,
          recordIds: request.recordIds === null ? null : [...request.recordIds],
        }),
      )
      .onConflictDoNothing({ target: [sendRequests.companyId, sendRequests.requestId] })
      .returning(requestColumns);
    return row === undefined ? null : requestOf(row);
  },

  async requests(uow, after, limit) {
    const found = await uow.tx
      .select(requestColumns)
      .from(sendRequests)
      .where(
        tenantWhere(
          sendRequests,
          uow.context,
          after === null
            ? undefined
            : sql`(${sendRequests.createdAt}, ${sendRequests.requestId}) < (${after.createdAt}::timestamptz, ${after.requestId}::uuid)`,
        ),
      )
      .orderBy(desc(sendRequests.createdAt), desc(sendRequests.requestId))
      .limit(limit);
    return found.map(requestOf);
  },

  async countWaiting(uow, provider) {
    const [row] = await uow.tx
      .select({ total: sql<number>`count(*)::int` })
      .from(syncRecords)
      .where(
        and(
          tenantScope(syncRecords, uow.context),
          eq(syncRecords.provider, provider),
          sql`${syncRecords.status} IN ('pending', 'failed') AND ${syncRecords.excludedAt} IS NULL AND NOT ${syncRecords.needsCheck}`,
        ),
      );
    return row!.total;
  },
};
