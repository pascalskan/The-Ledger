import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, type DbPool, type TestPools } from "../../../platform/testing/index";

// G1-06, and the write half of G1-10 (Phase 1 spec §3.5, §9.3): what each runtime role can really
// do, tried as that role, and the complete privilege list of the schema.

let pools: TestPools;
let companyId: string;
let planId: string;

beforeAll(async () => {
  pools = createTestPools();
  const owner = (sql: string, values: unknown[]) => pools.owner.withClient((client) => client.query(sql, values));
  const plan = await owner("INSERT INTO tenant.plans (code, name) VALUES ($1, 'Probe') RETURNING plan_id", [
    `g_${randomBytes(8).toString("hex")}`,
  ]);
  planId = plan.rows[0].plan_id as string;
  companyId = randomUUID();
  await owner("INSERT INTO tenant.companies (company_id, name) VALUES ($1, 'Acme')", [companyId]);
  await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Acme', 'GBP')", [
    companyId,
  ]);
  await owner("INSERT INTO tenant.subscriptions (company_id, plan_id) VALUES ($1, $2)", [companyId, planId]);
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

const TABLES = [
  {
    table: "plans",
    columns: ["plan_id", "code", "name", "feature_flags", "limits", "is_active", "created_at"],
    insert: [] as string[],
    update: [] as string[],
    workerReads: ["plan_id", "code", "name", "feature_flags", "limits", "is_active", "created_at"],
  },
  {
    table: "companies",
    columns: [
      "company_id", "name", "status", "is_demo", "lifecycle_version", "status_changed_at", "terminated_at", "created_at",
    ],
    insert: ["company_id", "name", "is_demo"],
    update: ["status", "lifecycle_version", "status_changed_at", "terminated_at"],
    workerReads: [
      "company_id", "name", "status", "is_demo", "lifecycle_version", "status_changed_at", "terminated_at", "created_at",
    ],
  },
  {
    table: "subscriptions",
    columns: ["subscription_id", "company_id", "plan_id", "created_at", "updated_at"],
    insert: ["company_id", "plan_id"],
    update: ["plan_id", "updated_at"],
    workerReads: ["subscription_id", "company_id", "plan_id", "created_at", "updated_at"],
  },
  {
    table: "configurations",
    columns: [
      "company_id", "legal_name", "address", "contact_email", "contact_phone", "website", "default_currency",
      "updated_by", "created_at", "updated_at",
    ],
    insert: [
      "company_id", "legal_name", "address", "contact_email", "contact_phone", "website", "default_currency",
    ],
    update: ["legal_name", "address", "contact_email", "contact_phone", "website", "updated_by", "updated_at"],
    workerReads: ["company_id", "legal_name", "default_currency"],
  },
];

// A privilege is checked before any row is touched, so these probes change nothing: the insert
// names the columns and takes their defaults only if allowed (a permitted one is proved with real
// rows below), and the update matches no row.
const insertNaming = (table: string, columns: readonly string[]) =>
  `INSERT INTO tenant.${table} (${columns.join(", ")}) VALUES (${columns.map(() => "DEFAULT").join(", ")})`;
const updateOf = (table: string, column: string) => `UPDATE tenant.${table} SET ${column} = DEFAULT WHERE false`;

describe.each(TABLES)("tenant.$table as the runtime roles", ({ table, columns, insert, update, workerReads }) => {
  it("lets ledger_app read every column", async () => {
    expect(await outcome(pools.app, `SELECT * FROM tenant.${table}`)).toBe("ok");
    for (const column of columns) {
      expect(await outcome(pools.app, `SELECT ${column} FROM tenant.${table}`), column).toBe("ok");
    }
  });

  it("lets ledger_worker read exactly its columns", async () => {
    for (const column of columns) {
      expect(await outcome(pools.worker, `SELECT ${column} FROM tenant.${table}`), column).toBe(
        workerReads.includes(column) ? "ok" : "42501",
      );
    }
    expect(await outcome(pools.worker, `SELECT * FROM tenant.${table}`)).toBe(
      workerReads.length === columns.length ? "ok" : "42501",
    );
  });

  it("lets ledger_app update only the granted columns", async () => {
    for (const column of columns) {
      expect(await outcome(pools.app, updateOf(table, column)), column).toBe(update.includes(column) ? "ok" : "42501");
    }
  });

  it("refuses an insert by ledger_app that names any ungranted column", async () => {
    for (const column of columns.filter((name) => !insert.includes(name))) {
      expect(await outcome(pools.app, insertNaming(table, [...insert, column])), column).toBe("42501");
    }
  });

  it("refuses every insert and update by ledger_worker", async () => {
    for (const column of columns) {
      expect(await outcome(pools.worker, insertNaming(table, [column])), `insert ${column}`).toBe("42501");
      expect(await outcome(pools.worker, updateOf(table, column)), `update ${column}`).toBe("42501");
    }
  });

  it.each(["app", "worker"] as const)("refuses DELETE and TRUNCATE to ledger_%s", async (who) => {
    expect(await outcome(pools[who], `DELETE FROM tenant.${table}`)).toBe("42501");
    expect(await outcome(pools[who], `TRUNCATE tenant.${table}`)).toBe("42501");
  });
});

describe("the writes ledger_app needs, on real rows", () => {
  it("inserts with every granted column and updates every granted column", async () => {
    const id = randomUUID();
    const app = (sql: string, values: unknown[]) => outcome(pools.app, sql, values);

    expect(await app("INSERT INTO tenant.companies (company_id, name, is_demo) VALUES ($1, 'Acme', true)", [id])).toBe("ok");
    expect(
      await app(
        `INSERT INTO tenant.configurations
           (company_id, legal_name, address, contact_email, contact_phone, website, default_currency)
         VALUES ($1, 'Acme', '1 High St', 'a@b.co', '123', 'https://x.co', 'GBP')`,
        [id],
      ),
    ).toBe("ok");
    expect(await app("INSERT INTO tenant.subscriptions (company_id, plan_id) VALUES ($1, $2)", [id, planId])).toBe("ok");

    // `updated_by` must name a user of this company (Phase 2 spec §3.10).
    const user = randomUUID();
    const seeded = "INSERT INTO identity.users (user_id, company_id, display_name) VALUES ($1, $2, 'Test user')";
    expect(await outcome(pools.owner, seeded, [user, id])).toBe("ok");

    // Before the lifecycle change below: a terminated company's rows are frozen.
    expect(
      await app(
        `UPDATE tenant.configurations
            SET legal_name = 'Acme Ltd', address = '2 Low Rd', contact_email = 'c@d.co', contact_phone = '456',
                website = 'https://y.co', updated_by = $2, updated_at = clock_timestamp()
          WHERE company_id = $1`,
        [id, user],
      ),
    ).toBe("ok");
    expect(
      await app("UPDATE tenant.subscriptions SET plan_id = $2, updated_at = clock_timestamp() WHERE company_id = $1", [
        id,
        planId,
      ]),
    ).toBe("ok");
    expect(
      await app(
        `UPDATE tenant.companies
            SET status = 'terminated', lifecycle_version = lifecycle_version + 1,
                status_changed_at = clock_timestamp(), terminated_at = clock_timestamp()
          WHERE company_id = $1`,
        [id],
      ),
    ).toBe("ok");
  });

  it.each(["status", "lifecycle_version", "terminated_at", "created_at"])(
    "cannot create a company naming %s",
    async (column) => {
      const value = { status: "'active'", lifecycle_version: "1", terminated_at: "NULL", created_at: "now()" }[column];
      expect(
        await outcome(pools.app, `INSERT INTO tenant.companies (company_id, name, ${column}) VALUES ($1, 'Acme', ${value})`, [
          randomUUID(),
        ]),
      ).toBe("42501");
    },
  );

  it("cannot write a plan (G1-10)", async () => {
    expect(await outcome(pools.app, "INSERT INTO tenant.plans (code, name) VALUES ('probe_app', 'Probe')")).toBe("42501");
    expect(await outcome(pools.app, "UPDATE tenant.plans SET is_active = false WHERE plan_id = $1", [planId])).toBe("42501");
    expect(await outcome(pools.app, "DELETE FROM tenant.plans WHERE plan_id = $1", [planId])).toBe("42501");
  });
});

describe("the complete privilege list of the schema", () => {
  it("is exactly the specified one, to any role or PUBLIC", async () => {
    // Every privilege held by anyone but the owner, on the schema, its relations, their columns
    // and its functions. A missing ACL means the built-in default, so that is expanded too.
    const result = await pools.owner.withClient((client) =>
      client.query(
        `WITH acls (object, owner, acl) AS (
           SELECT 'schema', nspowner, coalesce(nspacl, acldefault('n', nspowner))
             FROM pg_namespace WHERE nspname = 'tenant'
           UNION ALL
           SELECT relname::text, relowner, coalesce(relacl, acldefault('r', relowner))
             FROM pg_class WHERE relnamespace = 'tenant'::regnamespace AND relkind <> 'i'
           UNION ALL
           SELECT c.relname || '.' || a.attname, c.relowner, a.attacl
             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relnamespace = 'tenant'::regnamespace AND a.attacl IS NOT NULL
           UNION ALL
           SELECT proname || '()', proowner, coalesce(proacl, acldefault('f', proowner))
             FROM pg_proc WHERE pronamespace = 'tenant'::regnamespace
           UNION ALL
           SELECT 'default privileges', defaclrole, defaclacl
             FROM pg_default_acl WHERE defaclnamespace = 'tenant'::regnamespace
         )
         SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE g.grantee::regrole::text END
                || ' ' || g.privilege_type || ' ' || acls.object
                || CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END AS line
           FROM acls, aclexplode(acls.acl) g
          WHERE g.grantee <> acls.owner`,
      ),
    );

    const runtime = [
      "USAGE schema",
      "SELECT plans",
      "SELECT companies",
      "SELECT subscriptions",
      "SELECT configurations.company_id",
      "SELECT configurations.legal_name",
      "SELECT configurations.default_currency",
    ];
    const app = ["SELECT configurations"];
    for (const { table, insert, update } of TABLES) {
      app.push(...insert.map((column) => `INSERT ${table}.${column}`));
      app.push(...update.map((column) => `UPDATE ${table}.${column}`));
    }
    const expected = [
      ...runtime.map((privilege) => `ledger_runtime ${privilege}`),
      ...app.map((privilege) => `ledger_app ${privilege}`),
    ];

    expect(result.rows.map((row: { line: string }) => row.line).sort()).toEqual(expected.sort());
  });
});
