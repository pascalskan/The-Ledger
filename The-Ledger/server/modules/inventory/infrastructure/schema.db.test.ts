import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";
import { seedUsageRecord } from "../seeded-records.test";

// The stock tables, their grants, constraints and triggers (Phase 4a spec §3.8 to §3.10), asked of the
// database itself and tried as the app, the worker and the owner, whom no grant stops.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

type Pool = TestPools["app"];
type Statement = readonly [sql: string, values?: unknown[]];

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = [], pool: Pool = pools.owner): Promise<T[]> {
  return pool.withClient(async (client) => (await client.query(sql, values.length === 0 ? undefined : values)).rows as T[]);
}

const lines = async (sql: string) => (await rows<{ line: string }>(sql)).map((row) => row.line);

/** A value as SQL text, for this file's own ids and figures. */
function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  const text = value instanceof Date ? value.toISOString() : String(value);
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * Every statement in one transaction: the server runs a text of several statements as one. "accepted",
 * or the SQLSTATE and constraint that refused.
 */
async function transaction(statements: readonly Statement[], pool: Pool = pools.owner): Promise<string> {
  const text = statements
    .map(([sql, values = []]) => sql.replace(/\$(\d+)/g, (_, n: string) => literal(values[Number(n) - 1])))
    .join(";\n");
  try {
    await rows(text, [], pool);
    return "accepted";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint === undefined ? String(code) : `${code} ${constraint}`;
  }
}

type Row = Record<string, unknown>;

const insert = (table: string, row: Row): Statement => [
  `INSERT INTO inventory.${table} (${Object.keys(row).join(", ")})
   VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`,
  Object.values(row),
];

const TABLES = [
  "stock_item_costs",
  "stock_items",
  "stock_levels",
  "stock_locations",
  "stock_movement_costs",
  "stock_movements",
  "write_off_requests",
] as const;

const EQUIPMENT_TABLES = [
  "asset_assignments",
  "asset_maintenance",
  "asset_purchase_costs",
  "asset_rates",
  "asset_requests",
  "asset_usage",
  "assets",
];

type World = { companyId: string; userId: string; itemId: string; depotId: string; vanId: string };

const item = (w: World, change: Row = {}): Statement =>
  insert("stock_items", {
    company_id: w.companyId, stock_item_id: w.itemId, name: "Bleach", category: "cleaning_chemicals", unit: "litre",
    created_by: w.userId, ...change,
  });
const itemCost = (w: World, change: Row = {}): Statement =>
  insert("stock_item_costs", {
    company_id: w.companyId, cost_id: randomUUID(), stock_item_id: w.itemId, unit_cost: "1.5000", currency: "GBP",
    set_by: w.userId, ...change,
  });
const location = (w: World, locationId: string, change: Row = {}): Statement =>
  insert("stock_locations", {
    company_id: w.companyId, location_id: locationId, location_type: "depot", name: "Depot", is_default: false,
    created_by: w.userId, ...change,
  });
const movement = (w: World, change: Row = {}): Statement =>
  insert("stock_movements", {
    company_id: w.companyId, movement_id: randomUUID(), kind: "replenishment", stock_item_id: w.itemId,
    location_id: w.depotId, quantity: "5", recorded_by: w.userId, ...change,
  });
const movementCost = (w: World, movementId: string): Statement =>
  insert("stock_movement_costs", { company_id: w.companyId, movement_id: movementId, unit_cost: "2", currency: "GBP" });

/** A company with a user, an item with its cost, a default depot and a van, written as the owner. */
async function world(): Promise<World> {
  const [companyId, userId, itemId, depotId, vanId] = Array.from({ length: 5 }, () => randomUUID()) as [
    string, string, string, string, string,
  ];
  await seedCompanies(pools.owner, companyId);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  const w = { companyId, userId, itemId, depotId, vanId };
  expect(
    await transaction([
      item(w),
      itemCost(w),
      location(w, depotId, { is_default: true }),
      location(w, vanId, { location_type: "vehicle", name: "Van" }),
    ]),
  ).toBe("accepted");
  return w;
}

/** A replenishment with its cost, as one transaction. */
function receipt(w: World, change: Row = {}): Statement[] {
  const movementId = (change.movement_id as string | undefined) ?? randomUUID();
  return [movement(w, { movement_id: movementId, ...change }), movementCost(w, movementId)];
}

const leg = (w: World, transferId: string, out: boolean, change: Row = {}): Statement =>
  movement(w, {
    kind: out ? "transfer_out" : "transfer_in", transfer_id: transferId,
    location_id: out ? w.depotId : w.vanId, quantity: out ? "-1" : "1", ...change,
  });

const level = async (w: World, locationId = w.depotId) =>
  (await rows<{ q: string }>(
    "SELECT quantity_available AS q FROM inventory.stock_levels WHERE company_id = $1 AND location_id = $2",
    [w.companyId, locationId],
  ))[0]?.q;

/** `INV4a-01`, over every company. */
const wrongLevels = () =>
  lines(
    `SELECT l.location_id::text AS line FROM inventory.stock_levels l
      WHERE l.quantity_available <> (SELECT sum(m.quantity) FROM inventory.stock_movements m
        WHERE m.company_id = l.company_id AND m.stock_item_id = l.stock_item_id AND m.location_id = l.location_id)`,
  );

const writeOffRequest = (w: World, requestId: string, change: Row = {}): Statement =>
  insert("write_off_requests", {
    company_id: w.companyId, request_id: requestId, stock_item_id: w.itemId, location_id: w.depotId, quantity: "2",
    reason: "gone", requested_by: w.userId, ...change,
  });
const approve = (w: World, requestId: string): Statement => [
  `UPDATE inventory.write_off_requests SET status = 'approved', decided_by = $3, decided_at = now()
    WHERE company_id = $1 AND request_id = $2`,
  [w.companyId, requestId, w.userId],
];

async function seedJob(w: World): Promise<string> {
  const [clientId, siteId, jobId] = [randomUUID(), randomUUID(), randomUUID()];
  await rows("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'A', $3)", [
    w.companyId, clientId, w.userId,
  ]);
  await rows(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by) VALUES ($1,$2,$3,'D','S','C','P','GB','other',$4)`,
    [w.companyId, siteId, clientId, w.userId],
  );
  await rows(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1,$2,$3,$4,'Clean',$5,'2026-03-01',$5)`,
    [w.companyId, jobId, clientId, siteId, w.userId],
  );
  return jobId;
}

describe("grants (§3.9)", () => {
  const privileges = (role: string) =>
    lines(
      `SELECT c.relname || ' ' || p.p || ' ' || string_agg(a.attname, ',' ORDER BY a.attname COLLATE "C") AS line
         FROM pg_class c
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         CROSS JOIN (VALUES ('INSERT'), ('UPDATE')) AS p(p)
        WHERE c.relnamespace = 'inventory'::regnamespace AND c.relkind = 'r'
          AND has_column_privilege('${role}', c.oid, a.attnum, p.p)
        GROUP BY c.relname, p.p ORDER BY c.relname COLLATE "C", p.p`,
    );
  const readable = (role: string) =>
    lines(
      `SELECT c.relname AS line FROM pg_class c WHERE c.relnamespace = 'inventory'::regnamespace AND c.relkind = 'r'
          AND has_table_privilege('${role}', c.oid, 'SELECT') ORDER BY c.relname COLLATE "C"`,
    );

  it("gives the app exactly the columns of the table", async () => {
    expect(await privileges("ledger_app")).toEqual([
      "asset_assignments INSERT asset_id,assigned_by,assignment_id,company_id,job_id,site_id,target_type,worker_id",
      "asset_assignments UPDATE end_reason,ended_at,ended_by",
      "asset_maintenance INSERT asset_id,company_id,ended_assignment_id,maintenance_id,notes,started_by",
      "asset_maintenance UPDATE completed_at,completed_by,completion_notes",
      "asset_purchase_costs INSERT asset_id,company_id,currency,purchase_cost,purchase_cost_id,set_by",
      "asset_rates INSERT asset_id,company_id,cost_model,cost_rate,currency,rate_id,set_by",
      "asset_requests INSERT against_purchase_cost_id,against_rate_id,asset_id,asset_type,company_id,cost_model,cost_rate,currency,description,kind,location_id,name,new_asset_id,purchase_cost,purchase_date,request_id,requested_by,serial_number",
      "asset_requests UPDATE asset_id,decided_at,decided_by,decision_note,purchase_cost_id,rate_id,status",
      "assets INSERT asset_id,asset_type,company_id,created_by,description,location_id,name,purchase_date,serial_number",
      "assets UPDATE asset_type,description,location_id,name,purchase_date,retired_at,retired_by,serial_number,status,updated_at",
      "stock_item_costs INSERT company_id,cost_id,currency,set_by,stock_item_id,unit_cost",
      "stock_items INSERT category,company_id,created_by,description,name,reorder_threshold,sku,stock_item_id,unit",
      "stock_items UPDATE category,description,discontinued_at,discontinued_by,name,reorder_threshold,sku,status,updated_at",
      "stock_levels INSERT company_id,location_id,quantity_available,stock_item_id,updated_at",
      "stock_levels UPDATE quantity_available,updated_at",
      "stock_locations INSERT company_id,created_by,holder_worker_id,is_default,location_id,location_type,name,site_id",
      "stock_locations UPDATE holder_worker_id,is_default,name,status,updated_at",
      "stock_movement_costs INSERT company_id,currency,movement_id,unit_cost",
      "stock_movements INSERT company_id,kind,location_id,movement_id,note,quantity,recorded_by,requested_by,stock_item_id,transfer_id,write_off_request_id",
      "write_off_requests INSERT company_id,location_id,quantity,reason,request_id,requested_by,stock_item_id",
      "write_off_requests UPDATE decided_at,decided_by,decision_note,status",
    ]);
    expect(await readable("ledger_app")).toEqual([...EQUIPMENT_TABLES, ...TABLES]);
  });

  it("gives the worker the usage columns, no cost or request table, and the runtime role nothing", async () => {
    expect(await privileges("ledger_worker")).toEqual([
      "asset_usage INSERT asset_id,company_id,duration_minutes,equipment_record_id,job_id,submission_id,worker_id",
      "stock_levels INSERT company_id,location_id,quantity_available,stock_item_id,updated_at",
      "stock_levels UPDATE quantity_available,updated_at",
      "stock_movements INSERT company_id,job_id,kind,location_id,movement_id,quantity,source_correction_id,source_mutation_id,stock_item_id,submission_id,worker_id",
    ]);
    expect(await readable("ledger_worker")).toEqual(["asset_usage", "stock_items", "stock_levels", "stock_movements"]);
    expect(await readable("ledger_runtime")).toEqual([]);
    expect(await lines("SELECT has_schema_privilege('ledger_runtime', 'inventory', 'USAGE')::text AS line")).toEqual(["false"]);
  });

  it("revokes every function from the public, with invoker's rights and a fixed search path", async () => {
    const found = await lines(
      `SELECT p.prosecdef::text || ' ' || has_function_privilege('public', p.oid, 'EXECUTE')::text || ' '
              || array_to_string(p.proconfig, ',') AS line
         FROM pg_proc p WHERE p.pronamespace = 'inventory'::regnamespace`,
    );
    expect(found).toHaveLength(22);
    expect(new Set(found)).toEqual(new Set(["false false search_path=pg_catalog"]));
  });
});

describe("levels change only through a movement (§3.8)", () => {
  it("refuses a direct write by the app, the worker and the owner", async () => {
    const w = await world();
    expect(await transaction(receipt(w))).toBe("accepted");
    const update: Statement = ["UPDATE inventory.stock_levels SET quantity_available = 99 WHERE company_id = $1", [w.companyId]];
    const add = insert("stock_levels", {
      company_id: w.companyId, stock_item_id: w.itemId, location_id: w.vanId, quantity_available: "1", updated_at: new Date(),
    });
    for (const pool of [pools.app, pools.worker, pools.owner]) {
      expect(await transaction([update], pool)).toBe("42501 stock_levels_from_movements_only");
      expect(await transaction([add], pool)).toBe("42501 stock_levels_from_movements_only");
    }
    expect(await level(w)).toBe("5.000");
  });

  it("sums receipts and transfers written by the app", async () => {
    const w = await world();
    const transferId = randomUUID();
    expect(await transaction(receipt(w), pools.app)).toBe("accepted");
    expect(await transaction([leg(w, transferId, true), leg(w, transferId, false)], pools.app)).toBe("accepted");
    expect([await level(w), await level(w, w.vanId)]).toEqual(["4.000", "1.000"]);
    expect(await wrongLevels()).toEqual([]);
  });

  it("applies the worker's usage once, below zero too, whatever is redelivered, and keeps the kinds apart", async () => {
    const w = await world();
    const jobId = await seedJob(w);
    const made = await seedUsageRecord(
      pools.owner,
      { companyId: w.companyId, jobId },
      { itemId: w.itemId, locationId: w.depotId, quantity: "3" },
    );
    const usage = {
      company_id: w.companyId, movement_id: randomUUID(), kind: "usage", stock_item_id: w.itemId, location_id: w.depotId,
      quantity: "-3", job_id: jobId, worker_id: w.userId, submission_id: made.submissionId,
      source_mutation_id: made.recordId,
    };
    const [sql, values] = insert("stock_movements", usage);
    const again: Statement = [`${sql} ON CONFLICT DO NOTHING`, values];
    expect(await transaction([again], pools.worker)).toBe("accepted");
    expect(await transaction([again], pools.worker)).toBe("accepted");
    expect(await level(w)).toBe("-3.000");
    // The app has no grant on the usage columns; the worker none on a person's.
    expect(await transaction([insert("stock_movements", { ...usage, movement_id: randomUUID() })], pools.app)).toBe("42501");
    expect(await transaction([movement(w)], pools.worker)).toBe("42501");
    const bare = {
      company_id: w.companyId, movement_id: randomUUID(), stock_item_id: w.itemId, location_id: w.depotId,
    };
    const asWorker = (kind: string, quantity: string) =>
      transaction([insert("stock_movements", { ...bare, kind, quantity })], pools.worker);
    expect(await asWorker("replenishment", "1")).toBe("23514 stock_movements_usage_check");
    expect(await asWorker("writeoff", "-1")).toMatch(/^23514 stock_movements_(usage|note)_check$/);
    expect(await transaction(receipt(w, { kind: "usage", quantity: "-1" }), pools.app)).toBe("23514 stock_movements_usage_check");
    expect(await wrongLevels()).toEqual([]);
  });
});

describe("the movement rules (§3.10)", () => {
  it("refuses a lone leg, two items, one place and quantities that do not cancel", async () => {
    const w = await world();
    const other = { ...w, itemId: randomUUID() };
    expect(await transaction([item(other), itemCost(other)])).toBe("accepted");
    const refused = "42501 stock_movements_transfer_pair";
    const lone = randomUUID();
    expect(await transaction([leg(w, lone, true)])).toBe(refused);
    const items = randomUUID();
    expect(await transaction([leg(w, items, true), leg(w, items, false, { stock_item_id: other.itemId })])).toBe(refused);
    const place = randomUUID();
    expect(await transaction([leg(w, place, true), leg(w, place, false, { location_id: w.depotId })])).toBe(refused);
    const sum = randomUUID();
    expect(await transaction([leg(w, sum, true), leg(w, sum, false, { quantity: "2" })])).toBe(refused);
    expect(await level(w)).toBeUndefined();
  });

  it("needs a cost for a receipt, one of this transaction, and for a new item", async () => {
    const w = await world();
    expect(await transaction([movement(w)])).toBe("42501 stock_movements_cost_present");
    const out = randomUUID();
    const transferId = randomUUID();
    expect(await transaction([leg(w, transferId, true, { movement_id: out }), leg(w, transferId, false), movementCost(w, out)])).toBe("42501 stock_movement_costs_insert_rule");
    const old = randomUUID();
    expect(await transaction(receipt(w, { movement_id: old }))).toBe("accepted");
    expect(await transaction([movementCost(w, old)])).toBe("42501 stock_movement_costs_insert_rule");
    expect(await transaction([item({ ...w, itemId: randomUUID() })])).toBe("42501 stock_items_cost_present");
  });

  it("keeps the signs, the kinds, the note of a write-off and both request columns", async () => {
    const w = await world();
    const bad = (change: Row) => transaction(receipt(w, change));
    expect(await bad({ quantity: "0" })).toBe("23514 stock_movements_sign_check");
    expect(await bad({ quantity: "-1" })).toBe("23514 stock_movements_sign_check");
    expect(await bad({ kind: "writeoff", quantity: "-1" })).toBe("23514 stock_movements_note_check");
    expect(await bad({ kind: "gift" })).toBe("23514 stock_movements_kind_check");
    // Only the worker names a correction record, and a correction has one.
    expect(await bad({ kind: "correction" })).toBe("23514 stock_movements_correction_check");
    expect(await bad({ transfer_id: randomUUID() })).toBe("23514 stock_movements_transfer_check");
    expect(await bad({ requested_by: w.userId })).toBe("23514 stock_movements_request_check");
    expect(await bad({ recorded_by: null })).toBe("23514 stock_movements_usage_check");
  });
});

describe("a movement of correction (§4.16)", () => {
  it("has its correction, job, worker and submission, either sign, and no person, mutation or note", async () => {
    const w = await world();
    const jobId = await seedJob(w);
    const correction = (change: Row = {}) =>
      transaction([
        movement(w, {
          kind: "correction", quantity: "1", recorded_by: null, job_id: jobId, worker_id: w.userId,
          submission_id: randomUUID(), source_correction_id: randomUUID(), ...change,
        }),
      ]);
    // Everything else holds, so only the key to the correction record is left to refuse it.
    const unknown = "23503 stock_movements_source_correction_id_fkey";
    expect(await correction()).toBe(unknown);
    expect(await correction({ quantity: "-1" })).toBe(unknown);
    expect(await correction({ quantity: "0" })).toBe("23514 stock_movements_sign_check");
    expect(await correction({ note: "A note" })).toBe("23514 stock_movements_note_check");
    expect(await correction({ recorded_by: w.userId })).toBe("23514 stock_movements_usage_check");
    expect(await correction({ source_mutation_id: randomUUID() })).toBe("23514 stock_movements_usage_check");
    for (const column of ["job_id", "worker_id", "submission_id"]) {
      expect([column, await correction({ [column]: null })]).toEqual([column, "23514 stock_movements_usage_check"]);
    }
    expect(await correction({ kind: "usage", quantity: "-1", source_mutation_id: randomUUID() })).toBe(
      "23514 stock_movements_correction_check",
    );
  });
});

describe("rows that never change and are never removed (D-05)", () => {
  it("refuses delete and truncate to every role", async () => {
    const w = await world();
    expect(await transaction(receipt(w))).toBe("accepted");
    expect(await transaction([writeOffRequest(w, randomUUID())])).toBe("accepted");
    for (const table of TABLES) {
      for (const pool of [pools.app, pools.worker]) {
        expect(await transaction([[`DELETE FROM inventory.${table}`]], pool)).toBe("42501");
        expect(await transaction([[`TRUNCATE inventory.${table} CASCADE`]], pool)).toBe("42501");
      }
      expect(await transaction([[`DELETE FROM inventory.${table} WHERE company_id = $1`, [w.companyId]]])).toBe(`42501 ${table}_no_delete`);
      expect(await transaction([[`TRUNCATE inventory.${table} CASCADE`]])).toMatch(/^42501 \w+_no_truncate$/);
    }
    for (const table of ["stock_item_costs", "stock_movements", "stock_movement_costs"]) {
      const update: Statement = [`UPDATE inventory.${table} SET company_id = company_id WHERE company_id = $1`, [w.companyId]];
      expect(await transaction([update], pools.app)).toBe("42501");
      expect(await transaction([update])).toBe(`42501 ${table}_no_update`);
    }
  });

  it("keeps an item's unit and its discontinuing, and a location's type and site", async () => {
    const w = await world();
    const set = (what: string): Statement => [`UPDATE inventory.stock_items SET ${what} WHERE company_id = $1`, [w.companyId]];
    expect(await transaction([set("unit = 'kg'")])).toBe("42501 stock_items_enforce_rules");
    expect(await transaction([set("status = 'discontinued', discontinued_at = now(), discontinued_by = created_by")])).toBe("accepted");
    expect(await transaction([set("status = 'active', discontinued_at = NULL, discontinued_by = NULL")])).toBe("42501 stock_items_enforce_rules");
    expect(
      await transaction([["UPDATE inventory.stock_locations SET location_type = 'depot' WHERE company_id = $1 AND location_id = $2", [w.companyId, w.vanId]]]),
    ).toBe("42501 stock_locations_enforce_rules");
  });

  it("asks that a company with a depot has one default at commit", async () => {
    const w = await world();
    const clear: Statement = ["UPDATE inventory.stock_locations SET is_default = false WHERE company_id = $1", [w.companyId]];
    const set: Statement = ["UPDATE inventory.stock_locations SET is_default = true WHERE company_id = $1 AND location_id = $2", [w.companyId, w.depotId]];
    expect(await transaction([clear])).toBe("42501 stock_locations_default_kept");
    expect(await transaction([clear, set])).toBe("accepted");
    expect(await transaction([location(w, randomUUID(), { is_default: true })])).toBe("23505 stock_locations_default_key");
  });
});

describe("write-off requests (§3.14)", () => {
  it("has its write-off exactly when approved, and never changes once decided", async () => {
    const w = await world();
    expect(await transaction(receipt(w))).toBe("accepted");
    const requestId = randomUUID();
    expect(await transaction([writeOffRequest(w, requestId)], pools.app)).toBe("accepted");
    expect(await transaction([approve(w, requestId)], pools.app)).toBe("42501 write_off_movement_paired");
    const off = receipt(w, {
      kind: "writeoff", quantity: "-2", note: "gone", write_off_request_id: requestId, requested_by: w.userId,
    });
    expect(await transaction(off, pools.app)).toBe("42501 write_off_movement_paired");
    // Recorded by someone other than who decides.
    const second = randomUUID();
    await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Bo')", [w.companyId, second]);
    expect(await transaction([...off, approve({ ...w, userId: second }, requestId)], pools.app)).toBe("42501 write_off_movement_paired");
    expect(await transaction([...off, approve(w, requestId)], pools.app)).toBe("accepted");
    expect(await transaction([["UPDATE inventory.write_off_requests SET decision_note = 'x' WHERE company_id = $1", [w.companyId]]])).toBe("42501 write_off_requests_enforce_rules");
    const born = writeOffRequest(w, randomUUID(), { status: "approved", decided_by: w.userId, decided_at: new Date() });
    expect(await transaction([born])).toBe("42501 write_off_movement_paired");
    expect(await level(w)).toBe("3.000");
  });

  it("checks a decision and holds one waiting request of a person for the same goods", async () => {
    const w = await world();
    expect(await transaction([writeOffRequest(w, randomUUID())])).toBe("accepted");
    expect(await transaction([writeOffRequest(w, randomUUID())])).toBe("23505 write_off_requests_pending_key");
    const check = "23514 write_off_requests_decision_check";
    const decided = { decided_by: w.userId, decided_at: new Date() };
    expect(await transaction([writeOffRequest(w, randomUUID(), { status: "declined", ...decided })])).toBe(check);
    expect(await transaction([writeOffRequest(w, randomUUID(), { status: "withdrawn", ...decided, decision_note: "x" })])).toBe(check);
    expect(await transaction([writeOffRequest(w, randomUUID(), { status: "declined" })])).toBe(check);
  });
});

describe("the keys hold the company (invariant 24)", () => {
  it("refuses another company's item, location and person, and an unknown site, by name", async () => {
    const [a, b] = [await world(), await world()];
    expect(await transaction(receipt(a, { stock_item_id: b.itemId }))).toBe("23503 stock_movements_stock_item_id_fkey");
    expect(await transaction(receipt(a, { location_id: b.depotId }))).toBe("23503 stock_movements_location_id_fkey");
    expect(await transaction(receipt(a, { recorded_by: b.userId }))).toBe("23503 stock_movements_recorded_by_fkey");
    expect(await transaction([location(a, randomUUID(), { location_type: "site", site_id: randomUUID() })])).toBe("23503 stock_locations_site_id_fkey");
  });
});
