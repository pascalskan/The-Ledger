import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type DbPool, type TestPools } from "../../../platform/testing/index";

// §3.12 (G3-02, G3-03, G3-08, G3-09): the triggers, tried with direct SQL as the owner, whom no
// grant stops.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** The SQLSTATE that refused the statement, or "ok". */
async function outcome(pool: DbPool, sql: string, values?: unknown[]): Promise<string> {
  try {
    await pool.withClient((client) => client.query(sql, values));
    return "ok";
  } catch (error) {
    return (error as { code: string }).code;
  }
}

const owner = async (sql: string, values: unknown[] = []) => expect(await outcome(pools.owner, sql, values), sql).toBe("ok");
const refused = async (sql: string, values: unknown[] = []) =>
  expect(await outcome(pools.owner, sql, values), sql).toBe("42501");

/** One row in each table of a new company. */
async function world() {
  const [companyId, userId, clientId, siteId, contactId] = [
    randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(),
  ];
  await seedCompanies(pools.owner, companyId);
  await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  await owner("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'A', $3)", [
    companyId, clientId, userId,
  ]);
  await owner(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by)
     VALUES ($1, $2, $3, 'D', 'S', 'C', 'P', 'GB', 'other', $4)`,
    [companyId, siteId, clientId, userId],
  );
  await owner(
    `INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, created_by)
     VALUES ($1, $2, $3, 'site', 'Sam', $4)`,
    [companyId, contactId, siteId, userId],
  );
  await owner(
    "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $2)",
    [companyId, userId],
  );
  await owner("INSERT INTO operational.pm_profiles (company_id, user_id, created_by) VALUES ($1, $2, $2)", [companyId, userId]);
  await owner(
    "INSERT INTO operational.worker_rates (company_id, worker_id, rate, rate_currency, set_by) VALUES ($1, $2, 10, 'GBP', $2)",
    [companyId, userId],
  );
  await owner(
    `INSERT INTO operational.previous_addresses (company_id, client_id, billing_address, replaced_by)
     VALUES ($1, $2, 'Old', $3)`,
    [companyId, clientId, userId],
  );
  return { companyId, userId, clientId, siteId, contactId };
}

// Each table with the column that finds the world's row and a changed value of each column that
// never changes.
const uuid = "gen_random_uuid()";
const later = "created_at + interval '1 second'";
const NEVER: [string, Record<string, string>][] = [
  ["clients", { company_id: uuid, client_id: uuid, created_by: uuid, created_at: later }],
  ["sites", { company_id: uuid, site_id: uuid, client_id: uuid, created_by: uuid, created_at: later }],
  ["site_contacts", { company_id: uuid, contact_id: uuid, site_id: uuid, created_by: uuid, created_at: later }],
  ["worker_profiles", { company_id: uuid, user_id: uuid, created_by: uuid, created_at: later }],
  ["pm_profiles", { company_id: uuid, user_id: uuid, created_by: uuid, created_at: later }],
];

const TABLES = [...NEVER.map(([name]) => name), "worker_rates", "previous_addresses"];

describe("columns that never change (G3-03)", () => {
  it.each(NEVER)("refuses the owner a change of each immutable column of %s", async (table, columns) => {
    const { companyId } = await world();
    for (const [column, value] of Object.entries(columns)) {
      await refused(`UPDATE operational.${table} SET ${column} = ${value} WHERE company_id = $1`, [companyId]);
    }
    await owner(`UPDATE operational.${table} SET updated_at = clock_timestamp() WHERE company_id = $1`, [companyId]);
  });

  it("refuses every update of an old address, one that changes nothing included", async () => {
    const { companyId } = await world();
    await refused("UPDATE operational.previous_addresses SET billing_address = 'New' WHERE company_id = $1", [companyId]);
    await refused("UPDATE operational.previous_addresses SET replaced_at = replaced_at WHERE company_id = $1", [companyId]);
  });

  it("refuses every update of a rate, one that changes nothing included", async () => {
    const { companyId } = await world();
    await refused("UPDATE operational.worker_rates SET rate = 11 WHERE company_id = $1", [companyId]);
    await refused("UPDATE operational.worker_rates SET rate = rate WHERE company_id = $1", [companyId]);
  });
});

describe("clients.switch_offs (Phase 6a section 4.3)", () => {
  it("is raised by each change from active to inactive, by any role, and by nothing else", async () => {
    const { clientId, companyId } = await world();
    const set = (change: string) => `UPDATE operational.clients SET ${change} WHERE client_id = '${clientId}'`;
    const count = async () => {
      const found = await pools.owner.withClient((client) =>
        client.query("SELECT switch_offs FROM operational.clients WHERE company_id = $1", [companyId]),
      );
      return (found.rows[0] as { switch_offs: number }).switch_offs;
    };
    expect(await count()).toBe(0);
    await owner(set("name = 'B'"));
    await owner(set("status = 'inactive'"));
    expect(await count()).toBe(1);
    await owner(set("status = 'inactive', name = 'C'"));
    await owner(set("status = 'active'"));
    expect(await count()).toBe(1);
    expect(await outcome(pools.app, set("status = 'inactive'"))).toBe("ok");
    expect(await count()).toBe(2);
    // The app holds no right on the column; the owner, whom no grant stops, meets the trigger.
    for (const change of ["switch_offs = 0", "switch_offs = 3", "status = 'active', switch_offs = 1"]) {
      await refused(set(change));
      expect(await outcome(pools.app, set(change)), change).toBe("42501");
    }
    expect(await count()).toBe(2);
  });
});

describe("removing a contact", () => {
  it("sets removed_at and removed_by once: neither changes again, back to NULL included", async () => {
    const { contactId, userId, companyId } = await world();
    const set = (change: string) => `UPDATE operational.site_contacts SET ${change} WHERE contact_id = '${contactId}'`;
    const other = randomUUID();
    await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Bo')", [companyId, other]);
    await owner(set(`removed_at = clock_timestamp(), removed_by = '${userId}'`));
    await refused(set("removed_at = NULL, removed_by = NULL"));
    await refused(set("removed_at = removed_at + interval '1 second'"));
    await refused(set(`removed_by = '${other}'`));
    await owner(set("name = 'X'"));
  });
});

describe("an archived site is final (G3-08, invariant 31)", () => {
  it("refuses every later update", async () => {
    const { siteId, userId } = await world();
    const set = (change: string) => `UPDATE operational.sites SET ${change} WHERE site_id = '${siteId}'`;
    await owner(set("status = 'inactive'"));
    await owner(set(`status = 'archived', archived_at = clock_timestamp(), archived_by = '${userId}'`));
    await refused(set("status = 'active', archived_at = NULL, archived_by = NULL"));
    await refused(set("name = 'X'"));
    await refused(set("updated_at = clock_timestamp()"));
    await refused(set("status = status"));
  });
});

describe("no row is ever removed (G3-02)", () => {
  it.each(TABLES)("refuses the owner DELETE and TRUNCATE on %s", async (table) => {
    const { companyId } = await world();
    await refused(`DELETE FROM operational.${table} WHERE company_id = $1`, [companyId]);
    await refused(`TRUNCATE operational.${table} CASCADE`);
  });
});

describe("the functions of the schema (G3-09)", () => {
  it("are not executable by PUBLIC, not SECURITY DEFINER, and set only search_path", async () => {
    const functions = await pools.owner.withClient(
      async (client) =>
        (
          await client.query(
            `SELECT p.proname AS name, p.prosecdef AS definer, p.proconfig AS config,
                    EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                             WHERE a.grantee = 0) AS public
               FROM pg_proc p WHERE p.pronamespace = 'operational'::regnamespace ORDER BY p.proname`,
          )
        ).rows,
    );
    expect(functions).toEqual(
      ["enforce_columns", "enforce_held_insert", "enforce_shift_accepted", "enforce_shift_insert", "refuse_delete", "refuse_update"].map(
        (name) => ({
        name,
        definer: false,
        config: ["search_path=pg_catalog"],
        public: false,
        }),
      ),
    );
  });
});
