import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type DbPool, type TestPools } from "../../../platform/testing/index";

// §3.10 (G3-02 to G3-04): what each runtime role can really do, tried as that role, and the
// complete privilege list of the schema. Only ledger_app holds anything.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** The SQLSTATE that refused the statement, or "ok". */
async function outcome(pool: DbPool, sql: string, values: unknown[] = []): Promise<string> {
  try {
    await pool.withClient((client) => client.query(sql, values));
    return "ok";
  } catch (error) {
    return (error as { code: string }).code;
  }
}

type Table = { table: string; columns: string[]; insert: string[]; update: string[] };

const words = (list: string) => list.split(" ").filter(Boolean);
const table = (name: string, columns: string, insert: string, update: string): Table => ({
  table: name,
  columns: words(columns),
  insert: words(insert),
  update: words(update),
});

const TABLES: Table[] = [
  table(
    "clients",
    "client_id company_id name status email phone billing_address payment_terms_days created_by created_at updated_at",
    "company_id client_id name email phone billing_address payment_terms_days created_by",
    "name status email phone billing_address payment_terms_days updated_at",
  ),
  table(
    "sites",
    "site_id company_id client_id name address_street address_city address_postcode address_country site_type status assigned_pm_id access_notes latitude longitude archived_at archived_by created_by created_at updated_at",
    "company_id site_id client_id name address_street address_city address_postcode address_country site_type assigned_pm_id access_notes latitude longitude created_by",
    "name address_street address_city address_postcode address_country site_type status assigned_pm_id access_notes latitude longitude archived_at archived_by updated_at",
  ),
  table(
    "site_contacts",
    "contact_id company_id site_id kind name role phone email removed_at removed_by created_by created_at updated_at",
    "company_id contact_id site_id kind name role phone email created_by",
    "kind name role phone email removed_at removed_by updated_at",
  ),
  table(
    "worker_profiles",
    "user_id company_id classification profile_label created_by created_at updated_at",
    "company_id user_id classification profile_label created_by",
    "classification profile_label updated_at",
  ),
  table(
    "pm_profiles",
    "user_id company_id profile_label created_by created_at updated_at",
    "company_id user_id profile_label created_by",
    "profile_label updated_at",
  ),
  table(
    "previous_addresses",
    "address_id company_id client_id site_id billing_address address_street address_city address_postcode address_country replaced_by replaced_at",
    "company_id address_id client_id site_id billing_address address_street address_city address_postcode address_country replaced_by",
    "",
  ),
  table(
    "worker_rates",
    "rate_id company_id worker_id rate rate_currency set_by set_at seq",
    "company_id rate_id worker_id rate rate_currency set_by",
    "",
  ),
  table(
    "jobs",
    "job_id company_id client_id site_id title description status assigned_pm_id scheduled_date scheduled_end_date completed_at closed_at closed_by closure_notes cancelled_at cancelled_by cancellation_reason created_by created_at updated_at",
    "company_id job_id client_id site_id title description assigned_pm_id scheduled_date scheduled_end_date created_by",
    "title description status assigned_pm_id scheduled_date scheduled_end_date completed_at closed_at closed_by closure_notes cancelled_at cancelled_by cancellation_reason updated_at",
  ),
  table(
    "job_assignments",
    "assignment_id company_id job_id worker_id assigned_by assigned_at removed_by removed_at items_until updated_at",
    "company_id assignment_id job_id worker_id assigned_by",
    "removed_at removed_by items_until updated_at",
  ),
  table(
    "job_worker_rates",
    "job_rate_id company_id job_id worker_id rate rate_currency set_by set_at seq",
    "company_id job_rate_id job_id worker_id rate rate_currency set_by",
    "",
  ),
  table(
    "rate_requests",
    "request_id company_id kind job_id worker_id amount currency note requested_by requested_at status decided_by decided_at decision_note rate_id job_rate_id created_at updated_at",
    "company_id request_id kind job_id worker_id amount currency note requested_by",
    "status decided_by decided_at decision_note rate_id job_rate_id updated_at",
  ),
  table(
    "cancellation_requests",
    "request_id company_id job_id reason requested_by requested_at status decided_by decided_at decision_note created_at updated_at",
    "company_id request_id job_id reason requested_by",
    "status decided_by decided_at decision_note updated_at",
  ),
  table("shift_keys", "company_id shift_id", "company_id shift_id", ""),
  table("limit_lifts", "lift_id company_id user_id lifted_by lifted_at", "company_id lift_id user_id lifted_by", ""),
  table(
    "shifts",
    "shift_id company_id assignment_id job_id worker_id status started_at ended_at break_minutes notes device_id offline_queued start_received_at end_received_at pm_closed pm_closed_by pm_close_reason recorded_by created_at updated_at",
    "company_id shift_id assignment_id job_id worker_id status started_at ended_at break_minutes notes device_id offline_queued end_received_at pm_closed pm_closed_by pm_close_reason recorded_by",
    "status ended_at break_minutes notes device_id offline_queued end_received_at pm_closed pm_closed_by pm_close_reason updated_at",
  ),
  table(
    "held_shifts",
    "shift_id company_id assignment_id job_id worker_id started_at ended_at break_minutes notes device_id offline_queued received_at recorded_by entry_reason status decided_by decided_at decision_reason created_at updated_at",
    "company_id shift_id assignment_id job_id worker_id started_at ended_at break_minutes notes device_id offline_queued recorded_by entry_reason",
    "status decided_by decided_at decision_reason updated_at",
  ),
  table(
    "job_milestones",
    "milestone_id company_id job_id title description status target_date completed_date removed_at removed_by created_by created_at updated_at",
    "company_id milestone_id job_id title description status target_date completed_date created_by",
    "title description status target_date completed_date removed_at removed_by updated_at",
  ),
  table(
    "job_deliverables",
    "deliverable_id company_id job_id title description status issued_date removed_at removed_by created_by created_at updated_at",
    "company_id deliverable_id job_id title description status issued_date created_by",
    "title description status issued_date removed_at removed_by updated_at",
  ),
];

// A privilege is checked before any row is touched, so these probes change nothing. A permitted
// insert is proved with real rows below, and the permitted update matches no row.
const insertNaming = (name: string, columns: readonly string[]) =>
  `INSERT INTO operational.${name} (${columns.join(", ")}) VALUES (${columns.map(() => "DEFAULT").join(", ")})`;
const updateOf = (name: string, column: string) => `UPDATE operational.${name} SET ${column} = DEFAULT WHERE false`;

describe.each(TABLES)("operational.$table as the runtime roles", (t) => {
  it("lets ledger_app read every column and ledger_worker none (G3-04)", async () => {
    for (const column of t.columns) {
      const read = `SELECT ${column} FROM operational.${t.table}`;
      expect(await outcome(pools.app, read), column).toBe("ok");
      expect(await outcome(pools.worker, read), column).toBe("42501");
    }
  });

  it("lets ledger_app update exactly its columns", async () => {
    for (const column of t.columns) {
      // An identity column refuses DEFAULT only after the privilege check.
      expect(await outcome(pools.app, updateOf(t.table, column)), column).toBe(
        t.update.includes(column) ? "ok" : "42501",
      );
      expect(await outcome(pools.worker, updateOf(t.table, column)), column).toBe("42501");
    }
  });

  it("refuses ledger_app an insert that names an ungranted column, and ledger_worker any insert", async () => {
    for (const column of t.columns.filter((name) => !t.insert.includes(name))) {
      expect(await outcome(pools.app, insertNaming(t.table, [...t.insert, column])), column).toBe("42501");
    }
    expect(await outcome(pools.worker, insertNaming(t.table, t.insert))).toBe("42501");
  });

  it.each(["app", "worker"] as const)("refuses DELETE and TRUNCATE to ledger_%s", async (who) => {
    expect(await outcome(pools[who], `DELETE FROM operational.${t.table}`)).toBe("42501");
    expect(await outcome(pools[who], `TRUNCATE operational.${t.table} CASCADE`)).toBe("42501");
  });
});

describe("the writes ledger_app needs, on real rows", () => {
  it("inserts with every granted column and updates every granted column", async () => {
    const [companyId, userId, clientId, siteId, contactId] = [
      randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(),
    ];
    await seedCompanies(pools.owner, companyId);
    await pools.owner.withClient((c) =>
      c.query("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]),
    );
    const app = async (sql: string, values: unknown[] = []) =>
      expect(await outcome(pools.app, sql, values), sql).toBe("ok");

    await app(
      `INSERT INTO operational.clients
         (company_id, client_id, name, email, phone, billing_address, payment_terms_days, created_by)
       VALUES ($1, $2, 'Acme', 'a@b.co', '1', 'Here', 30, $3)`,
      [companyId, clientId, userId],
    );
    await app(
      `UPDATE operational.clients SET name = 'B', status = 'inactive', email = NULL, phone = NULL,
         billing_address = NULL, payment_terms_days = NULL, updated_at = clock_timestamp() WHERE client_id = $1`,
      [clientId],
    );
    await app(
      `INSERT INTO operational.sites
         (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country,
          site_type, assigned_pm_id, access_notes, latitude, longitude, created_by)
       VALUES ($1, $2, $3, 'Depot', 'S', 'C', 'P', 'GB', 'other', $4, 'n', 1, 2, $4)`,
      [companyId, siteId, clientId, userId],
    );
    await app(
      `INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
       VALUES ($1, $2, $3, 'site', 'Sam', 'Porter', '1', 'a@b.co', $4)`,
      [companyId, contactId, siteId, userId],
    );
    await app(
      `UPDATE operational.site_contacts SET kind = 'emergency', name = 'S', role = NULL, phone = NULL, email = NULL,
         removed_at = clock_timestamp(), removed_by = $2, updated_at = clock_timestamp() WHERE contact_id = $1`,
      [contactId, userId],
    );
    // The app takes the row locks of §4.10, which need an UPDATE privilege.
    await app("SELECT 1 FROM operational.clients WHERE client_id = $1 FOR SHARE", [clientId]);
    await app("SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE", [siteId]);
    await app(
      `UPDATE operational.sites SET name = 'D', address_street = 'T', address_city = 'D', address_postcode = 'Q',
         address_country = 'IE', site_type = 'office', status = 'archived', assigned_pm_id = NULL, access_notes = NULL,
         latitude = NULL, longitude = NULL, archived_at = clock_timestamp(), archived_by = $2,
         updated_at = clock_timestamp() WHERE site_id = $1`,
      [siteId, userId],
    );
    await app(
      `INSERT INTO operational.worker_profiles (company_id, user_id, classification, profile_label, created_by)
       VALUES ($1, $2, 'employee', 'x', $2)`,
      [companyId, userId],
    );
    await app("SELECT 1 FROM operational.worker_profiles WHERE user_id = $1 FOR NO KEY UPDATE", [userId]);
    await app(
      `UPDATE operational.worker_profiles SET classification = 'contractor', profile_label = NULL,
         updated_at = clock_timestamp() WHERE user_id = $1`,
      [userId],
    );
    await app(
      "INSERT INTO operational.pm_profiles (company_id, user_id, profile_label, created_by) VALUES ($1, $2, 'x', $2)",
      [companyId, userId],
    );
    await app("UPDATE operational.pm_profiles SET profile_label = NULL, updated_at = clock_timestamp() WHERE user_id = $1", [
      userId,
    ]);
    await app(
      `INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by)
       VALUES ($1, gen_random_uuid(), $2, 10, 'GBP', $2)`,
      [companyId, userId],
    );
    await app(
      `INSERT INTO operational.previous_addresses (company_id, address_id, client_id, site_id, billing_address,
         address_street, address_city, address_postcode, address_country, replaced_by)
       VALUES ($1, gen_random_uuid(), $2, NULL, 'Here', NULL, NULL, NULL, NULL, $3)`,
      [companyId, clientId, userId],
    );
  });
});

describe("the privilege list of the schema", () => {
  const lines = async (sql: string) =>
    pools.owner.withClient(async (c) => (await c.query(sql)).rows.map((row: { line: string }) => row.line));

  it("grants the schema to ledger_app only, and no table-wide write to anyone", async () => {
    expect(
      await lines(
        `SELECT coalesce(r.rolname, 'PUBLIC') || ' ' || a.privilege_type AS line
           FROM pg_namespace n, aclexplode(n.nspacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE n.nspname = 'operational' AND a.grantee <> n.nspowner ORDER BY 1`,
      ),
    ).toEqual(["ledger_app USAGE"]);
    expect(
      await lines(
        `SELECT c.relname || ' ' || coalesce(r.rolname, 'PUBLIC') || ' ' || a.privilege_type AS line
           FROM pg_class c, aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.relnamespace = 'operational'::regnamespace AND a.grantee <> c.relowner
          ORDER BY c.relname COLLATE "C", 1`,
      ),
    ).toEqual([...TABLES].map((t) => t.table).sort().map((name) => `${name} ledger_app SELECT`));
  });

  it("grants exactly the listed columns", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || r.rolname || ' ' || g.privilege_type || ' ' || a.attname AS line
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid,
              aclexplode(a.attacl) g JOIN pg_roles r ON r.oid = g.grantee
        WHERE c.relnamespace = 'operational'::regnamespace`,
    );
    const expected = TABLES.flatMap((t) => [
      ...t.insert.map((column) => `${t.table} ledger_app INSERT ${column}`),
      ...t.update.map((column) => `${t.table} ledger_app UPDATE ${column}`),
    ]);
    expect(actual.sort()).toEqual(expected.sort());
  });
});
