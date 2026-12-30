/**
 * Phase 4a gate, part 4a.1: what the schema holds (spec PHASE-4a-inventory-asset.md 9.2: G4a-01 to 05, 67, 69).
 * Every list below is typed from section 3, not read from the migrations. Parts 4a.2 to 4a.4 add their tables to
 * `TABLES`; until the last part a list is "these, at least".
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { approvedFor } from '../../support/phase4a/approved.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { scene, setSitePm, type Scene } from '../../support/phase4a/app.ts';
import { asRuntime, atEnd, broke, byGrant, byTrigger, trial } from '../../support/phase4a/db.ts';
import { committed, insert, inventoryTables, seedItem, seedLocation, seedMovement, seedRequest, seedAsset, snapshot } from '../../support/phase4a/seeds.ts';

let h: Harness;
let s: Scene;
/** One row in every table, so that a refusal has a row to refuse. */
let made: { item: string; depot: string; movement: string; request: string; asset: string; free: string; freeRate: string };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await scene(h);
  const item = await seedItem(h, s);
  const depot = await seedLocation(h, s, 'depot', { isDefault: true });
  const movement = await seedMovement(h, s, { itemId: item, locationId: depot, quantity: '5' });
  const request = await seedRequest(h, s, { itemId: item, locationId: depot, by: s.pm1.userId });
  const held = await seedAsset(h, s, { target: { jobId: s.j1 }, purchaseCost: '100.00' });
  const broken = await seedAsset(h, s, { status: 'maintenance' });
  const free = await seedAsset(h, s);
  const reported = {
    company_id: s.companyId, equipment_record_id: randomUUID(), asset_id: held.assetId, job_id: s.j1, worker_id: s.worker1.userId,
    submission_id: randomUUID(), duration_minutes: 30,
  };
  await approvedFor(h, reported);
  await insert(h, 'inventory.asset_usage', reported);
  await insert(h, 'inventory.asset_requests', {
    company_id: s.companyId, request_id: randomUUID(), kind: 'rate', asset_id: broken.assetId, cost_model: 'per_hour', cost_rate: '2',
    currency: 'GBP', against_rate_id: broken.rateId, requested_by: s.pm1.userId,
  });
  made = { item, depot, movement, request, asset: held.assetId, free: free.assetId, freeRate: free.rateId };
});
afterAll(async () => {
  await h?.close();
});

// name, type, nullable ("?"). `company_id` is on every table (3.1).
const TABLES: Record<string, string> = {
  stock_items: 'company_id:uuid stock_item_id:uuid name:text sku:text? category:text description:text? unit:text reorder_threshold:integer? status:text discontinued_at:timestamptz? discontinued_by:uuid? created_by:uuid created_at:timestamptz updated_at:timestamptz',
  stock_item_costs: 'company_id:uuid cost_id:uuid stock_item_id:uuid unit_cost:numeric(12,4) currency:text set_by:uuid set_at:timestamptz',
  stock_locations: 'company_id:uuid location_id:uuid location_type:text name:text site_id:uuid? holder_worker_id:uuid? is_default:boolean status:text created_by:uuid created_at:timestamptz updated_at:timestamptz',
  stock_levels: 'company_id:uuid level_id:uuid stock_item_id:uuid location_id:uuid quantity_available:numeric(24,3) updated_at:timestamptz',
  stock_movements: 'company_id:uuid movement_id:uuid kind:text stock_item_id:uuid location_id:uuid quantity:numeric(12,3) transfer_id:uuid? job_id:uuid? worker_id:uuid? submission_id:uuid? source_mutation_id:uuid? note:text? recorded_by:uuid? write_off_request_id:uuid? requested_by:uuid? recorded_at:timestamptz created_xact:xid8',
  stock_movement_costs: 'company_id:uuid movement_id:uuid unit_cost:numeric(12,4) currency:text',
  write_off_requests: 'company_id:uuid request_id:uuid stock_item_id:uuid location_id:uuid quantity:numeric(12,3) reason:text requested_by:uuid requested_at:timestamptz status:text decided_by:uuid? decided_at:timestamptz? decision_note:text?',
  assets: 'company_id:uuid asset_id:uuid name:text asset_type:text description:text? serial_number:text? purchase_date:date? location_id:uuid? status:text retired_at:timestamptz? retired_by:uuid? created_by:uuid created_at:timestamptz updated_at:timestamptz',
  asset_rates: 'company_id:uuid rate_id:uuid asset_id:uuid cost_model:text cost_rate:numeric(10,2) currency:text set_by:uuid set_at:timestamptz',
  asset_purchase_costs: 'company_id:uuid purchase_cost_id:uuid asset_id:uuid purchase_cost:numeric(12,2) currency:text set_by:uuid set_at:timestamptz',
  asset_assignments: 'company_id:uuid assignment_id:uuid asset_id:uuid target_type:text job_id:uuid? worker_id:uuid? site_id:uuid? assigned_by:uuid assigned_at:timestamptz ended_at:timestamptz? ended_by:uuid? end_reason:text?',
  asset_maintenance: 'company_id:uuid maintenance_id:uuid asset_id:uuid started_at:timestamptz started_by:uuid ended_assignment_id:uuid? notes:text? completed_at:timestamptz? completed_by:uuid? completion_notes:text?',
  asset_usage: 'company_id:uuid equipment_record_id:uuid asset_id:uuid job_id:uuid worker_id:uuid submission_id:uuid duration_minutes:bigint recorded_at:timestamptz',
  asset_requests: 'company_id:uuid request_id:uuid kind:text new_asset_id:uuid? asset_id:uuid? name:text? asset_type:text? description:text? serial_number:text? purchase_date:date? location_id:uuid? cost_model:text? cost_rate:numeric(10,2)? purchase_cost:numeric(12,2)? currency:text against_rate_id:uuid? against_purchase_cost_id:uuid? requested_by:uuid requested_at:timestamptz status:text decided_by:uuid? decided_at:timestamptz? decision_note:text? rate_id:uuid? purchase_cost_id:uuid?',
};
const NAMES = Object.keys(TABLES);
/** Phase 5 part 5.4 adds a column to the movements, with its grant: the list here is 4a's, the Phase 5 gate's is final. */
const of4a = (table: string, column: string) => table !== 'stock_movements' || TABLES[table]!.split(' ').some((c) => c.startsWith(`${column}:`));
/** The only tables that may hold money (3.1 item 4). */
const MONEY_TABLES = ['stock_item_costs', 'stock_movement_costs', 'asset_rates', 'asset_purchase_costs', 'asset_requests'];

describe('G4a-01 the columns of `inventory`', () => {
  it('G4a-01: every column of the part’s tables, its type and whether it may be empty, are those of section 3', async () => {
    const found = await h.ownerQuery<{ table: string; column: string; type: string; nullable: boolean }>(
      `SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'inventory' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`,
    );
    const short = (t: string) => t.replace('timestamp with time zone', 'timestamptz');
    for (const table of NAMES) {
      const have = found.rows.filter((r) => r.table === table && of4a(table, r.column)).map((r) => `${r.column}:${short(r.type)}${r.nullable ? '?' : ''}`);
      expect.soft(have.sort(), table).toEqual(TABLES[table]!.split(' ').sort());
    }
    const moneyElsewhere = found.rows
      .filter((r) => !MONEY_TABLES.includes(r.table) && /cost|rate|price|currency|amount|value/.test(r.column))
      .map((r) => `${r.table}.${r.column}`);
    expect(moneyElsewhere).toEqual([]);
  });
});

const words = (s: string) => s.split(' ').filter((w) => w !== '');
const APP_INSERT: Record<string, string> = {
  stock_items: 'company_id stock_item_id name sku category description unit reorder_threshold created_by',
  stock_item_costs: 'company_id cost_id stock_item_id unit_cost currency set_by',
  stock_locations: 'company_id location_id location_type name site_id holder_worker_id is_default created_by',
  stock_levels: 'company_id stock_item_id location_id quantity_available updated_at',
  stock_movements: 'company_id movement_id kind stock_item_id location_id quantity transfer_id note recorded_by write_off_request_id requested_by',
  stock_movement_costs: 'company_id movement_id unit_cost currency',
  write_off_requests: 'company_id request_id stock_item_id location_id quantity reason requested_by',
  assets: 'company_id asset_id name asset_type description serial_number purchase_date location_id created_by',
  asset_rates: 'company_id rate_id asset_id cost_model cost_rate currency set_by',
  asset_purchase_costs: 'company_id purchase_cost_id asset_id purchase_cost currency set_by',
  asset_assignments: 'company_id assignment_id asset_id target_type job_id worker_id site_id assigned_by',
  asset_maintenance: 'company_id maintenance_id asset_id started_by ended_assignment_id notes',
  asset_usage: '',
  asset_requests: 'company_id request_id kind new_asset_id asset_id name asset_type description serial_number purchase_date location_id cost_model cost_rate purchase_cost currency against_rate_id against_purchase_cost_id requested_by',
};
const APP_UPDATE: Record<string, string> = {
  stock_items: 'name sku category description reorder_threshold status discontinued_at discontinued_by updated_at',
  stock_item_costs: '',
  stock_locations: 'name holder_worker_id is_default status updated_at',
  stock_levels: 'quantity_available updated_at',
  stock_movements: '',
  stock_movement_costs: '',
  write_off_requests: 'status decided_by decided_at decision_note',
  assets: 'name asset_type description serial_number purchase_date location_id status retired_at retired_by updated_at',
  asset_rates: '',
  asset_purchase_costs: '',
  asset_assignments: 'ended_at ended_by end_reason',
  asset_maintenance: 'completed_at completed_by completion_notes',
  asset_usage: '',
  asset_requests: 'status asset_id rate_id purchase_cost_id decided_by decided_at decision_note',
};
/** 3.9: everything `ledger_worker` has, and nothing else. */
const WORKER: Record<string, { select?: true; insert?: string; update?: string }> = {
  stock_items: { select: true },
  stock_levels: { select: true, insert: APP_INSERT.stock_levels!, update: APP_UPDATE.stock_levels! },
  stock_movements: { select: true, insert: 'company_id movement_id kind stock_item_id location_id quantity job_id worker_id submission_id source_mutation_id' },
  asset_usage: { select: true, insert: 'company_id equipment_record_id asset_id job_id worker_id submission_id duration_minutes' },
};
const COST_AND_REQUEST_TABLES = ['stock_item_costs', 'stock_movement_costs', 'write_off_requests', 'asset_rates', 'asset_purchase_costs', 'asset_requests'];

async function privileges(role: string, table: string) {
  const found = await h.ownerQuery<{ column: string; s: boolean; i: boolean; u: boolean }>(
    `SELECT a.attname AS column,
            has_column_privilege($1, c.oid, a.attnum, 'SELECT') AS s,
            has_column_privilege($1, c.oid, a.attnum, 'INSERT') AS i,
            has_column_privilege($1, c.oid, a.attnum, 'UPDATE') AS u
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'inventory' AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname`,
    [role, table],
  );
  const whole = await h.ownerQuery<{ d: boolean; t: boolean }>(
    `SELECT has_table_privilege($1, $2, 'DELETE') AS d, has_table_privilege($1, $2, 'TRUNCATE') AS t`, [role, `inventory.${table}`],
  );
  return { columns: found.rows.filter((r) => of4a(table, r.column)), ...whole.rows[0]! };
}
const granted = (rows: Array<Record<string, unknown>>, key: 's' | 'i' | 'u') => rows.filter((r) => r[key]).map((r) => r.column as string);

describe('G4a-01 the codes of section 3', () => {
  it('G4a-01: `assets` takes the seven asset types of ASSET_DOMAIN and no other', async () => {
    const codes = ['cleaning_machine', 'power_tool', 'horticultural_machine', 'safety_equipment', 'security_equipment', 'measurement_equipment', 'other'];
    const refusedCodes: string[] = [];
    for (const code of [...codes, 'vehicle']) {
      const tried = await trial(h, async (c) => {
        await c.query('ALTER TABLE inventory.assets DISABLE TRIGGER USER');
        await insert(c, 'inventory.assets', { company_id: s.companyId, asset_id: randomUUID(), name: 'n', asset_type: code, description: 'd', created_by: s.ceo.userId });
      });
      if (!tried.ok) refusedCodes.push(code);
    }
    expect(refusedCodes).toEqual(['vehicle']);
  });

  it('G4a-01: `stock_items` takes the eight categories of STOCK_DOMAIN and no other', async () => {
    const codes = [
      'cleaning_chemicals', 'cleaning_consumables', 'safety_consumables', 'maintenance_supplies', 'security_consumables',
      'horticultural_supplies', 'building_materials', 'other',
    ];
    const refusedCodes: string[] = [];
    for (const category of [...codes, 'vehicle_supplies']) {
      const tried = await trial(h, async (c) => {
        await c.query('ALTER TABLE inventory.stock_items DISABLE TRIGGER USER');
        await insert(c, 'inventory.stock_items', { company_id: s.companyId, stock_item_id: randomUUID(), name: 'n', category, unit: 'u', description: 'd', created_by: s.ceo.userId });
      });
      if (!tried.ok) refusedCodes.push(category);
    }
    expect(refusedCodes).toEqual(['vehicle_supplies']);
  });
});

describe('G4a-02 the grants of 3.9', () => {
  it.each(NAMES)('G4a-02: what each role holds on inventory.%s is exactly 3.9', async (table) => {
    const all = words(TABLES[table]!).map((c) => c.split(':')[0]!).sort();
    const app = await privileges('ledger_app', table);
    expect({ select: granted(app.columns, 's'), insert: granted(app.columns, 'i'), update: granted(app.columns, 'u'), del: app.d, truncate: app.t })
      .toEqual({ select: all, insert: words(APP_INSERT[table]!).sort(), update: words(APP_UPDATE[table]!).sort(), del: false, truncate: false });
    const worker = await privileges('ledger_worker', table);
    const w = WORKER[table] ?? {};
    expect({ select: granted(worker.columns, 's'), insert: granted(worker.columns, 'i'), update: granted(worker.columns, 'u'), del: worker.d, truncate: worker.t })
      .toEqual({ select: w.select ? all : [], insert: words(w.insert ?? '').sort(), update: words(w.update ?? '').sort(), del: false, truncate: false });
    const runtime = await privileges('ledger_runtime', table);
    expect([granted(runtime.columns, 's'), granted(runtime.columns, 'i'), granted(runtime.columns, 'u'), runtime.d, runtime.t]).toEqual([[], [], [], false, false]);
  });

  it('G4a-02: app and worker have USAGE on the schema, runtime does not', async () => {
    const found = await h.ownerQuery<{ app: boolean; worker: boolean; runtime: boolean }>(
      `SELECT has_schema_privilege('ledger_app', 'inventory', 'USAGE') AS app, has_schema_privilege('ledger_worker', 'inventory', 'USAGE') AS worker,
              has_schema_privilege('ledger_runtime', 'inventory', 'USAGE') AS runtime`,
    );
    expect(found.rows[0]).toEqual({ app: true, worker: true, runtime: false });
  });

  it('G4a-02: a withheld column is refused to the app and to the worker, and ledger_runtime reads nothing', async () => {
    for (const table of NAMES) {
      const all = words(TABLES[table]!).map((c) => c.split(':')[0]!);
      for (const [role, allowed] of [['ledger_app', words(APP_INSERT[table]!)], ['ledger_worker', words(WORKER[table]?.insert ?? '')]] as const) {
        const withheld = all.find((c) => !allowed.includes(c));
        if (withheld === undefined) continue;
        byGrant(await asRole(h, role, `INSERT INTO inventory.${table} (${withheld}) VALUES (DEFAULT)`), `${role} ${table}.${withheld}`);
      }
      byGrant(await asRuntime(h, `SELECT 1 FROM inventory.${table}`), `runtime ${table}`);
    }
    for (const table of COST_AND_REQUEST_TABLES) byGrant(await asRole(h, 'ledger_worker', `SELECT * FROM inventory.${table}`), `worker ${table}`);
  });
});

describe('G4a-03 nothing is deleted (D-05)', () => {
  it.each(NAMES)('G4a-03: DELETE and TRUNCATE of inventory.%s are refused to the app, the worker, the runtime role and the owner', async (table) => {
    const before = await snapshot(h, s.companyId);
    expect(before[table]!.length, 'a row for the triggers to refuse').toBeGreaterThan(0);
    for (const statement of [`DELETE FROM inventory.${table}`, `TRUNCATE inventory.${table} CASCADE`]) {
      byGrant(await asRole(h, 'ledger_app', statement), `app ${statement}`);
      byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
      byGrant(await asRuntime(h, statement), `runtime ${statement}`);
      const owner = await trial(h, async (client) => {
        // Only this table's own truncate trigger is left, so that a child's cannot answer for it.
        for (const other of (await inventoryTables(h)).filter((t) => t !== table)) {
          await client.query(`ALTER TABLE inventory.${other} DISABLE TRIGGER ${other}_no_truncate`);
        }
        await client.query(statement);
      });
      byTrigger(owner, `${table}_no_${statement.startsWith('DELETE') ? 'delete' : 'truncate'}`, `owner ${statement}`);
    }
    expect(await snapshot(h, s.companyId)).toEqual(before);
  });
});

describe('G4a-04 the append-only tables', () => {
  it.each([
    ['stock_item_costs', 'currency'], ['stock_movements', 'quantity'], ['stock_movement_costs', 'unit_cost'],
    ['asset_rates', 'cost_rate'], ['asset_purchase_costs', 'purchase_cost'], ['asset_usage', 'duration_minutes'],
  ])(
    'G4a-04: an UPDATE of %s is refused to the app by grant and to the owner by trigger',
    async (table, column) => {
      const before = await snapshot(h, s.companyId);
      const statement = `UPDATE inventory.${table} SET ${column} = ${column}`;
      byGrant(await asRole(h, 'ledger_app', statement), 'app');
      byGrant(await asRole(h, 'ledger_worker', statement), 'worker');
      byTrigger(await trial(h, (c) => c.query(statement)), `${table}_no_update`);
      expect(await snapshot(h, s.companyId)).toEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------
// G4a-05
// ---------------------------------------------------------------------------

const keys = (table: string, ...columns: string[]) => [`${table}_pkey`, ...['company_id', ...columns].map((c) => `${table}_${c}_fkey`)];
const checks = (table: string, ...names: string[]) => names.map((n) => `${table}_${n}_check`);
const CONSTRAINTS: string[] = [
  ...keys('stock_items', 'created_by', 'discontinued_by'),
  ...checks('stock_items', 'name', 'sku', 'category', 'description', 'unit', 'threshold', 'status', 'discontinued'),
  ...keys('stock_item_costs', 'stock_item_id', 'set_by'), 'stock_item_costs_set_at_key', ...checks('stock_item_costs', 'cost', 'currency'),
  ...keys('stock_locations', 'site_id', 'holder_worker_id', 'created_by'),
  ...checks('stock_locations', 'type', 'name', 'site', 'holder', 'default', 'status'),
  ...keys('stock_levels', 'stock_item_id', 'location_id'),
  ...keys('stock_movements', 'stock_item_id', 'location_id', 'job_id', 'worker_id', 'recorded_by', 'requested_by'),
  ...checks('stock_movements', 'kind', 'sign', 'transfer', 'usage', 'note', 'request'),
  ...keys('stock_movement_costs', 'movement_id'), ...checks('stock_movement_costs', 'cost', 'currency'),
  ...keys('write_off_requests', 'stock_item_id', 'location_id', 'requested_by', 'decided_by'),
  ...checks('write_off_requests', 'quantity', 'reason', 'status', 'decision'),
  ...keys('assets', 'created_by', 'location_id', 'retired_by'), ...checks('assets', 'name', 'type', 'description', 'serial', 'status', 'retired'),
  ...keys('asset_rates', 'asset_id', 'set_by'), 'asset_rates_set_at_key', 'asset_rates_asset_key', ...checks('asset_rates', 'model', 'rate', 'currency'),
  ...keys('asset_purchase_costs', 'asset_id', 'set_by'), 'asset_purchase_costs_set_at_key', 'asset_purchase_costs_asset_key',
  ...checks('asset_purchase_costs', 'cost', 'currency'),
  ...keys('asset_assignments', 'asset_id', 'job_id', 'worker_id', 'site_id', 'assigned_by', 'ended_by'), 
  'asset_assignments_asset_key', ...checks('asset_assignments', 'target', 'ended', 'reason'),
  ...keys('asset_maintenance', 'asset_id', 'started_by', 'ended_assignment_id', 'completed_by'), 
  ...checks('asset_maintenance', 'notes', 'completed'),
  ...keys('asset_usage', 'asset_id', 'job_id', 'worker_id'), ...checks('asset_usage', 'duration'),
  ...keys('asset_requests', 'asset_id', 'location_id', 'requested_by', 'decided_by', 'against_rate_id', 'against_purchase_cost_id', 'rate_id', 'purchase_cost_id'),
  ...checks('asset_requests', 'kind', 'fields', 'name', 'type', 'description', 'serial', 'model', 'rate', 'cost', 'currency', 'status', 'decision', 'result'),
];
const TRIGGERS: Array<[string, string]> = [
  ...NAMES.flatMap((t): Array<[string, string]> => [[t, `${t}_no_delete`], [t, `${t}_no_truncate`]]),
  ['stock_item_costs', 'stock_item_costs_no_update'], ['stock_movements', 'stock_movements_no_update'],
  ['stock_movement_costs', 'stock_movement_costs_no_update'], ['stock_movements', 'stock_movements_apply'],
  ['stock_levels', 'stock_levels_from_movements_only'], ['stock_items', 'stock_items_enforce_rules'],
  ['stock_locations', 'stock_locations_enforce_rules'], ['stock_locations', 'stock_locations_default_kept'],
  ['stock_movements', 'stock_movements_transfer_pair'], ['stock_movement_costs', 'stock_movement_costs_insert_rule'],
  ['stock_movements', 'stock_movements_cost_present'], ['stock_items', 'stock_items_cost_present'],
  ['write_off_requests', 'write_off_requests_enforce_rules'], ['write_off_requests', 'write_off_movement_paired'],
  ['stock_movements', 'write_off_movement_paired'],
  ['asset_rates', 'asset_rates_no_update'], ['asset_purchase_costs', 'asset_purchase_costs_no_update'], ['asset_usage', 'asset_usage_no_update'],
  ['assets', 'assets_enforce_rules'], ['asset_assignments', 'asset_assignments_insert_rule'],
  ['asset_assignments', 'asset_assignments_enforce_rules'], ['asset_maintenance', 'asset_maintenance_enforce_rules'],
  ['assets', 'assets_status_pairing'], ['asset_assignments', 'assets_status_pairing'], ['asset_maintenance', 'assets_status_pairing'],
  ['assets', 'assets_rate_present'], ['asset_requests', 'asset_requests_enforce_rules'], ['asset_requests', 'asset_request_paired'],
];
/** 3.12 and 3.3: table, columns in order, and what its predicate names (unique ones marked). */
const INDEXES: Array<{ table: string; columns: string; where?: string[]; unique?: true; name?: string }> = [
  { table: 'stock_items', columns: 'company_id created_at stock_item_id' },
  { table: 'stock_items', columns: 'company_id status created_at stock_item_id' },
  { table: 'stock_locations', columns: 'company_id created_at location_id' },
  { table: 'stock_locations', columns: 'company_id site_id location_id', where: ['site_id'] },
  { table: 'stock_locations', columns: 'company_id site_id', where: ['active'], unique: true, name: 'stock_locations_site_key' },
  { table: 'stock_locations', columns: 'company_id holder_worker_id', where: ['active'], unique: true, name: 'stock_locations_holder_key' },
  { table: 'stock_locations', columns: 'company_id', where: ['is_default'], unique: true, name: 'stock_locations_default_key' },
  { table: 'stock_levels', columns: 'company_id location_id stock_item_id' },
  { table: 'stock_movements', columns: 'company_id recorded_at movement_id' },
  { table: 'stock_movements', columns: 'company_id stock_item_id recorded_at movement_id' },
  { table: 'stock_movements', columns: 'company_id location_id recorded_at movement_id' },
  { table: 'stock_movements', columns: 'company_id job_id recorded_at movement_id', where: ['job_id'] },
  { table: 'stock_movements', columns: 'company_id recorded_at movement_id', where: ['recorded_by'] },
  { table: 'stock_movements', columns: 'company_id stock_item_id location_id recorded_at', where: ['writeoff'] },
  { table: 'stock_movements', columns: 'company_id source_mutation_id', where: ['source_mutation_id'], unique: true, name: 'stock_movements_source_key' },
  { table: 'stock_movements', columns: 'company_id transfer_id kind', where: ['transfer_id'], unique: true, name: 'stock_movements_transfer_key' },
  { table: 'stock_movements', columns: 'company_id write_off_request_id', where: ['write_off_request_id'], unique: true, name: 'stock_movements_request_key' },
  { table: 'stock_item_costs', columns: 'company_id stock_item_id set_at', unique: true, name: 'stock_item_costs_set_at_key' },
  { table: 'stock_item_costs', columns: 'company_id set_at cost_id' },
  { table: 'write_off_requests', columns: 'company_id requested_at request_id' },
  { table: 'write_off_requests', columns: 'company_id requested_by requested_at request_id' },
  { table: 'write_off_requests', columns: 'company_id requested_at request_id', where: ['pending'] },
  { table: 'write_off_requests', columns: 'company_id stock_item_id location_id requested_at request_id', where: ['pending'] },
  { table: 'write_off_requests', columns: 'company_id requested_by stock_item_id location_id', where: ['pending'], unique: true, name: 'write_off_requests_pending_key' },
  { table: 'assets', columns: 'company_id created_at asset_id' },
  { table: 'assets', columns: 'company_id status created_at asset_id' },
  { table: 'asset_rates', columns: 'company_id asset_id set_at', unique: true, name: 'asset_rates_set_at_key' },
  { table: 'asset_rates', columns: 'company_id set_at rate_id' },
  { table: 'asset_purchase_costs', columns: 'company_id asset_id set_at', unique: true, name: 'asset_purchase_costs_set_at_key' },
  { table: 'asset_assignments', columns: 'company_id asset_id', where: ['ended_at'], unique: true, name: 'asset_assignments_open_key' },
  { table: 'asset_assignments', columns: 'company_id job_id asset_id', where: ['ended_at'] },
  { table: 'asset_assignments', columns: 'company_id worker_id asset_id', where: ['ended_at'] },
  { table: 'asset_assignments', columns: 'company_id site_id asset_id', where: ['ended_at'] },
  { table: 'asset_assignments', columns: 'company_id asset_id assigned_at assignment_id' },
  { table: 'asset_maintenance', columns: 'company_id asset_id', where: ['completed_at'], unique: true, name: 'asset_maintenance_open_key' },
  { table: 'asset_maintenance', columns: 'company_id asset_id started_at maintenance_id' },
  { table: 'asset_usage', columns: 'company_id asset_id recorded_at equipment_record_id' },
  { table: 'asset_requests', columns: 'company_id requested_at request_id' },
  { table: 'asset_requests', columns: 'company_id requested_by requested_at request_id' },
  { table: 'asset_requests', columns: 'company_id requested_at request_id', where: ['pending'] },
  { table: 'asset_requests', columns: 'company_id requested_by asset_id kind', where: ['pending'], unique: true, name: 'asset_requests_pending_key' },
];

describe('G4a-05 constraints, triggers and indexes of section 3', () => {
  it('G4a-05: every constraint and trigger is there by name, and every index by its columns', async () => {
    const constraints = await h.ownerQuery<{ name: string }>(
      `SELECT c.conname AS name FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'inventory'`,
    );
    const have = constraints.rows.map((r) => r.name);
    expect(CONSTRAINTS.filter((n) => !have.includes(n))).toEqual([]);
    const triggers = await h.ownerQuery<{ table: string; name: string }>(
      `SELECT c.relname AS "table", t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'inventory' AND NOT t.tgisinternal`,
    );
    const fired = triggers.rows.map((r) => `${r.table}.${r.name}`);
    expect(TRIGGERS.map(([t, n]) => `${t}.${n}`).filter((n) => !fired.includes(n))).toEqual([]);
    const indexes = await h.ownerQuery<{ table: string; name: string; unique: boolean; columns: string; predicate: string | null }>(
      `SELECT c.relname AS "table", i.relname AS name, x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(pg_get_indexdef(x.indexrelid, k, true), ' ' ORDER BY k) FROM generate_series(1, x.indnkeyatts) k) AS columns
         FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'inventory'`,
    );
    const missing = INDEXES.filter((want) => !indexes.rows.some((r) =>
      r.table === want.table && r.columns.replaceAll(' DESC', '') === want.columns
      && (want.name === undefined || r.name === want.name) && (!want.unique || r.unique)
      && (want.where === undefined ? r.predicate === null : want.where.every((w) => (r.predicate ?? '').includes(w))),
    ));
    expect(missing).toEqual([]);
  });

  type Row = Record<string, unknown>;
  /** A row the table accepts, then one fact changed. The triggers are off: only the constraint may answer. */
  const rowOf = (table: string): Row => {
    const c = s.companyId;
    const by = s.ceo.userId;
    switch (table) {
      case 'stock_items': return { company_id: c, stock_item_id: randomUUID(), name: 'n', category: 'other', description: 'd', unit: 'u', created_by: by };
      case 'stock_item_costs': return { company_id: c, cost_id: randomUUID(), stock_item_id: made.item, unit_cost: '1', currency: 'GBP', set_by: by };
      case 'stock_locations': return { company_id: c, location_id: randomUUID(), location_type: 'vehicle', name: 'n', is_default: false, created_by: by };
      case 'stock_movements': return { company_id: c, movement_id: randomUUID(), kind: 'replenishment', stock_item_id: made.item, location_id: made.depot, quantity: '1', recorded_by: by };
      case 'stock_movement_costs': return { company_id: c, movement_id: randomUUID(), unit_cost: '1', currency: 'GBP' };
      case 'assets': return { company_id: c, asset_id: randomUUID(), name: 'n', asset_type: 'security_equipment', created_by: by };
      case 'asset_rates': return { company_id: c, rate_id: randomUUID(), asset_id: made.free, cost_model: 'per_hour', cost_rate: '1', currency: 'GBP', set_by: by };
      case 'asset_purchase_costs': return { company_id: c, purchase_cost_id: randomUUID(), asset_id: made.free, purchase_cost: '1', currency: 'GBP', set_by: by };
      case 'asset_assignments': return { company_id: c, assignment_id: randomUUID(), asset_id: made.free, target_type: 'job', job_id: s.j1, assigned_by: by };
      case 'asset_maintenance': return { company_id: c, maintenance_id: randomUUID(), asset_id: made.free, started_by: by };
      case 'asset_usage': return { company_id: c, equipment_record_id: randomUUID(), asset_id: made.free, job_id: s.j1, worker_id: s.worker1.userId, submission_id: randomUUID(), duration_minutes: 1 };
      case 'asset_requests': return { company_id: c, request_id: randomUUID(), kind: 'rate', asset_id: made.free, cost_model: 'per_hour', cost_rate: '2', currency: 'GBP', against_rate_id: made.freeRate, requested_by: s.pm2.userId };
      default: return { company_id: c, request_id: randomUUID(), stock_item_id: made.item, location_id: made.depot, quantity: '1', reason: 'r', requested_by: s.pm2.userId };
    }
  };
  const bad = (table: string, change: Row) =>
    trial(h, async (client: pg.PoolClient) => {
      await client.query(`ALTER TABLE inventory.${table} DISABLE TRIGGER USER`);
      await insert(client, `inventory.${table}`, { ...rowOf(table), ...change });
    });
  /** A waiting request for a new asset. */
  const asked = () => ({ kind: 'new_asset', asset_id: null, new_asset_id: randomUUID(), name: 'n', asset_type: 'security_equipment', against_rate_id: null });
  const usage = () => ({ kind: 'usage', quantity: '-1', recorded_by: null, job_id: s.j1, worker_id: s.worker1.userId, submission_id: randomUUID(), source_mutation_id: randomUUID() });

  it('G4a-05: each check breaks with 23514 and its name', async () => {
    const at = new Date().toISOString();
    const cases: Array<[string, string, Row | (() => Row)]> = [
      ['stock_items', 'name', { name: '' }], ['stock_items', 'name', { name: 'x'.repeat(201) }], ['stock_items', 'sku', { sku: 'x'.repeat(65) }],
      ['stock_items', 'category', { category: 'toys' }], ['stock_items', 'description', { description: null }],
      ['stock_items', 'description', { description: 'x'.repeat(501) }], ['stock_items', 'unit', { unit: 'x'.repeat(21) }],
      ['stock_items', 'threshold', { reorder_threshold: 0 }], ['stock_items', 'status', { status: 'gone' }],
      ['stock_items', 'discontinued', { status: 'discontinued' }],
      ['stock_item_costs', 'cost', { unit_cost: '-0.0001' }], ['stock_item_costs', 'currency', { currency: 'EUR' }],
      ['stock_locations', 'type', { location_type: 'warehouse' }], ['stock_locations', 'name', { name: 'x'.repeat(101) }],
      ['stock_locations', 'site', { location_type: 'site' }], ['stock_locations', 'site', { site_id: s.s1 }],
      ['stock_locations', 'holder', { location_type: 'depot', holder_worker_id: s.worker1.userId }],
      ['stock_locations', 'default', { is_default: true }], ['stock_locations', 'default', { location_type: 'depot', is_default: true, status: 'inactive' }],
      ['stock_locations', 'status', { status: 'gone' }],
      ['stock_movements', 'kind', { kind: 'no_such_kind' }], ['stock_movements', 'sign', { quantity: '0' }],
      ['stock_movements', 'sign', { quantity: '-1' }], ['stock_movements', 'sign', { kind: 'writeoff', note: 'r' }],
      ['stock_movements', 'transfer', { transfer_id: randomUUID() }], ['stock_movements', 'transfer', { kind: 'transfer_in' }],
      ['stock_movements', 'usage', { job_id: s.j1 }], ['stock_movements', 'usage', () => ({ ...usage(), job_id: null })],
      ['stock_movements', 'usage', () => ({ ...usage(), recorded_by: s.ceo.userId })], ['stock_movements', 'usage', { recorded_by: null }],
      ['stock_movements', 'note', { kind: 'writeoff', quantity: '-1' }], ['stock_movements', 'note', () => ({ ...usage(), note: 'n' })],
      ['stock_movements', 'note', { note: 'x'.repeat(501) }],
      ['stock_movements', 'request', { kind: 'writeoff', quantity: '-1', note: 'r', requested_by: s.pm1.userId }],
      ['stock_movements', 'request', { write_off_request_id: made.request, requested_by: s.pm1.userId }],
      ['stock_movement_costs', 'cost', { movement_id: made.movement, unit_cost: '-1' }],
      ['stock_movement_costs', 'currency', { movement_id: made.movement, currency: 'EUR' }],
      ['write_off_requests', 'quantity', { quantity: '0' }], ['write_off_requests', 'reason', { reason: '' }],
      ['write_off_requests', 'reason', { reason: 'x'.repeat(501) }], // With a decider, so that the decision check, read first, passes.
      ['write_off_requests', 'status', { status: 'open', decided_by: s.ceo.userId, decided_at: at }],
      ['write_off_requests', 'decision', { status: 'approved' }], ['write_off_requests', 'decision', { decided_by: s.ceo.userId, decided_at: at }],
      ['write_off_requests', 'decision', { status: 'declined', decided_by: s.ceo.userId, decided_at: at }],
      ['write_off_requests', 'decision', { status: 'withdrawn', decided_by: s.ceo.userId, decided_at: at }],
      ['assets', 'name', { name: '' }], ['assets', 'name', { name: 'x'.repeat(201) }], ['assets', 'type', { asset_type: 'toaster' }],
      ['assets', 'description', { asset_type: 'other' }], ['assets', 'description', { description: 'x'.repeat(501) }],
      ['assets', 'serial', { serial_number: '' }], ['assets', 'serial', { serial_number: 'x'.repeat(101) }],
      ['assets', 'status', { status: 'in_use' }], ['assets', 'retired', { status: 'retired' }], ['assets', 'retired', { retired_at: at, retired_by: s.ceo.userId }],
      ['asset_rates', 'model', { cost_model: 'per_day' }], ['asset_rates', 'rate', { cost_rate: '-0.01' }], ['asset_rates', 'currency', { currency: 'EUR' }],
      ['asset_purchase_costs', 'cost', { purchase_cost: '-0.01' }], ['asset_purchase_costs', 'currency', { currency: 'EUR' }],
      ['asset_assignments', 'target', { job_id: null }], ['asset_assignments', 'target', { worker_id: s.worker1.userId }],
      ['asset_assignments', 'ended', { ended_at: at }],
      ['asset_assignments', 'reason', { ended_at: at, ended_by: s.ceo.userId, end_reason: 'lost' }],
      ['asset_maintenance', 'notes', { notes: 'x'.repeat(1001) }], ['asset_maintenance', 'completed', { completed_at: at }],
      ['asset_usage', 'duration', { duration_minutes: 0 }],
      ['asset_requests', 'fields', { purchase_cost: '1' }], ['asset_requests', 'fields', { against_rate_id: null }],
      ['asset_requests', 'model', { cost_model: 'per_day' }], ['asset_requests', 'rate', { cost_rate: '-1' }],
      ['asset_requests', 'currency', { currency: 'EUR' }],
      ['asset_requests', 'cost', { kind: 'purchase_cost', cost_model: null, cost_rate: null, against_rate_id: null, purchase_cost: '-1' }],
      ['asset_requests', 'name', () => ({ ...asked(), name: '' })], ['asset_requests', 'type', () => ({ ...asked(), asset_type: 'toaster' })],
      ['asset_requests', 'serial', () => ({ ...asked(), serial_number: '' })],
      ['asset_requests', 'description', () => ({ ...asked(), asset_type: 'other' })],
      ['asset_requests', 'decision', { status: 'declined', decided_by: s.ceo.userId, decided_at: at }],
      ['asset_requests', 'status', { status: 'open', decided_by: s.ceo.userId, decided_at: at }],
      ['asset_requests', 'result', { rate_id: made.freeRate }],
    ];
    for (const [table, check, change] of cases) {
      const changed = typeof change === 'function' ? change() : change;
      broke(await bad(table, changed), '23514', `${table}_${check}_check`, `${table}_${check} ${JSON.stringify(changed)}`);
    }
  });

  it('G4a-05: each unique key breaks with 23505 and its name, and allows the row beside it', async () => {
    const twice = (table: string, first: Row, second: Row) =>
      trial(h, async (client) => {
        await client.query(`ALTER TABLE inventory.${table} DISABLE TRIGGER USER`);
        await insert(client, `inventory.${table}`, { ...rowOf(table), ...first });
        await insert(client, `inventory.${table}`, { ...rowOf(table), ...second });
      });
    const setAt = new Date().toISOString();
    const transfer = { kind: 'transfer_out', quantity: '-1', transfer_id: randomUUID() };
    const request = { kind: 'writeoff', quantity: '-1', note: 'r', write_off_request_id: made.request, requested_by: s.pm1.userId };
    const mutation = usage();
    await approvedFor(h, { company_id: s.companyId, stock_item_id: made.item, location_id: made.depot, ...mutation });
    const cases: Array<[string, string, Row, Row]> = [
      ['stock_item_costs', 'set_at_key', { set_at: setAt }, { set_at: setAt }],
      ['stock_locations', 'site_key', { location_type: 'site', site_id: s.s1 }, { location_type: 'site', site_id: s.s1 }],
      ['stock_locations', 'holder_key', { holder_worker_id: s.worker1.userId }, { holder_worker_id: s.worker1.userId }],
      ['stock_locations', 'default_key', { location_type: 'depot', is_default: true }, { location_type: 'depot', is_default: true }],
      ['stock_movements', 'source_key', mutation, mutation.source_mutation_id ? { ...mutation } : {}],
      ['stock_movements', 'transfer_key', transfer, transfer],
      ['stock_movements', 'request_key', request, request],
      ['write_off_requests', 'pending_key', {}, {}],
      ['asset_rates', 'set_at_key', { set_at: setAt }, { set_at: setAt }],
      ['asset_purchase_costs', 'set_at_key', { set_at: setAt }, { set_at: setAt }],
      ['asset_assignments', 'open_key', {}, {}],
      ['asset_maintenance', 'open_key', {}, {}],
      ['asset_requests', 'pending_key', {}, {}],
    ];
    // The seeded depot and request already hold the default and pm1's key.
    for (const [table, key, first, second] of cases) {
      broke(await twice(table, first, second), '23505', `${table}_${key}`);
    }
    // Twins: an inactive store beside an active one, and a decided request beside a waiting one.
    expect((await twice('stock_locations', { location_type: 'site', site_id: s.s1, status: 'inactive' }, { location_type: 'site', site_id: s.s1 })).ok).toBe(true);
    const done = { status: 'withdrawn', decided_by: s.pm2.userId, decided_at: setAt };
    expect((await twice('write_off_requests', done, {})).ok).toBe(true);
    // Two waiting new assets of one manager have no asset, so no key holds them.
    expect((await twice('asset_requests', asked(), asked())).ok).toBe(true);
    expect((await twice('asset_assignments', { ended_at: setAt, ended_by: s.ceo.userId, end_reason: 'returned' }, {})).ok).toBe(true);
  });

  it('G4a-05: a level has no check of its own: it may be any sign (3.10)', async () => {
    const found = await h.ownerQuery(
      `SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'inventory' AND t.relname = 'stock_levels' AND c.contype = 'c'`,
    );
    expect(found.rows).toEqual([]);
  });
});

describe('G4a-67 what a location may never become', () => {
  it('G4a-67: the owner changes neither the type nor the site of a location', async () => {
    const store = await seedLocation(h, s, 'site', { siteId: s.s2 });
    const before = await snapshot(h, s.companyId);
    const change = (set: string, id: string) => trial(h, (c) => c.query(`UPDATE inventory.stock_locations SET ${set} WHERE location_id = $1`, [id]));
    byTrigger(await change(`location_type = 'vehicle', site_id = NULL`, store), 'stock_locations_enforce_rules');
    byTrigger(await change(`location_type = 'depot'`, await seedLocation(h, s, 'vehicle')), 'stock_locations_enforce_rules', 'a van made a depot');
    byTrigger(await change(`site_id = '${s.s3}'`, store), 'stock_locations_enforce_rules', 'another site');
    expect((await change(`name = 'renamed'`, store)).ok, 'the twin: a name may change').toBe(true);
    expect((await snapshot(h, s.companyId))['stock_movements']).toEqual(before['stock_movements']);
  });

  it('G4a-67: a company with a depot and no default is refused at commit', async () => {
    const other = await scene(h);
    broke(
      await atEnd(h, (c) => insert(c, 'inventory.stock_locations', { company_id: other.companyId, location_id: randomUUID(), location_type: 'depot', name: 'n', is_default: false, created_by: other.ceo.userId })),
      '42501', 'stock_locations_default_kept', 'a first depot not the default',
    );
    const depot = await seedLocation(h, other, 'depot', { isDefault: true });
    await expect(committed(h, (c) => c.query('UPDATE inventory.stock_locations SET is_default = false WHERE location_id = $1', [depot])))
      .rejects.toMatchObject({ code: '42501', constraint: 'stock_locations_default_kept' });
    // The twins: a company with vans only needs no default.
    const vans = await scene(h);
    await seedLocation(h, vans, 'vehicle');
    await setSitePm(h, vans, vans.s3, vans.pm1.userId);
  });
});

describe('G4a-69 the functions of `inventory`', () => {
  it('G4a-69: none is executable by PUBLIC, none runs as its definer, each fixes its search_path', async () => {
    const found = await h.ownerQuery<{ name: string; definer: boolean; path: boolean; public: boolean }>(
      `SELECT p.proname AS name, p.prosecdef AS definer,
              coalesce(EXISTS (SELECT 1 FROM unnest(p.proconfig) s WHERE s LIKE 'search_path=%'), false) AS path,
              EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS public
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'inventory'`,
    );
    expect(found.rows.length).toBeGreaterThan(5);
    expect(found.rows.filter((f) => f.definer || !f.path || f.public)).toEqual([]);
  });
});
