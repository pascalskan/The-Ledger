import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// The inventory schema (Phase 4a spec §3): stock tables T4a-1 to 6, asset tables T4a-7 to 13 and
// write-off requests, T4a-14.
// Every constraint is named, and every key and reference holds company_id. The keys into other
// schemas (tenant, identity, operational) are in a custom migration: a module imports no other
// module's tables. Money is only in the cost tables.

export const inventorySchema = pgSchema("inventory");

// §3.1: the one set of forbidden characters. Multi-line columns also allow a line feed (U+000A).
const forbiddenCharacters = sql`'[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;
const forbiddenInLines = sql`'[\\u0001-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]'`;

// `max` is a fragment such as sql`200`: module code may not use sql.raw.
const textRule = (column: SQL, max: SQL, forbidden: SQL = forbiddenCharacters): SQL =>
  sql`length(${column}) BETWEEN 1 AND ${max} AND ${column} = btrim(${column}) AND ${column} !~ ${forbidden}`;

/** The id of a transaction, which the database alone writes. */
const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });

const at = (name: string) => timestamp(name, { withTimezone: true });
// A column default and never granted: it runs at the insert, so after the caller's lock (§3.1).
const stamped = (name: string) => at(name).notNull().default(sql`clock_timestamp()`);
const companyId = () => uuid("company_id").notNull();

/** T4a-1. */
export const stockItems = inventorySchema.table(
  "stock_items",
  {
    stockItemId: uuid("stock_item_id").notNull(),
    companyId: companyId(),
    name: text("name").notNull(),
    sku: text("sku"),
    category: text("category").notNull(),
    description: text("description"),
    unit: text("unit").notNull(),
    reorderThreshold: integer("reorder_threshold"),
    status: text("status").notNull().default("active"),
    discontinuedAt: at("discontinued_at"),
    discontinuedBy: uuid("discontinued_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "stock_items_pkey", columns: [table.companyId, table.stockItemId] }),
    check("stock_items_name_check", textRule(sql`name`, sql`200`)),
    check("stock_items_sku_check", textRule(sql`sku`, sql`64`)),
    check(
      "stock_items_category_check",
      sql`category IN ('cleaning_chemicals','cleaning_consumables','safety_consumables','maintenance_supplies','security_consumables','horticultural_supplies','building_materials','other')`,
    ),
    check(
      "stock_items_description_check",
      sql`(category <> 'other' OR description IS NOT NULL) AND ${textRule(sql`description`, sql`500`, forbiddenInLines)}`,
    ),
    check("stock_items_unit_check", textRule(sql`unit`, sql`20`)),
    check("stock_items_threshold_check", sql`reorder_threshold >= 1`),
    check("stock_items_status_check", sql`status IN ('active','discontinued')`),
    check(
      "stock_items_discontinued_check",
      sql`(status = 'discontinued') = (discontinued_at IS NOT NULL) AND (discontinued_at IS NULL) = (discontinued_by IS NULL)`,
    ),
    index("stock_items_company_id_created_at_stock_item_id_idx").on(table.companyId, table.createdAt, table.stockItemId),
    index("stock_items_company_id_status_created_at_stock_item_id_idx").on(
      table.companyId,
      table.status,
      table.createdAt,
      table.stockItemId,
    ),
  ],
);

/** T4a-2, only added to. */
export const stockItemCosts = inventorySchema.table(
  "stock_item_costs",
  {
    costId: uuid("cost_id").notNull(),
    companyId: companyId(),
    stockItemId: uuid("stock_item_id").notNull(),
    unitCost: numeric("unit_cost", { precision: 12, scale: 4 }).notNull(),
    currency: text("currency").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: stamped("set_at"),
  },
  (table) => [
    primaryKey({ name: "stock_item_costs_pkey", columns: [table.companyId, table.costId] }),
    // Writes queue on the item lock; the key forbids a tie, so the cost in force is one row.
    unique("stock_item_costs_set_at_key").on(table.companyId, table.stockItemId, table.setAt),
    foreignKey({
      name: "stock_item_costs_stock_item_id_fkey",
      columns: [table.companyId, table.stockItemId],
      foreignColumns: [stockItems.companyId, stockItems.stockItemId],
    }).onDelete("restrict"),
    check("stock_item_costs_cost_check", sql`unit_cost >= 0 AND unit_cost <> 'NaN'`),
    check("stock_item_costs_currency_check", sql`currency = 'GBP'`),
    index("stock_item_costs_company_id_set_at_cost_id_idx").on(table.companyId, table.setAt, table.costId),
  ],
);

/** T4a-3. */
export const stockLocations = inventorySchema.table(
  "stock_locations",
  {
    locationId: uuid("location_id").notNull(),
    companyId: companyId(),
    locationType: text("location_type").notNull(),
    name: text("name").notNull(),
    siteId: uuid("site_id"),
    holderWorkerId: uuid("holder_worker_id"),
    isDefault: boolean("is_default").notNull(),
    status: text("status").notNull().default("active"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "stock_locations_pkey", columns: [table.companyId, table.locationId] }),
    uniqueIndex("stock_locations_site_key")
      .on(table.companyId, table.siteId)
      .where(sql`status = 'active' AND site_id IS NOT NULL`),
    uniqueIndex("stock_locations_holder_key")
      .on(table.companyId, table.holderWorkerId)
      .where(sql`status = 'active' AND holder_worker_id IS NOT NULL`),
    uniqueIndex("stock_locations_default_key").on(table.companyId).where(sql`is_default`),
    check("stock_locations_type_check", sql`location_type IN ('depot','vehicle','site')`),
    check("stock_locations_name_check", textRule(sql`name`, sql`100`)),
    check("stock_locations_site_check", sql`(location_type = 'site') = (site_id IS NOT NULL)`),
    check("stock_locations_holder_check", sql`holder_worker_id IS NULL OR location_type = 'vehicle'`),
    check("stock_locations_default_check", sql`NOT is_default OR (location_type = 'depot' AND status = 'active')`),
    check("stock_locations_status_check", sql`status IN ('active','inactive')`),
    index("stock_locations_company_id_created_at_location_id_idx").on(
      table.companyId,
      table.createdAt,
      table.locationId,
    ),
    index("stock_locations_company_id_site_id_location_id_idx")
      .on(table.companyId, table.siteId, table.locationId)
      .where(sql`site_id IS NOT NULL`),
  ],
);

/** T4a-4: a running total of the movements, written by one trigger only (§3.8). */
export const stockLevels = inventorySchema.table(
  "stock_levels",
  {
    levelId: uuid("level_id").notNull().defaultRandom(),
    companyId: companyId(),
    stockItemId: uuid("stock_item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    // May be negative: it is the true sum (C4a-04). The width is §4.4's.
    quantityAvailable: numeric("quantity_available", { precision: 24, scale: 3 }).notNull(),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "stock_levels_pkey", columns: [table.companyId, table.stockItemId, table.locationId] }),
    foreignKey({
      name: "stock_levels_stock_item_id_fkey",
      columns: [table.companyId, table.stockItemId],
      foreignColumns: [stockItems.companyId, stockItems.stockItemId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_levels_location_id_fkey",
      columns: [table.companyId, table.locationId],
      foreignColumns: [stockLocations.companyId, stockLocations.locationId],
    }).onDelete("restrict"),
    index("stock_levels_company_id_location_id_stock_item_id_idx").on(
      table.companyId,
      table.locationId,
      table.stockItemId,
    ),
  ],
);

/** T4a-14: what a manager asks the CEO for. It holds no money and no movement id. */
export const writeOffRequests = inventorySchema.table(
  "write_off_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    stockItemId: uuid("stock_item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    reason: text("reason").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: stamped("requested_at"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionNote: text("decision_note"),
  },
  (table) => [
    primaryKey({ name: "write_off_requests_pkey", columns: [table.companyId, table.requestId] }),
    uniqueIndex("write_off_requests_pending_key")
      .on(table.companyId, table.requestedBy, table.stockItemId, table.locationId)
      .where(sql`status = 'pending'`),
    foreignKey({
      name: "write_off_requests_stock_item_id_fkey",
      columns: [table.companyId, table.stockItemId],
      foreignColumns: [stockItems.companyId, stockItems.stockItemId],
    }).onDelete("restrict"),
    foreignKey({
      name: "write_off_requests_location_id_fkey",
      columns: [table.companyId, table.locationId],
      foreignColumns: [stockLocations.companyId, stockLocations.locationId],
    }).onDelete("restrict"),
    check("write_off_requests_quantity_check", sql`quantity > 0 AND quantity <> 'NaN'`),
    check("write_off_requests_reason_check", textRule(sql`reason`, sql`500`, forbiddenInLines)),
    check("write_off_requests_status_check", sql`status IN ('pending','approved','declined','withdrawn')`),
    check(
      "write_off_requests_decision_check",
      sql`(status = 'pending') = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL) AND (status <> 'declined' OR decision_note IS NOT NULL) AND (status IN ('approved','declined') OR decision_note IS NULL) AND (status <> 'withdrawn' OR decided_by = requested_by) AND ${textRule(sql`decision_note`, sql`1000`, forbiddenInLines)}`,
    ),
    index("write_off_requests_company_id_requested_at_request_id_idx").on(
      table.companyId,
      table.requestedAt,
      table.requestId,
    ),
    index("write_off_requests_company_id_requested_by_requested_at_idx").on(
      table.companyId,
      table.requestedBy,
      table.requestedAt,
      table.requestId,
    ),
    index("write_off_requests_pending_requested_at_idx")
      .on(table.companyId, table.requestedAt, table.requestId)
      .where(sql`status = 'pending'`),
    // The other requests waiting for the same goods, shown to whoever decides one (§4.17).
    index("write_off_requests_pending_goods_idx")
      .on(table.companyId, table.stockItemId, table.locationId, table.requestedAt, table.requestId)
      .where(sql`status = 'pending'`),
  ],
);

/** T4a-5, only added to: one change of one level. */
export const stockMovements = inventorySchema.table(
  "stock_movements",
  {
    movementId: uuid("movement_id").notNull(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    stockItemId: uuid("stock_item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    transferId: uuid("transfer_id"),
    jobId: uuid("job_id"),
    workerId: uuid("worker_id"),
    submissionId: uuid("submission_id"),
    sourceMutationId: uuid("source_mutation_id"),
    sourceCorrectionId: uuid("source_correction_id"),
    note: text("note"),
    recordedBy: uuid("recorded_by"),
    writeOffRequestId: uuid("write_off_request_id"),
    requestedBy: uuid("requested_by"),
    recordedAt: stamped("recorded_at"),
    createdXact: xid8("created_xact").notNull().default(sql`pg_current_xact_id()`),
  },
  (table) => [
    primaryKey({ name: "stock_movements_pkey", columns: [table.companyId, table.movementId] }),
    uniqueIndex("stock_movements_source_key")
      .on(table.companyId, table.sourceMutationId)
      .where(sql`source_mutation_id IS NOT NULL`),
    uniqueIndex("stock_movements_correction_key")
      .on(table.companyId, table.sourceCorrectionId)
      .where(sql`source_correction_id IS NOT NULL`),
    uniqueIndex("stock_movements_transfer_key")
      .on(table.companyId, table.transferId, table.kind)
      .where(sql`transfer_id IS NOT NULL`),
    uniqueIndex("stock_movements_request_key")
      .on(table.companyId, table.writeOffRequestId)
      .where(sql`write_off_request_id IS NOT NULL`),
    foreignKey({
      name: "stock_movements_stock_item_id_fkey",
      columns: [table.companyId, table.stockItemId],
      foreignColumns: [stockItems.companyId, stockItems.stockItemId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_movements_location_id_fkey",
      columns: [table.companyId, table.locationId],
      foreignColumns: [stockLocations.companyId, stockLocations.locationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_movements_write_off_request_id_fkey",
      columns: [table.companyId, table.writeOffRequestId],
      foreignColumns: [writeOffRequests.companyId, writeOffRequests.requestId],
    }).onDelete("restrict"),
    check(
      "stock_movements_kind_check",
      sql`kind IN ('usage','replenishment','transfer_out','transfer_in','writeoff','correction')`,
    ),
    check(
      "stock_movements_sign_check",
      sql`quantity <> 0 AND quantity <> 'NaN' AND (kind = 'correction' OR (kind IN ('usage','transfer_out','writeoff')) = (quantity < 0))`,
    ),
    check("stock_movements_transfer_check", sql`(transfer_id IS NOT NULL) = (kind IN ('transfer_out','transfer_in'))`),
    check(
      "stock_movements_usage_check",
      sql`num_nonnulls(job_id, worker_id, submission_id) = CASE WHEN kind IN ('usage','correction') THEN 3 ELSE 0 END AND (source_mutation_id IS NOT NULL) = (kind = 'usage') AND (recorded_by IS NULL) = (kind IN ('usage','correction'))`,
    ),
    check("stock_movements_correction_check", sql`(source_correction_id IS NOT NULL) = (kind = 'correction')`),
    check(
      "stock_movements_note_check",
      sql`(kind <> 'writeoff' OR note IS NOT NULL) AND (kind NOT IN ('usage','correction') OR note IS NULL) AND ${textRule(sql`note`, sql`500`, forbiddenInLines)}`,
    ),
    check(
      "stock_movements_request_check",
      sql`(write_off_request_id IS NULL) = (requested_by IS NULL) AND (write_off_request_id IS NULL OR kind = 'writeoff')`,
    ),
    index("stock_movements_company_id_recorded_at_movement_id_idx").on(
      table.companyId,
      table.recordedAt,
      table.movementId,
    ),
    index("stock_movements_company_id_stock_item_id_recorded_at_idx").on(
      table.companyId,
      table.stockItemId,
      table.recordedAt,
      table.movementId,
    ),
    index("stock_movements_company_id_location_id_recorded_at_idx").on(
      table.companyId,
      table.locationId,
      table.recordedAt,
      table.movementId,
    ),
    index("stock_movements_company_id_job_id_recorded_at_idx")
      .on(table.companyId, table.jobId, table.recordedAt, table.movementId)
      .where(sql`job_id IS NOT NULL`),
    index("stock_movements_people_recorded_at_idx")
      .on(table.companyId, table.recordedAt, table.movementId)
      .where(sql`recorded_by IS NOT NULL`),
    // What was written off there since a request was made (§4.17).
    index("stock_movements_writeoffs_idx")
      .on(table.companyId, table.stockItemId, table.locationId, table.recordedAt)
      .where(sql`kind = 'writeoff'`),
  ],
);

/** T4a-6, only added to: the batch's cost of a receipt, or the cost in force at a write-off. */
export const stockMovementCosts = inventorySchema.table(
  "stock_movement_costs",
  {
    movementId: uuid("movement_id").notNull(),
    companyId: companyId(),
    unitCost: numeric("unit_cost", { precision: 12, scale: 4 }).notNull(),
    currency: text("currency").notNull(),
  },
  (table) => [
    primaryKey({ name: "stock_movement_costs_pkey", columns: [table.companyId, table.movementId] }),
    foreignKey({
      name: "stock_movement_costs_movement_id_fkey",
      columns: [table.companyId, table.movementId],
      foreignColumns: [stockMovements.companyId, stockMovements.movementId],
    }).onDelete("restrict"),
    check("stock_movement_costs_cost_check", sql`unit_cost >= 0 AND unit_cost <> 'NaN'`),
    check("stock_movement_costs_currency_check", sql`currency = 'GBP'`),
  ],
);

/** T4a-7: one row is one physical item. `in_use` is worked out when read and never stored (§4.9). */
export const assets = inventorySchema.table(
  "assets",
  {
    assetId: uuid("asset_id").notNull(),
    companyId: companyId(),
    name: text("name").notNull(),
    assetType: text("asset_type").notNull(),
    description: text("description"),
    serialNumber: text("serial_number"),
    purchaseDate: date("purchase_date", { mode: "string" }),
    locationId: uuid("location_id"),
    status: text("status").notNull().default("available"),
    retiredAt: at("retired_at"),
    retiredBy: uuid("retired_by"),
    createdBy: uuid("created_by").notNull(),
    createdAt: stamped("created_at"),
    updatedAt: stamped("updated_at"),
  },
  (table) => [
    primaryKey({ name: "assets_pkey", columns: [table.companyId, table.assetId] }),
    foreignKey({
      name: "assets_location_id_fkey",
      columns: [table.companyId, table.locationId],
      foreignColumns: [stockLocations.companyId, stockLocations.locationId],
    }).onDelete("restrict"),
    check("assets_name_check", textRule(sql`name`, sql`200`)),
    check(
      "assets_type_check",
      sql`asset_type IN ('cleaning_machine','power_tool','horticultural_machine','safety_equipment','security_equipment','measurement_equipment','other')`,
    ),
    check(
      "assets_description_check",
      sql`(asset_type <> 'other' OR description IS NOT NULL) AND ${textRule(sql`description`, sql`500`, forbiddenInLines)}`,
    ),
    check("assets_serial_check", textRule(sql`serial_number`, sql`100`)),
    check("assets_status_check", sql`status IN ('available','assigned','maintenance','retired')`),
    check(
      "assets_retired_check",
      sql`(status = 'retired') = (retired_at IS NOT NULL) AND (retired_at IS NULL) = (retired_by IS NULL)`,
    ),
    index("assets_company_id_created_at_asset_id_idx").on(table.companyId, table.createdAt, table.assetId),
    index("assets_company_id_status_created_at_asset_id_idx").on(
      table.companyId,
      table.status,
      table.createdAt,
      table.assetId,
    ),
  ],
);

/** T4a-8, only added to. */
export const assetRates = inventorySchema.table(
  "asset_rates",
  {
    rateId: uuid("rate_id").notNull(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull(),
    costModel: text("cost_model").notNull(),
    costRate: numeric("cost_rate", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: stamped("set_at"),
  },
  (table) => [
    primaryKey({ name: "asset_rates_pkey", columns: [table.companyId, table.rateId] }),
    unique("asset_rates_set_at_key").on(table.companyId, table.assetId, table.setAt),
    // The target of a request's keys, so that a linked row is the same asset's.
    unique("asset_rates_asset_key").on(table.companyId, table.assetId, table.rateId),
    foreignKey({
      name: "asset_rates_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    check("asset_rates_model_check", sql`cost_model IN ('per_hour','per_use')`),
    check("asset_rates_rate_check", sql`cost_rate >= 0 AND cost_rate <> 'NaN'`),
    check("asset_rates_currency_check", sql`currency = 'GBP'`),
    index("asset_rates_company_id_set_at_rate_id_idx").on(table.companyId, table.setAt, table.rateId),
  ],
);

/** T4a-9, only added to. */
export const assetPurchaseCosts = inventorySchema.table(
  "asset_purchase_costs",
  {
    purchaseCostId: uuid("purchase_cost_id").notNull(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull(),
    purchaseCost: numeric("purchase_cost", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: stamped("set_at"),
  },
  (table) => [
    primaryKey({ name: "asset_purchase_costs_pkey", columns: [table.companyId, table.purchaseCostId] }),
    unique("asset_purchase_costs_set_at_key").on(table.companyId, table.assetId, table.setAt),
    unique("asset_purchase_costs_asset_key").on(table.companyId, table.assetId, table.purchaseCostId),
    foreignKey({
      name: "asset_purchase_costs_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    check("asset_purchase_costs_cost_check", sql`purchase_cost >= 0 AND purchase_cost <> 'NaN'`),
    check("asset_purchase_costs_currency_check", sql`currency = 'GBP'`),
  ],
);

/** T4a-10: at most one open assignment to an asset (invariant 20, C4a-16). */
export const assetAssignments = inventorySchema.table(
  "asset_assignments",
  {
    assignmentId: uuid("assignment_id").notNull(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull(),
    targetType: text("target_type").notNull(),
    jobId: uuid("job_id"),
    workerId: uuid("worker_id"),
    siteId: uuid("site_id"),
    assignedBy: uuid("assigned_by").notNull(),
    assignedAt: stamped("assigned_at"),
    endedAt: at("ended_at"),
    endedBy: uuid("ended_by"),
    endReason: text("end_reason"),
  },
  (table) => [
    primaryKey({ name: "asset_assignments_pkey", columns: [table.companyId, table.assignmentId] }),
    uniqueIndex("asset_assignments_open_key").on(table.companyId, table.assetId).where(sql`ended_at IS NULL`),
    unique("asset_assignments_asset_key").on(table.companyId, table.assetId, table.assignmentId),
    foreignKey({
      name: "asset_assignments_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    check(
      "asset_assignments_target_check",
      sql`target_type IN ('job','worker','site') AND num_nonnulls(job_id, worker_id, site_id) = 1 AND (target_type = 'job') = (job_id IS NOT NULL) AND (target_type = 'worker') = (worker_id IS NOT NULL) AND (target_type = 'site') = (site_id IS NOT NULL)`,
    ),
    check("asset_assignments_ended_check", sql`num_nonnulls(ended_at, ended_by, end_reason) IN (0, 3)`),
    check("asset_assignments_reason_check", sql`end_reason IN ('returned','moved','job_over','maintenance')`),
    index("asset_assignments_open_job_idx")
      .on(table.companyId, table.jobId, table.assetId)
      .where(sql`ended_at IS NULL`),
    index("asset_assignments_open_worker_idx")
      .on(table.companyId, table.workerId, table.assetId)
      .where(sql`ended_at IS NULL`),
    index("asset_assignments_open_site_idx")
      .on(table.companyId, table.siteId, table.assetId)
      .where(sql`ended_at IS NULL`),
    index("asset_assignments_history_idx").on(table.companyId, table.assetId, table.assignedAt, table.assignmentId),
  ],
);

/** T4a-11: at most one open record to an asset. */
export const assetMaintenance = inventorySchema.table(
  "asset_maintenance",
  {
    maintenanceId: uuid("maintenance_id").notNull(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull(),
    startedAt: stamped("started_at"),
    startedBy: uuid("started_by").notNull(),
    endedAssignmentId: uuid("ended_assignment_id"),
    notes: text("notes"),
    completedAt: at("completed_at"),
    completedBy: uuid("completed_by"),
    completionNotes: text("completion_notes"),
  },
  (table) => [
    primaryKey({ name: "asset_maintenance_pkey", columns: [table.companyId, table.maintenanceId] }),
    uniqueIndex("asset_maintenance_open_key").on(table.companyId, table.assetId).where(sql`completed_at IS NULL`),
    foreignKey({
      name: "asset_maintenance_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_maintenance_ended_assignment_id_fkey",
      columns: [table.companyId, table.assetId, table.endedAssignmentId],
      foreignColumns: [assetAssignments.companyId, assetAssignments.assetId, assetAssignments.assignmentId],
    }).onDelete("restrict"),
    check(
      "asset_maintenance_notes_check",
      sql`${textRule(sql`notes`, sql`1000`, forbiddenInLines)} AND ${textRule(sql`completion_notes`, sql`1000`, forbiddenInLines)}`,
    ),
    check(
      "asset_maintenance_completed_check",
      sql`(completed_at IS NULL) = (completed_by IS NULL) AND (completion_notes IS NULL OR completed_at IS NOT NULL)`,
    ),
    index("asset_maintenance_history_idx").on(table.companyId, table.assetId, table.startedAt, table.maintenanceId),
  ],
);

/** T4a-12, only added to: the usage history of an asset. No money. */
export const assetUsage = inventorySchema.table(
  "asset_usage",
  {
    equipmentRecordId: uuid("equipment_record_id").notNull(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull(),
    jobId: uuid("job_id").notNull(),
    workerId: uuid("worker_id").notNull(),
    submissionId: uuid("submission_id").notNull(),
    durationMinutes: bigint("duration_minutes", { mode: "number" }).notNull(),
    recordedAt: stamped("recorded_at"),
  },
  (table) => [
    primaryKey({ name: "asset_usage_pkey", columns: [table.companyId, table.equipmentRecordId] }),
    foreignKey({
      name: "asset_usage_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    check("asset_usage_duration_check", sql`duration_minutes > 0`),
    index("asset_usage_history_idx").on(table.companyId, table.assetId, table.recordedAt, table.equipmentRecordId),
  ],
);

/** T4a-13: what a manager asks the CEO for. Nothing here exists as equipment before approval. */
export const assetRequests = inventorySchema.table(
  "asset_requests",
  {
    requestId: uuid("request_id").notNull(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    newAssetId: uuid("new_asset_id"),
    assetId: uuid("asset_id"),
    name: text("name"),
    assetType: text("asset_type"),
    description: text("description"),
    serialNumber: text("serial_number"),
    purchaseDate: date("purchase_date", { mode: "string" }),
    locationId: uuid("location_id"),
    costModel: text("cost_model"),
    costRate: numeric("cost_rate", { precision: 10, scale: 2 }),
    purchaseCost: numeric("purchase_cost", { precision: 12, scale: 2 }),
    currency: text("currency").notNull(),
    againstRateId: uuid("against_rate_id"),
    againstPurchaseCostId: uuid("against_purchase_cost_id"),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: stamped("requested_at"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: at("decided_at"),
    decisionNote: text("decision_note"),
    rateId: uuid("rate_id"),
    purchaseCostId: uuid("purchase_cost_id"),
  },
  (table) => [
    primaryKey({ name: "asset_requests_pkey", columns: [table.companyId, table.requestId] }),
    uniqueIndex("asset_requests_pending_key")
      .on(table.companyId, table.requestedBy, table.assetId, table.kind)
      .where(sql`status = 'pending'`),
    foreignKey({
      name: "asset_requests_asset_id_fkey",
      columns: [table.companyId, table.assetId],
      foreignColumns: [assets.companyId, assets.assetId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_requests_location_id_fkey",
      columns: [table.companyId, table.locationId],
      foreignColumns: [stockLocations.companyId, stockLocations.locationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_requests_against_rate_id_fkey",
      columns: [table.companyId, table.assetId, table.againstRateId],
      foreignColumns: [assetRates.companyId, assetRates.assetId, assetRates.rateId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_requests_rate_id_fkey",
      columns: [table.companyId, table.assetId, table.rateId],
      foreignColumns: [assetRates.companyId, assetRates.assetId, assetRates.rateId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_requests_against_purchase_cost_id_fkey",
      columns: [table.companyId, table.assetId, table.againstPurchaseCostId],
      foreignColumns: [assetPurchaseCosts.companyId, assetPurchaseCosts.assetId, assetPurchaseCosts.purchaseCostId],
    }).onDelete("restrict"),
    foreignKey({
      name: "asset_requests_purchase_cost_id_fkey",
      columns: [table.companyId, table.assetId, table.purchaseCostId],
      foreignColumns: [assetPurchaseCosts.companyId, assetPurchaseCosts.assetId, assetPurchaseCosts.purchaseCostId],
    }).onDelete("restrict"),
    check("asset_requests_kind_check", sql`kind IN ('new_asset','rate','purchase_cost')`),
    check(
      "asset_requests_fields_check",
      sql`CASE kind
        WHEN 'new_asset' THEN num_nonnulls(new_asset_id, name, asset_type, cost_model, cost_rate) = 5
          AND num_nonnulls(against_rate_id, against_purchase_cost_id) = 0
        WHEN 'rate' THEN num_nonnulls(asset_id, cost_model, cost_rate, against_rate_id) = 4
          AND num_nonnulls(new_asset_id, name, asset_type, description, serial_number, purchase_date, location_id, purchase_cost, against_purchase_cost_id) = 0
        ELSE num_nonnulls(asset_id, purchase_cost) = 2
          AND num_nonnulls(new_asset_id, name, asset_type, description, serial_number, purchase_date, location_id, cost_model, cost_rate, against_rate_id) = 0
      END`,
    ),
    check("asset_requests_name_check", textRule(sql`name`, sql`200`)),
    check(
      "asset_requests_type_check",
      sql`asset_type IN ('cleaning_machine','power_tool','horticultural_machine','safety_equipment','security_equipment','measurement_equipment','other')`,
    ),
    check(
      "asset_requests_description_check",
      sql`(asset_type <> 'other' OR description IS NOT NULL) AND ${textRule(sql`description`, sql`500`, forbiddenInLines)}`,
    ),
    check("asset_requests_serial_check", textRule(sql`serial_number`, sql`100`)),
    check("asset_requests_model_check", sql`cost_model IN ('per_hour','per_use')`),
    check("asset_requests_rate_check", sql`cost_rate >= 0 AND cost_rate <> 'NaN'`),
    check("asset_requests_cost_check", sql`purchase_cost >= 0 AND purchase_cost <> 'NaN'`),
    check("asset_requests_currency_check", sql`currency = 'GBP'`),
    check("asset_requests_status_check", sql`status IN ('pending','approved','declined','withdrawn')`),
    check(
      "asset_requests_decision_check",
      sql`(status = 'pending') = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL) AND (status <> 'declined' OR decision_note IS NOT NULL) AND (status IN ('approved','declined') OR decision_note IS NULL) AND (status <> 'withdrawn' OR decided_by IS NOT DISTINCT FROM requested_by) AND ${textRule(sql`decision_note`, sql`1000`, forbiddenInLines)}`,
    ),
    // Written with IS NOT NULL: a check that comes out unknown passes.
    check(
      "asset_requests_result_check",
      sql`CASE WHEN status = 'approved'
        THEN asset_id IS NOT NULL
          AND (kind <> 'new_asset' OR asset_id IS NOT DISTINCT FROM new_asset_id)
          AND (rate_id IS NOT NULL) = (kind IN ('new_asset','rate'))
          AND (purchase_cost_id IS NOT NULL) = (kind <> 'rate' AND purchase_cost IS NOT NULL)
        ELSE num_nonnulls(rate_id, purchase_cost_id) = 0 AND (kind <> 'new_asset' OR asset_id IS NULL)
      END`,
    ),
    index("asset_requests_company_id_requested_at_request_id_idx").on(
      table.companyId,
      table.requestedAt,
      table.requestId,
    ),
    index("asset_requests_company_id_requested_by_requested_at_idx").on(
      table.companyId,
      table.requestedBy,
      table.requestedAt,
      table.requestId,
    ),
    index("asset_requests_pending_requested_at_idx")
      .on(table.companyId, table.requestedAt, table.requestId)
      .where(sql`status = 'pending'`),
  ],
);
