import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { MovementKind } from "../domain/movement";
import type { MovementRecord, MovementRepository, TimePosition } from "../domain/repositories";
import { anyOf, positionOf } from "./common";
import { stockMovements } from "./schema";

// T4a-5, rows only added. The cost of a movement is the cost repository's.

const columns = {
  movementId: stockMovements.movementId,
  kind: stockMovements.kind,
  itemId: stockMovements.stockItemId,
  locationId: stockMovements.locationId,
  quantity: stockMovements.quantity,
  transferId: stockMovements.transferId,
  note: stockMovements.note,
  recordedBy: stockMovements.recordedBy,
  recordedAt: stockMovements.recordedAt,
  jobId: stockMovements.jobId,
  workerId: stockMovements.workerId,
  submissionId: stockMovements.submissionId,
  writeOffRequestId: stockMovements.writeOffRequestId,
  requestedBy: stockMovements.requestedBy,
  position: positionOf(stockMovements.recordedAt),
};

const movements = (uow: UnitOfWork) => uow.tx.select(columns).from(stockMovements);

const toMovement = (row: Awaited<ReturnType<typeof movements>>[number]): MovementRecord => ({
  ...row,
  kind: row.kind as MovementKind,
});

const newestFirst = [desc(stockMovements.recordedAt), desc(stockMovements.movementId)] as const;

const before = (position: TimePosition | null) =>
  position === null
    ? undefined
    : sql`(${stockMovements.recordedAt}, ${stockMovements.movementId}) < (${position.at}::timestamptz, ${position.id}::uuid)`;

export const movementRepository: MovementRepository<UnitOfWork> = {
  async insert(uow, list) {
    const values = list.map((movement) => {
      const row = tenantValues(stockMovements, uow.context, {
        movementId: movement.movementId,
        kind: movement.kind,
        stockItemId: movement.itemId,
        locationId: movement.locationId,
        quantity: movement.quantity,
        transferId: movement.transferId,
        note: movement.note,
        recordedBy: movement.recordedBy,
        writeOffRequestId: movement.writeOffRequestId,
        requestedBy: movement.requestedBy,
      });
      return sql`(${row.companyId}, ${row.movementId}, ${row.kind}, ${row.stockItemId}, ${row.locationId},
        ${row.quantity}, ${row.transferId}, ${row.note}, ${row.recordedBy}, ${row.writeOffRequestId},
        ${row.requestedBy})`;
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${stockMovements} (company_id, movement_id, kind, stock_item_id, location_id, quantity,
            transfer_id, note, recorded_by, write_off_request_id, requested_by)
          VALUES ${sql.join(values, sql`, `)}
          ON CONFLICT DO NOTHING RETURNING movement_id`,
    );
    return result.rows.length;
  },

  async find(uow, movementId) {
    const [row] = await movements(uow).where(
      tenantWhere(stockMovements, uow.context, eq(stockMovements.movementId, movementId)),
    );
    return row === undefined ? null : toMovement(row);
  },

  async findTransfer(uow, transferId) {
    const rows = await movements(uow).where(
      tenantWhere(stockMovements, uow.context, eq(stockMovements.transferId, transferId)),
    );
    return rows.map(toMovement);
  },

  async list(uow, { itemId, locationId, jobId, people }, position, limit) {
    const rows = await movements(uow)
      .where(
        tenantWhere(
          stockMovements,
          uow.context,
          itemId === undefined ? undefined : eq(stockMovements.stockItemId, itemId),
          locationId === undefined ? undefined : eq(stockMovements.locationId, locationId),
          jobId === undefined ? undefined : eq(stockMovements.jobId, jobId),
          people === true ? isNotNull(stockMovements.recordedBy) : undefined,
          before(position),
        ),
      )
      .orderBy(...newestFirst)
      .limit(limit);
    return rows.map(toMovement);
  },

  async movementsOfRequests(uow, requestIds) {
    if (requestIds.length === 0) return new Map();
    const rows = await uow.tx
      .select({ requestId: stockMovements.writeOffRequestId, movementId: stockMovements.movementId })
      .from(stockMovements)
      .where(tenantWhere(stockMovements, uow.context, anyOf(stockMovements.writeOffRequestId, requestIds)));
    return new Map(rows.map((row) => [row.requestId!, row.movementId]));
  },

  async recentWriteOffs(uow, itemId, locationId, from, limit) {
    const rows = await movements(uow)
      .where(
        tenantWhere(
          stockMovements,
          uow.context,
          and(
            eq(stockMovements.stockItemId, itemId),
            eq(stockMovements.locationId, locationId),
            eq(stockMovements.kind, "writeoff"),
            sql`${stockMovements.recordedAt} >= ${from.toISOString()}::timestamptz`,
          ),
        ),
      )
      .orderBy(...newestFirst)
      .limit(limit);
    return rows.map(toMovement);
  },
};
