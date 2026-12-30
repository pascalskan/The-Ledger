import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The asset tables' constraints and triggers (Phase 4a spec §3.5 to §3.10, §3.14), tried as the app,
// the worker and the owner. The grants are pinned in `schema.db.test.ts`.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

type Pool = TestPools["app"];
type Row = Record<string, unknown>;
type Statement = readonly [sql: string, values?: unknown[]];

async function rows<T = Row>(sql: string, values: unknown[] = [], pool: Pool = pools.owner): Promise<T[]> {
  return pool.withClient(async (client) => (await client.query(sql, values.length === 0 ? undefined : values)).rows as T[]);
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  const text = value instanceof Date ? value.toISOString() : String(value);
  return `'${text.replaceAll("'", "''")}'`;
}

/** One transaction: "accepted", or the SQLSTATE and constraint that refused. */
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

const insert = (table: string, row: Row): Statement => [
  `INSERT INTO inventory.${table} (${Object.keys(row).join(", ")})
   VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`,
  Object.values(row),
];

const update = (table: string, set: string, w: World, extra = ""): Statement => [
  `UPDATE inventory.${table} SET ${set} WHERE company_id = $1${extra}`,
  [w.companyId],
];

interface World {
  companyId: string;
  userId: string;
  workerId: string;
  assetId: string;
  rateId: string;
}

const asset = (w: World, change: Row = {}): Statement =>
  insert("assets", {
    company_id: w.companyId, asset_id: w.assetId, name: "Mower", asset_type: "horticultural_equipment",
    created_by: w.userId, ...change,
  });
const rate = (w: World, change: Row = {}): Statement =>
  insert("asset_rates", {
    company_id: w.companyId, rate_id: w.rateId, asset_id: w.assetId, cost_model: "per_hour", cost_rate: "3.50",
    currency: "GBP", set_by: w.userId, ...change,
  });
const purchase = (w: World, id: string, change: Row = {}): Statement =>
  insert("asset_purchase_costs", {
    company_id: w.companyId, purchase_cost_id: id, asset_id: w.assetId, purchase_cost: "900.00", currency: "GBP",
    set_by: w.userId, ...change,
  });
const assignment = (w: World, assignmentId: string, change: Row = {}): Statement =>
  insert("asset_assignments", {
    company_id: w.companyId, assignment_id: assignmentId, asset_id: w.assetId, target_type: "worker",
    worker_id: w.workerId, assigned_by: w.userId, ...change,
  });
const maintenance = (w: World, maintenanceId: string, change: Row = {}): Statement =>
  insert("asset_maintenance", {
    company_id: w.companyId, maintenance_id: maintenanceId, asset_id: w.assetId, started_by: w.userId, ...change,
  });
const status = (w: World, value: string): Statement =>
  update("assets", `status = '${value}'`, w, ` AND asset_id = '${w.assetId}'`);
const end = (w: World): Statement =>
  update("asset_assignments", `ended_at = now(), ended_by = '${w.userId}', end_reason = 'returned'`, w, " AND ended_at IS NULL");

/** A company with two people and one asset with its rate. */
async function world(): Promise<World> {
  const [companyId, userId, workerId, assetId, rateId] = Array.from({ length: 5 }, () => randomUUID()) as [
    string, string, string, string, string,
  ];
  await seedCompanies(pools.owner, companyId);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada'), ($1, $3, 'Bo')", [
    companyId, userId, workerId,
  ]);
  const w = { companyId, userId, workerId, assetId, rateId };
  expect(await transaction([asset(w), rate(w)])).toBe("accepted");
  return w;
}

const request = (w: World, requestId: string, change: Row = {}): Statement =>
  insert("asset_requests", {
    company_id: w.companyId, request_id: requestId, kind: "rate", asset_id: w.assetId, cost_model: "per_use",
    cost_rate: "5.00", currency: "GBP", against_rate_id: w.rateId, requested_by: w.workerId, ...change,
  });
const approve = (w: World, requestId: string, rateId: string): Statement =>
  update(
    "asset_requests",
    `status = 'approved', decided_by = '${w.userId}', decided_at = now(), rate_id = '${rateId}'`,
    w,
    ` AND request_id = '${requestId}'`,
  );

describe("an asset and its rate (§3.5, §3.10)", () => {
  it("is never committed without a rate, and keeps its checks", async () => {
    const w = await world();
    const other = { ...w, assetId: randomUUID(), rateId: randomUUID() };
    expect(await transaction([asset(other)], pools.app)).toBe("42501 assets_rate_present");
    expect(await transaction([asset(other, { asset_type: "other" }), rate(other)])).toBe("23514 assets_description_check");
    expect(await transaction([asset(other, { asset_type: "boat" }), rate(other)])).toBe("23514 assets_type_check");
    expect(await transaction([asset(other, { serial_number: " x" }), rate(other)])).toBe("23514 assets_serial_check");
    expect(await transaction([status(w, "lost")])).toBe("23514 assets_status_check");
    expect(await transaction([status(w, "retired")])).toBe("23514 assets_retired_check");
    expect(await transaction([rate(w, { rate_id: randomUUID(), cost_model: "per_day" })])).toBe("23514 asset_rates_model_check");
    expect(await transaction([rate(w, { rate_id: randomUUID(), cost_rate: "-1" })])).toBe("23514 asset_rates_rate_check");
  });

  it("never changes once retired, the owner's update included (invariant 32)", async () => {
    const w = await world();
    const retire = update("assets", `status = 'retired', retired_at = now(), retired_by = '${w.userId}'`, w);
    expect(await transaction([retire], pools.app)).toBe("accepted");
    expect(await transaction([update("assets", "name = 'x'", w)], pools.app)).toBe("42501 assets_enforce_rules");
    expect(await transaction([update("assets", "status = 'available', retired_at = NULL, retired_by = NULL", w)])).toBe(
      "42501 assets_enforce_rules",
    );
    expect(await transaction([assignment(w, randomUUID())], pools.app)).toBe("42501 asset_assignments_insert_rule");
  });
});

describe("status, assignments and maintenance (§3.6 to §3.10)", () => {
  it("keeps one open assignment and a status that matches its open rows", async () => {
    const w = await world();
    const paired = "42501 assets_status_pairing";
    const first = randomUUID();
    expect(await transaction([status(w, "assigned")], pools.app)).toBe(paired);
    expect(await transaction([assignment(w, first)], pools.app)).toBe(paired);
    expect(await transaction([assignment(w, first), status(w, "assigned")], pools.app)).toBe("accepted");
    expect(await transaction([assignment(w, randomUUID())], pools.app)).toBe("23505 asset_assignments_open_key");
    expect(await transaction([end(w)], pools.app)).toBe(paired);
    expect(await transaction([status(w, "maintenance")], pools.app)).toBe(paired);
    expect(await transaction([end(w), status(w, "available")], pools.app)).toBe("accepted");
    expect(await transaction([update("asset_assignments", "end_reason = 'moved'", w)], pools.app)).toBe(
      "42501 asset_assignments_enforce_rules",
    );

    const record = randomUUID();
    expect(await transaction([maintenance(w, record)], pools.app)).toBe(paired);
    expect(await transaction([maintenance(w, record, { ended_assignment_id: first }), status(w, "maintenance")], pools.app)).toBe(
      "accepted",
    );
    expect(await transaction([assignment(w, randomUUID())])).toBe("42501 asset_assignments_insert_rule");
    expect(await transaction([maintenance(w, randomUUID())])).toBe("23505 asset_maintenance_open_key");
    const complete = update("asset_maintenance", `completed_at = now(), completed_by = '${w.userId}'`, w);
    expect(await transaction([complete], pools.app)).toBe(paired);
    expect(await transaction([complete, status(w, "available")], pools.app)).toBe("accepted");
    expect(await transaction([update("asset_maintenance", "completion_notes = 'x'", w)])).toBe(
      "42501 asset_maintenance_enforce_rules",
    );
  });

  it("names exactly one target, ends in full, and ends maintenance only with its own asset's assignment", async () => {
    const w = await world();
    const two = assignment(w, randomUUID(), { site_id: randomUUID() });
    expect(await transaction([two])).toBe("23514 asset_assignments_target_check");
    expect(await transaction([assignment(w, randomUUID(), { target_type: "job" })])).toBe("23514 asset_assignments_target_check");
    expect(await transaction([assignment(w, randomUUID(), { ended_at: new Date() })])).toBe("23514 asset_assignments_ended_check");
    const other = { ...w, assetId: randomUUID(), rateId: randomUUID() };
    const theirs = randomUUID();
    expect(await transaction([asset(other), rate(other)])).toBe("accepted");
    expect(await transaction([assignment(other, theirs), status(other, "assigned")])).toBe("accepted");
    expect(await transaction([maintenance(w, randomUUID(), { ended_assignment_id: theirs }), status(w, "maintenance")])).toBe(
      "23503 asset_maintenance_ended_assignment_id_fkey",
    );
  });
});

describe("asset requests (§3.14)", () => {
  it("holds the columns of its kind and no others", async () => {
    const w = await world();
    const fields = "23514 asset_requests_fields_check";
    expect(await transaction([request(w, randomUUID(), { name: "x" })])).toBe(fields);
    expect(await transaction([request(w, randomUUID(), { against_rate_id: null })])).toBe(fields);
    expect(await transaction([request(w, randomUUID(), { kind: "purchase_cost" })])).toBe(fields);
    expect(
      await transaction([request(w, randomUUID(), { kind: "new_asset", asset_id: null, against_rate_id: null })]),
    ).toBe(fields);
    expect(await transaction([request(w, randomUUID())], pools.app)).toBe("accepted");
    expect(await transaction([request(w, randomUUID())], pools.app)).toBe("23505 asset_requests_pending_key");
  });

  it("is approved only with the row it asked, set by whoever decided, and then never changes", async () => {
    const w = await world();
    const requestId = randomUUID();
    expect(await transaction([request(w, requestId)], pools.app)).toBe("accepted");
    const paired = "42501 asset_request_paired";
    const added = (change: Row) => {
      const id = randomUUID();
      return transaction([rate(w, { rate_id: id, cost_model: "per_use", cost_rate: "5.00", ...change }), approve(w, requestId, id)], pools.app);
    };
    expect(await added({ cost_rate: "6.00" })).toBe(paired);
    expect(await added({ cost_model: "per_hour" })).toBe(paired);
    expect(await added({ set_by: w.workerId })).toBe(paired);
    // Another asset's row.
    const other = { ...w, assetId: randomUUID(), rateId: randomUUID() };
    expect(await transaction([asset(other), rate(other)])).toBe("accepted");
    expect(await transaction([approve(w, requestId, other.rateId)])).toBe("23503 asset_requests_rate_id_fkey");
    // Approved with no row at all, and an approved row that would hold no asset.
    const bare = update("asset_requests", `status = 'approved', decided_by = '${w.userId}', decided_at = now()`, w);
    expect(await transaction([bare])).toBe("23514 asset_requests_result_check");
    expect(await transaction([update("asset_requests", "cost_rate = 9", w)])).toBe("42501 asset_requests_enforce_rules");
    expect(await transaction([update("asset_requests", "asset_id = NULL", w)])).toBe("42501 asset_requests_enforce_rules");
    expect(await added({})).toBe("accepted");
    expect(await transaction([update("asset_requests", "decision_note = 'x'", w)])).toBe("42501 asset_requests_enforce_rules");
  });

  it("checks the purchase cost an approval links, and a decision", async () => {
    const w = await world();
    const requestId = randomUUID();
    const asked = request(w, requestId, {
      kind: "purchase_cost", cost_model: null, cost_rate: null, against_rate_id: null, purchase_cost: "900.00",
    });
    expect(await transaction([asked], pools.app)).toBe("accepted");
    const approval = (change: Row) => {
      const id = randomUUID();
      return transaction([
        purchase(w, id, change),
        update("asset_requests", `status = 'approved', decided_by = '${w.userId}', decided_at = now(), purchase_cost_id = '${id}'`, w),
      ], pools.app);
    };
    expect(await approval({ purchase_cost: "901.00" })).toBe("42501 asset_request_paired");
    expect(await approval({ set_by: w.workerId })).toBe("42501 asset_request_paired");
    const decided = `decided_by = '${w.userId}', decided_at = now()`;
    expect(await transaction([update("asset_requests", `status = 'declined', ${decided}`, w)])).toBe("23514 asset_requests_decision_check");
    expect(await transaction([update("asset_requests", `status = 'withdrawn', ${decided}`, w)])).toBe("23514 asset_requests_decision_check");
    expect(await approval({})).toBe("accepted");
  });
});

describe("rows that are only added to, and never removed (D-05)", () => {
  it("refuses update, delete and truncate", async () => {
    const w = await world();
    const jobless = randomUUID();
    expect(await transaction([purchase(w, jobless)], pools.app)).toBe("accepted");
    for (const table of ["asset_rates", "asset_purchase_costs"]) {
      const change = update(table, "company_id = company_id", w);
      expect(await transaction([change], pools.app)).toBe("42501");
      expect(await transaction([change])).toBe(`42501 ${table}_no_update`);
    }
    for (const table of ["assets", "asset_rates", "asset_purchase_costs"]) {
      expect(await transaction([[`DELETE FROM inventory.${table} WHERE company_id = $1`, [w.companyId]]])).toBe(
        `42501 ${table}_no_delete`,
      );
    }
    for (const table of ["assets", "asset_rates", "asset_purchase_costs", "asset_assignments", "asset_maintenance", "asset_usage", "asset_requests"]) {
      expect(await transaction([[`DELETE FROM inventory.${table}`]], pools.app)).toBe("42501");
      expect(await transaction([[`TRUNCATE inventory.${table} CASCADE`]])).toMatch(/^42501 \w+_no_truncate$/);
    }
  });

  it("refuses another company's asset, place and person by name", async () => {
    const [a, b] = [await world(), await world()];
    expect(await transaction([rate(a, { rate_id: randomUUID(), asset_id: b.assetId })])).toBe("23503 asset_rates_asset_id_fkey");
    expect(await transaction([assignment(a, randomUUID(), { worker_id: b.workerId }), status(a, "assigned")])).toBe(
      "23503 asset_assignments_worker_id_fkey",
    );
    expect(await transaction([update("assets", `location_id = '${randomUUID()}'`, a)])).toBe("23503 assets_location_id_fkey");
  });
});
