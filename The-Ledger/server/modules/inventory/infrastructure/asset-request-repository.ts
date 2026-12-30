import { asc, desc, eq, gte, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { AssetType, CostModel } from "../domain/asset";
import type { AssetRequestKind } from "../domain/asset-request";
import type { AssetRequestRecord, AssetRequestRepository } from "../domain/asset-repositories";
import type { RequestStatus } from "../domain/request";
import type { TimePosition } from "../domain/repositories";
import { onlyRow, positionOf } from "./common";
import { assetRequests as requests } from "./schema";

// T4a-13: the one repository that reads the asset requests, which hold money (§4.11).

const columns = {
  requestId: requests.requestId,
  kind: requests.kind,
  newAssetId: requests.newAssetId,
  assetId: requests.assetId,
  name: requests.name,
  type: requests.assetType,
  description: requests.description,
  serialNumber: requests.serialNumber,
  purchaseDate: requests.purchaseDate,
  locationId: requests.locationId,
  costModel: requests.costModel,
  costRate: requests.costRate,
  purchaseCost: requests.purchaseCost,
  currency: requests.currency,
  againstRateId: requests.againstRateId,
  againstPurchaseCostId: requests.againstPurchaseCostId,
  requestedBy: requests.requestedBy,
  requestedAt: requests.requestedAt,
  position: positionOf(requests.requestedAt),
  status: requests.status,
  decidedBy: requests.decidedBy,
  decidedAt: requests.decidedAt,
  decisionNote: requests.decisionNote,
};

const select = (uow: UnitOfWork) => uow.tx.select(columns).from(requests);

const toRequest = (row: Awaited<ReturnType<typeof select>>[number]): AssetRequestRecord => ({
  ...row,
  kind: row.kind as AssetRequestKind,
  type: row.type as AssetType | null,
  costModel: row.costModel as CostModel | null,
  status: row.status as RequestStatus,
});

const byId = (uow: UnitOfWork, requestId: string) =>
  tenantWhere(requests, uow.context, eq(requests.requestId, requestId));

export const assetRequestRepository: AssetRequestRepository<UnitOfWork> = {
  async insert(uow, request) {
    const row = tenantValues(requests, uow.context, {
      requestId: request.requestId,
      kind: request.kind,
      newAssetId: request.newAssetId,
      assetId: request.assetId,
      name: request.name,
      assetType: request.type,
      description: request.description,
      serialNumber: request.serialNumber,
      purchaseDate: request.purchaseDate,
      locationId: request.locationId,
      costModel: request.costModel,
      costRate: request.costRate,
      purchaseCost: request.purchaseCost,
      currency: "GBP",
      againstRateId: request.againstRateId,
      againstPurchaseCostId: request.againstPurchaseCostId,
      requestedBy: request.requestedBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${requests} (company_id, request_id, kind, new_asset_id, asset_id, name, asset_type, description,
            serial_number, purchase_date, location_id, cost_model, cost_rate, purchase_cost, currency, against_rate_id,
            against_purchase_cost_id, requested_by)
          VALUES (${row.companyId}, ${row.requestId}, ${row.kind}, ${row.newAssetId}, ${row.assetId}, ${row.name},
            ${row.assetType}, ${row.description}, ${row.serialNumber}, ${row.purchaseDate}, ${row.locationId},
            ${row.costModel}, ${row.costRate}, ${row.purchaseCost}, ${row.currency}, ${row.againstRateId},
            ${row.againstPurchaseCostId}, ${row.requestedBy})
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

  async decide(uow, requestId, { status, decidedBy, note, approved }) {
    // One update: a decided row never changes again, and its keys and checks are asked at once.
    onlyRow(
      await uow.tx
        .update(requests)
        .set({
          status,
          decidedBy,
          decidedAt: sql`clock_timestamp()`,
          decisionNote: note,
          ...(approved !== null && {
            assetId: approved.assetId,
            rateId: approved.rateId,
            purchaseCostId: approved.purchaseCostId,
          }),
        })
        .where(byId(uow, requestId))
        .returning({ requestId: requests.requestId }),
    );
  },

  async hasPending(uow, requestedBy, assetId, kind) {
    const rows = await uow.tx
      .select({ requestId: requests.requestId })
      .from(requests)
      .where(
        tenantWhere(
          requests,
          uow.context,
          eq(requests.requestedBy, requestedBy),
          eq(requests.assetId, assetId),
          eq(requests.kind, kind),
          eq(requests.status, "pending"),
        ),
      )
      .limit(1);
    return rows.length === 1;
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
