import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, type TestPools } from "../../../platform/testing/index";

// G1-04 and the CHECKs of G1-05 (Phase 1 spec §9.3), against the migrated test database. Rows are
// written as the owner, so that grants cannot mask a constraint.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

async function rows<T = Record<string, string>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

async function lines(sql: string): Promise<string[]> {
  return (await rows<{ line: string }>(sql)).map((row) => row.line);
}

type Row = Record<string, unknown>;

/** Inserts one row and returns it. Table and column names are fixed text from this file. */
async function insert(table: string, row: Row): Promise<Record<string, unknown>> {
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const [inserted] = await rows<Record<string, unknown>>(
    `INSERT INTO tenant.${table} (${columns.join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
    Object.values(row),
  );
  return inserted;
}

/** The SQLSTATE and constraint that refused the insert, or "accepted". */
async function outcome(table: string, row: Row): Promise<string> {
  try {
    await insert(table, row);
    return "accepted";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return `${code} ${constraint}`;
  }
}

const uniqueCode = () => `t_${randomBytes(8).toString("hex")}`;

const planRow = (change: Row = {}): Row => ({ code: uniqueCode(), name: "Probe", ...change });
const companyRow = (change: Row = {}): Row => ({ name: "Acme", ...change });

async function newCompany(): Promise<string> {
  return (await insert("companies", companyRow())).company_id as string;
}
async function newPlan(): Promise<string> {
  return (await insert("plans", planRow())).plan_id as string;
}
async function configurationRow(change: Row = {}): Promise<Row> {
  return { company_id: await newCompany(), legal_name: "Acme Ltd", default_currency: "GBP", ...change };
}

describe("the tenant schema (G1-04)", () => {
  it("holds exactly four tables, their indexes and nothing else", async () => {
    expect(
      await lines(
        `SELECT c.relkind::text || ' ' || c.relname AS line
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'tenant' ORDER BY 1`,
      ),
    ).toEqual([
      "i companies_pkey",
      "i configurations_pkey",
      "i plans_code_key",
      "i plans_pkey",
      "i subscriptions_company_id_key",
      "i subscriptions_pkey",
      "r companies",
      "r configurations",
      "r plans",
      "r subscriptions",
    ]);
    // The four functions of §3.6, and no types beyond the tables' own row and array types.
    expect(
      await lines(
        `SELECT p.proname::text AS line FROM pg_proc p WHERE p.pronamespace = 'tenant'::regnamespace
         UNION ALL
         SELECT t.typname::text FROM pg_type t
          WHERE t.typnamespace = 'tenant'::regnamespace AND t.typrelid = 0 AND t.typcategory <> 'A'
         ORDER BY 1`,
      ),
    ).toEqual(["enforce_company_rules", "refuse_delete", "refuse_immutable_change", "require_company_state"]);
  });

  it("has the specified columns, types, nullability and defaults", async () => {
    expect(
      await lines(
        `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                || CASE WHEN a.attnotnull THEN ' not null' ELSE ' null' END
                || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
           FROM pg_attribute a
           JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
           JOIN pg_namespace n ON n.oid = c.relnamespace
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE n.nspname = 'tenant' AND a.attnum > 0 AND NOT a.attisdropped
          ORDER BY c.relname, a.attnum`,
      ),
    ).toEqual([
      "companies.company_id uuid not null default gen_random_uuid()",
      "companies.name text not null",
      "companies.status text not null default 'active'::text",
      "companies.is_demo boolean not null default false",
      "companies.lifecycle_version integer not null default 1",
      "companies.status_changed_at timestamp with time zone not null default now()",
      "companies.terminated_at timestamp with time zone null",
      "companies.created_at timestamp with time zone not null default now()",
      "configurations.company_id uuid not null",
      "configurations.legal_name text not null",
      "configurations.address text null",
      "configurations.contact_email text null",
      "configurations.contact_phone text null",
      "configurations.website text null",
      "configurations.default_currency text not null",
      "configurations.updated_by uuid null",
      "configurations.created_at timestamp with time zone not null default now()",
      "configurations.updated_at timestamp with time zone not null default now()",
      "plans.plan_id uuid not null default gen_random_uuid()",
      "plans.code text not null",
      "plans.name text not null",
      "plans.feature_flags jsonb not null default '{}'::jsonb",
      "plans.limits jsonb not null default '{}'::jsonb",
      "plans.is_active boolean not null default true",
      "plans.created_at timestamp with time zone not null default now()",
      "subscriptions.subscription_id uuid not null default gen_random_uuid()",
      "subscriptions.company_id uuid not null",
      "subscriptions.plan_id uuid not null",
      "subscriptions.created_at timestamp with time zone not null default now()",
      "subscriptions.updated_at timestamp with time zone not null default now()",
    ]);
  });

  it("has exactly the named constraints", async () => {
    expect(
      await lines(
        `SELECT c.relname || ' ' || k.contype::text || ' ' || k.conname AS line
           FROM pg_constraint k
           JOIN pg_class c ON c.oid = k.conrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'tenant' AND k.contype <> 'n'
          ORDER BY c.relname, k.conname`,
      ),
    ).toEqual([
      "companies c companies_lifecycle_version_check",
      "companies c companies_name_check",
      "companies p companies_pkey",
      "companies c companies_status_check",
      "companies c companies_terminated_at_check",
      "configurations c configurations_address_check",
      "configurations f configurations_company_id_fkey",
      "configurations c configurations_contact_email_check",
      "configurations c configurations_contact_phone_check",
      "configurations c configurations_default_currency_check",
      "configurations c configurations_legal_name_check",
      "configurations p configurations_pkey",
      "configurations f configurations_updated_by_fkey",
      "configurations c configurations_website_check",
      "plans c plans_code_check",
      "plans u plans_code_key",
      "plans c plans_feature_flags_check",
      "plans c plans_limits_check",
      "plans c plans_name_check",
      "plans p plans_pkey",
      "subscriptions f subscriptions_company_id_fkey",
      "subscriptions u subscriptions_company_id_key",
      "subscriptions p subscriptions_pkey",
      "subscriptions f subscriptions_plan_id_fkey",
    ]);
  });

  it("keys and references the specified columns, restricting deletes", async () => {
    expect(
      await lines(
        `SELECT k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
           FROM pg_constraint k
           JOIN pg_namespace n ON n.oid = k.connamespace
          WHERE n.nspname = 'tenant' AND k.contype IN ('p', 'u', 'f')
          ORDER BY k.conname`,
      ),
    ).toEqual([
      "companies_pkey PRIMARY KEY (company_id)",
      "configurations_company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT",
      "configurations_pkey PRIMARY KEY (company_id)",
      "configurations_updated_by_fkey FOREIGN KEY (company_id, updated_by) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT",
      "plans_code_key UNIQUE (code)",
      "plans_pkey PRIMARY KEY (plan_id)",
      "subscriptions_company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT",
      "subscriptions_company_id_key UNIQUE (company_id)",
      "subscriptions_pkey PRIMARY KEY (subscription_id)",
      "subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES tenant.plans(plan_id) ON DELETE RESTRICT",
    ]);
  });
});

const astral = "\u{1F600}";
const REFUSED_CHARACTERS = ["\u0001", "\t", "\n", "\u001f", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029"];
// Ordinary text, including the neighbours of each forbidden range.
const ACCEPTED_TEXT = ["Jos\u00e9 Caf\u00e9", "Acme \u{1F600}", "a~b", "a\u00a0b", "a\u2027b", "a\u202ab"];

const FREE_TEXT = [
  { column: "plans.name", constraint: "plans_name_check", max: 100, row: async (v: string) => planRow({ name: v }) },
  { column: "companies.name", constraint: "companies_name_check", max: 200, row: async (v: string) => companyRow({ name: v }) },
  {
    column: "configurations.legal_name",
    constraint: "configurations_legal_name_check",
    max: 200,
    row: (v: string) => configurationRow({ legal_name: v }),
  },
  {
    column: "configurations.address",
    constraint: "configurations_address_check",
    max: 500,
    row: (v: string) => configurationRow({ address: v }),
  },
];

describe.each(FREE_TEXT)("free text: $column (G1-05)", ({ column, constraint, max, row }) => {
  const table = column.split(".")[0];
  const check = async (value: string) => outcome(table, await row(value));
  const refused = `23514 ${constraint}`;

  it("accepts from one character to the maximum, counted in characters", async () => {
    expect(await check("a")).toBe("accepted");
    expect(await check("a".repeat(max))).toBe("accepted");
    expect(await check(astral.repeat(max))).toBe("accepted");
    expect(await check("")).toBe(refused);
    expect(await check("a".repeat(max + 1))).toBe(refused);
  });

  it("refuses leading and trailing spaces", async () => {
    expect(await check(" Acme")).toBe(refused);
    expect(await check("Acme ")).toBe(refused);
    expect(await check("Acme Ltd")).toBe("accepted");
  });

  it("refuses every forbidden character, inside and at either end", async () => {
    for (const character of REFUSED_CHARACTERS) {
      for (const value of [`a${character}b`, `${character}ab`, `ab${character}`]) {
        expect(await check(value), JSON.stringify(value)).toBe(refused);
      }
    }
  });

  it("accepts accented letters, emoji and the characters next to the forbidden ranges", async () => {
    for (const value of ACCEPTED_TEXT) expect(await check(value), JSON.stringify(value)).toBe("accepted");
  });
});

describe("plans (G1-05)", () => {
  it("checks the code", async () => {
    const suffix = uniqueCode();
    const long = `${suffix}${"a".repeat(50 - suffix.length)}`;
    expect(await outcome("plans", planRow({ code: long }))).toBe("accepted");
    expect(await outcome("plans", planRow({ code: `${long}a` }))).toBe("23514 plans_code_check");
    expect(await outcome("plans", planRow({ code: `q${suffix.slice(-1)}` }))).toBe("accepted");
    for (const code of ["q", "Standard", "1abc", "_abc", "a-b", "ab\n"]) {
      expect(await outcome("plans", planRow({ code })), code).toBe("23514 plans_code_check");
    }
  });

  it("keeps codes unique", async () => {
    const code = uniqueCode();
    expect(await outcome("plans", planRow({ code }))).toBe("accepted");
    expect(await outcome("plans", planRow({ code }))).toBe("23505 plans_code_key");
  });

  it.each(["feature_flags", "limits"])("requires %s to be a JSON object", async (column) => {
    expect(await outcome("plans", planRow({ [column]: "{}" }))).toBe("accepted");
    for (const value of ["[]", "1", '"x"', "null"]) {
      expect(await outcome("plans", planRow({ [column]: value })), value).toBe(`23514 plans_${column}_check`);
    }
  });
});

describe("companies (G1-05)", () => {
  it("allows the three statuses only, with terminated_at exactly when terminated", async () => {
    const terminatedAt = new Date();
    expect(await outcome("companies", companyRow({ status: "active" }))).toBe("accepted");
    expect(await outcome("companies", companyRow({ status: "suspended" }))).toBe("accepted");
    expect(await outcome("companies", companyRow({ status: "terminated", terminated_at: terminatedAt }))).toBe("accepted");
    expect(await outcome("companies", companyRow({ status: "deleted" }))).toBe("23514 companies_status_check");
    expect(await outcome("companies", companyRow({ status: "terminated" }))).toBe("23514 companies_terminated_at_check");
    for (const status of ["active", "suspended"]) {
      expect(await outcome("companies", companyRow({ status, terminated_at: terminatedAt }))).toBe(
        "23514 companies_terminated_at_check",
      );
    }
  });

  it("starts lifecycle_version at one or more", async () => {
    expect(await outcome("companies", companyRow({ lifecycle_version: 1 }))).toBe("accepted");
    expect(await outcome("companies", companyRow({ lifecycle_version: 0 }))).toBe(
      "23514 companies_lifecycle_version_check",
    );
  });
});

describe("configurations (G1-05)", () => {
  const PATTERNS = [
    {
      column: "contact_email",
      accepted: ["a@b.co", `${"a".repeat(249)}@b.co`],
      refused: [`${"a".repeat(250)}@b.co`, "a@b", "@b.co", "a@.", " a@b.co", "a@b.co ", "a b@c.co", "a@b@c.co", "a@b.co\n"],
    },
    {
      column: "contact_phone",
      accepted: ["+44 (0)20 7946-0000", "1./2", "9".repeat(40)],
      refused: ["9".repeat(41), "07x", "", "1\n2", "1\t2"],
    },
    {
      column: "website",
      accepted: ["http://x", "https://example.com/a?b=c", `https://${"a".repeat(292)}`],
      refused: [`https://${"a".repeat(293)}`, "ftp://x", "https://a b", "https://", "HTTPS://x", " https://x", "https://x\n"],
    },
    { column: "default_currency", accepted: ["GBP", "ZZZ"], refused: ["gbp", "GBPP", "GB", "G1P", "GBP "] },
  ];

  it.each(PATTERNS)("checks $column", async ({ column, accepted, refused }) => {
    for (const value of accepted) {
      expect(await outcome("configurations", await configurationRow({ [column]: value })), JSON.stringify(value)).toBe(
        "accepted",
      );
    }
    for (const value of refused) {
      expect(await outcome("configurations", await configurationRow({ [column]: value })), JSON.stringify(value)).toBe(
        `23514 configurations_${column}_check`,
      );
    }
  });

  it("belongs to an existing company, one each", async () => {
    const row = await configurationRow();
    expect(await outcome("configurations", row)).toBe("accepted");
    expect(await outcome("configurations", row)).toBe("23505 configurations_pkey");
    expect(await outcome("configurations", { ...row, company_id: randomUUID() })).toBe(
      "23503 configurations_company_id_fkey",
    );
  });
});

describe("configurations.updated_by (Phase 2 spec §3.10)", () => {
  async function newUser(companyId: string): Promise<string> {
    const [user] = await rows<{ user_id: string }>(
      "INSERT INTO identity.users (company_id, display_name) VALUES ($1, 'Probe') RETURNING user_id",
      [companyId],
    );
    return user.user_id;
  }

  it("is empty or a user of the configuration's own company", async () => {
    const own = await newCompany();
    const other = await newCompany();
    const row = { company_id: own, legal_name: "Acme Ltd", default_currency: "GBP" };
    const refused = "23503 configurations_updated_by_fkey";
    expect(await outcome("configurations", { ...row, updated_by: randomUUID() })).toBe(refused);
    expect(await outcome("configurations", { ...row, updated_by: await newUser(other) })).toBe(refused);
    expect(await outcome("configurations", { ...row, updated_by: await newUser(own) })).toBe("accepted");
    expect(await outcome("configurations", await configurationRow({ updated_by: null }))).toBe("accepted");
  });
});

describe("subscriptions (G1-05)", () => {
  it("is one per company, for an existing company and plan", async () => {
    const plan = await newPlan();
    const company = await newCompany();
    expect(await outcome("subscriptions", { company_id: company, plan_id: plan })).toBe("accepted");
    expect(await outcome("subscriptions", { company_id: company, plan_id: plan })).toBe(
      "23505 subscriptions_company_id_key",
    );
    expect(await outcome("subscriptions", { company_id: randomUUID(), plan_id: plan })).toBe(
      "23503 subscriptions_company_id_fkey",
    );
    expect(await outcome("subscriptions", { company_id: await newCompany(), plan_id: randomUUID() })).toBe(
      "23503 subscriptions_plan_id_fkey",
    );
  });
});
