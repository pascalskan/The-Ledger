import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The catalogue of §3.2 to §3.5 and §3.12 (G3-01, G3-06), then each CHECK and composite key on a
// bad row (G3-05, G3-07). Rows are written as the owner, so that grants cannot mask a constraint.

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

/** The SQLSTATE and constraint that refused the insert, or "accepted". Names are fixed text here. */
async function outcome(table: string, row: Row): Promise<string> {
  const columns = Object.keys(row);
  try {
    await rows(
      `INSERT INTO operational.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
    return "accepted";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return `${code} ${constraint}`;
  }
}

async function add(table: string, row: Row): Promise<void> {
  expect(await outcome(table, row), table).toBe("accepted");
}

type Company = { id: string; userId: string };

/** A company and one user of it, who is every person the rows name. */
async function company(): Promise<Company> {
  const [id, userId] = [randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, id);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [id, userId]);
  return { id, userId };
}

const client = (c: Company, change: Row = {}): Row => ({
  company_id: c.id,
  client_id: randomUUID(),
  name: "Acme",
  created_by: c.userId,
  ...change,
});

const site = (c: Company, clientId: unknown, change: Row = {}): Row => ({
  company_id: c.id,
  site_id: randomUUID(),
  client_id: clientId,
  name: "Depot",
  address_street: "1 High Street",
  address_city: "Leeds",
  address_postcode: "LS1 1AA",
  address_country: "GB",
  site_type: "office",
  created_by: c.userId,
  ...change,
});

const contact = (c: Company, siteId: unknown, change: Row = {}): Row => ({
  company_id: c.id,
  contact_id: randomUUID(),
  site_id: siteId,
  kind: "site",
  name: "Sam",
  created_by: c.userId,
  ...change,
});

const profile = (c: Company, change: Row = {}): Row => ({
  company_id: c.id,
  user_id: c.userId,
  classification: "employee",
  created_by: c.userId,
  ...change,
});

const rate = (c: Company, change: Row = {}): Row => ({
  company_id: c.id,
  worker_id: c.userId,
  rate: "12.50",
  rate_currency: "GBP",
  set_by: c.userId,
  ...change,
});

const TABLES = ["clients", "pm_profiles", "previous_addresses", "site_contacts", "sites", "worker_profiles", "worker_rates"];
// Part 3.2's tables and their catalogue are in job-schema.db.test.ts.
const PART_3_1 = `(${TABLES.map((name) => `'operational.${name}'::regclass`).join(",")})`;

describe("the operational schema of part 3.1", () => {
  it("holds exactly these tables and indexes", async () => {
    expect(
      await lines(
        `SELECT c.relkind::text || ' ' || c.relname AS line
           FROM pg_class c WHERE c.relnamespace = 'operational'::regnamespace AND c.relkind <> 'S'
            AND coalesce((SELECT i.indrelid FROM pg_index i WHERE i.indexrelid = c.oid), c.oid) IN ${PART_3_1}
          ORDER BY c.relkind, c.relname COLLATE "C"`,
      ),
    ).toEqual([
      ...[
        "clients_company_id_status_client_id_idx",
        "clients_pkey",
        "pm_profiles_pkey",
        "previous_addresses_company_id_client_id_replaced_at_idx",
        "previous_addresses_company_id_site_id_replaced_at_idx",
        "previous_addresses_pkey",
        "site_contacts_company_id_site_id_contact_id_idx",
        "site_contacts_pkey",
        "sites_company_id_assigned_pm_id_site_id_idx",
        "sites_company_id_client_id_site_id_idx",
        "sites_pkey",
        "sites_site_id_client_id_key",
        "worker_profiles_pkey",
        "worker_rates_company_id_worker_id_set_at_idx",
        "worker_rates_pkey",
      ].map((name) => `i ${name}`),
      ...TABLES.map((name) => `r ${name}`),
    ]);
  });

  it("has the specified columns, types, nullability and defaults (the only money is in worker_rates)", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE ' null' END
              || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
              || CASE WHEN a.attidentity = 'a' THEN ' identity' ELSE '' END AS line
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.oid IN ${PART_3_1} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    const uuid = (name: string) => `${name} uuid not null`;
    const text = (name: string) => `${name} text not null`;
    const nullable = (name: string, type = "text") => `${name} ${type} null`;
    const stamped = (name: string) => `${name} ${time} not null default clock_timestamp()`;
    const made = [uuid("created_by"), stamped("created_at"), stamped("updated_at")];
    const status = "status text not null default 'active'::text";
    const expected: Record<string, string[]> = {
      clients: [
        uuid("client_id"), uuid("company_id"), text("name"), status, nullable("email"), nullable("phone"),
        nullable("billing_address"), nullable("payment_terms_days", "integer"), ...made,
        "switch_offs integer not null default 0",
      ],
      pm_profiles: [uuid("user_id"), uuid("company_id"), nullable("profile_label"), ...made],
      previous_addresses: [
        "address_id uuid not null default gen_random_uuid()", uuid("company_id"), nullable("client_id", "uuid"),
        nullable("site_id", "uuid"), nullable("billing_address"), nullable("address_street"), nullable("address_city"),
        nullable("address_postcode"), nullable("address_country"), uuid("replaced_by"), stamped("replaced_at"),
      ],
      site_contacts: [
        uuid("contact_id"), uuid("company_id"), uuid("site_id"), text("kind"), text("name"), nullable("role"),
        nullable("phone"), nullable("email"), nullable("removed_at", time), nullable("removed_by", "uuid"), ...made,
      ],
      sites: [
        uuid("site_id"), uuid("company_id"), uuid("client_id"), text("name"), text("address_street"),
        text("address_city"), text("address_postcode"), text("address_country"), text("site_type"), status,
        nullable("assigned_pm_id", "uuid"), nullable("access_notes"), nullable("latitude", "double precision"),
        nullable("longitude", "double precision"), nullable("archived_at", time), nullable("archived_by", "uuid"),
        ...made,
      ],
      worker_profiles: [uuid("user_id"), uuid("company_id"), text("classification"), nullable("profile_label"), ...made],
      worker_rates: [
        "rate_id uuid not null default gen_random_uuid()", uuid("company_id"), uuid("worker_id"),
        "rate numeric(10,2) not null", text("rate_currency"), uuid("set_by"), stamped("set_at"),
        "seq bigint not null identity",
      ],
    };
    expect(actual).toEqual(Object.entries(expected).flatMap(([table, list]) => list.map((c) => `${table}.${c}`)));
  });

  it("has the specified primary, unique and foreign keys, each holding company_id", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.oid IN ${PART_3_1} AND k.contype IN ('p','u','f')
        ORDER BY c.relname COLLATE "C", k.conname COLLATE "C"`,
    );
    const companyKey = "company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT";
    const userKey = (column: string) =>
      `${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;
    const key = (column: string, table: string, target: string) =>
      `${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES operational.${table}(company_id, ${target}) ON DELETE RESTRICT`;
    const primary = (column: string) => `pkey PRIMARY KEY (company_id, ${column})`;
    const expected: Record<string, string[]> = {
      clients: [companyKey, userKey("created_by"), primary("client_id")],
      pm_profiles: [companyKey, userKey("created_by"), primary("user_id"), userKey("user_id")],
      previous_addresses: [
        key("client_id", "clients", "client_id"), companyKey, primary("address_id"), userKey("replaced_by"),
        key("site_id", "sites", "site_id"),
      ],
      site_contacts: [
        companyKey, userKey("created_by"), primary("contact_id"), userKey("removed_by"), key("site_id", "sites", "site_id"),
      ],
      sites: [
        userKey("archived_by"), userKey("assigned_pm_id"), key("client_id", "clients", "client_id"), companyKey,
        userKey("created_by"), primary("site_id"), "site_id_client_id_key UNIQUE (company_id, site_id, client_id)",
      ],
      worker_profiles: [companyKey, userKey("created_by"), primary("user_id"), userKey("user_id")],
      worker_rates: [companyKey, primary("rate_id"), userKey("set_by"), key("worker_id", "worker_profiles", "user_id")],
    };
    expect(actual).toEqual(
      Object.entries(expected).flatMap(([table, list]) => list.map((tail) => `${table} ${table}_${tail}`)),
    );
  });

  it("has the specified checks", async () => {
    const actual = await lines(
      `SELECT k.conname AS line FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.oid IN ${PART_3_1} AND k.contype = 'c' ORDER BY k.conname COLLATE "C"`,
    );
    expect(actual).toEqual([
      "clients_billing_address_check", "clients_email_check", "clients_name_check",
      "clients_payment_terms_days_check", "clients_phone_check", "clients_status_check", "clients_switch_offs_check",
      "pm_profiles_profile_label_check",
      "previous_addresses_address_check", "previous_addresses_target_check",
      "site_contacts_email_check", "site_contacts_kind_check", "site_contacts_name_check",
      "site_contacts_phone_check", "site_contacts_removed_check", "site_contacts_role_check",
      "sites_access_notes_check", "sites_address_check", "sites_archived_check", "sites_coordinates_check",
      "sites_name_check", "sites_site_type_check", "sites_status_check",
      "worker_profiles_classification_check", "worker_profiles_profile_label_check",
      "worker_rates_rate_check", "worker_rates_rate_currency_check",
    ]);
  });
});

const oldAddress = (c: Company, change: Row): Row => ({ company_id: c.id, replaced_by: c.userId, ...change });
const oldSite = { address_street: "S", address_city: "C", address_postcode: "P", address_country: "GB" };

describe("the CHECK constraints, on bad rows", () => {
  const long = (n: number) => "a".repeat(n);
  const email = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;

  it("accepts every value at its limit", async () => {
    const c = await company();
    const clientId = randomUUID();
    const siteId = randomUUID();
    await add("clients", client(c, {
      client_id: clientId, name: long(200), email: email(254), phone: "1".repeat(40), billing_address: long(500),
      payment_terms_days: 365,
    }));
    await add("sites", site(c, clientId, {
      site_id: siteId, name: long(200), address_street: long(200), address_city: long(100),
      address_postcode: long(20), access_notes: `${long(1999)}\n${long(2000)}`, latitude: -90, longitude: 180,
    }));
    await add("site_contacts", contact(c, siteId, { role: long(100), phone: "+44 (0)1-2./3", email: "a@b.co" }));
    await add("worker_profiles", profile(c, { profile_label: long(50) }));
    await add("pm_profiles", { company_id: c.id, user_id: c.userId, profile_label: long(50), created_by: c.userId });
    await add("worker_rates", rate(c, { rate: "99999999.99" }));
    await add("previous_addresses", oldAddress(c, { client_id: clientId, billing_address: long(500) }));
    await add("previous_addresses", oldAddress(c, {
      site_id: siteId, address_street: long(200), address_city: long(100), address_postcode: long(20),
      address_country: "IE",
    }));
  });

  it("refuses each bad value by name", async () => {
    const c = await company();
    const clientId = randomUUID();
    const siteId = randomUUID();
    await add("clients", client(c, { client_id: clientId }));
    await add("sites", site(c, clientId, { site_id: siteId }));
    await add("worker_profiles", profile(c));
    const archived = new Date();
    const bad: [string, (change: Row) => Row, [string, Row][]][] = [
      ["clients", (change) => client(c, change), [
        ["name", { name: "" }], ["name", { name: long(201) }], ["name", { name: " a" }], ["name", { name: "a\nb" }],
        ["name", { name: "a\u2028b" }], ["status", { status: "archived" }],
        ["email", { email: email(255) }], ["email", { email: "a@b" }], ["email", { email: "" }],
        ["phone", { phone: "1".repeat(41) }], ["phone", { phone: "x" }], ["phone", { phone: "" }],
        ["billing_address", { billing_address: long(501) }], ["billing_address", { billing_address: "a\nb" }],
        ["billing_address", { billing_address: "" }],
        ["payment_terms_days", { payment_terms_days: -1 }], ["payment_terms_days", { payment_terms_days: 366 }],
      ]],
      ["sites", (change) => site(c, clientId, change), [
        ["name", { name: long(201) }],
        ["address", { address_street: "" }], ["address", { address_street: long(201) }],
        ["address", { address_city: long(101) }], ["address", { address_postcode: long(21) }],
        ["address", { address_city: "a\tb" }], ["address", { address_country: "gb" }],
        ["address", { address_country: "GBR" }], ["site_type", { site_type: "shop" }],
        // An unknown status breaks the status rule; "archived" without its time breaks the archive rule.
        ["status", { status: "closed" }], ["archived", { status: "archived" }],
        ["archived", { archived_at: archived, archived_by: c.userId }],
        ["archived", { status: "archived", archived_at: archived }],
        ["access_notes", { access_notes: long(4001) }], ["access_notes", { access_notes: "a\r\nb" }],
        ["access_notes", { access_notes: "a\tb" }], ["access_notes", { access_notes: "" }],
        ["coordinates", { latitude: 1 }], ["coordinates", { longitude: 1 }],
        ["coordinates", { latitude: 90.1, longitude: 0 }], ["coordinates", { latitude: 0, longitude: -180.1 }],
        ["coordinates", { latitude: "NaN", longitude: 0 }],
      ]],
      ["site_contacts", (change) => contact(c, siteId, change), [
        ["kind", { kind: "other" }], ["name", { name: long(201) }], ["role", { role: long(101) }],
        ["role", { role: "" }], ["phone", { phone: "abc" }], ["email", { email: "a b@c.de" }],
        ["removed", { removed_at: archived }], ["removed", { removed_by: c.userId }],
      ]],
      ["worker_profiles", (change) => profile(c, change), [
        ["classification", { classification: "subcontractor" }], ["profile_label", { profile_label: long(51) }],
      ]],
      ["pm_profiles", (change) => ({ company_id: c.id, user_id: c.userId, created_by: c.userId, ...change }), [
        ["profile_label", { profile_label: "" }],
      ]],
      ["worker_rates", (change) => rate(c, change), [
        ["rate", { rate: "0" }], ["rate", { rate: "-1" }], ["rate", { rate: "NaN" }],
        ["rate_currency", { rate_currency: "EUR" }],
      ]],
    ];
    bad.push(
      ["previous_addresses", (change) => oldAddress(c, { client_id: clientId, billing_address: "B", ...change }), [
        ["address", { billing_address: null }], ["address", { billing_address: "" }],
        ["address", { billing_address: long(501) }], ["address", { billing_address: "a\nb" }],
        ["address", { address_city: "C" }], ["address", oldSite],
        ["target", { client_id: null }], ["target", { site_id: siteId }],
      ]],
      ["previous_addresses", (change) => oldAddress(c, { site_id: siteId, ...oldSite, ...change }), [
        ["address", { address_street: null }], ["address", { address_city: null }],
        ["address", { address_postcode: null }], ["address", { address_country: null }],
        ["address", { address_street: long(201) }], ["address", { address_city: long(101) }],
        ["address", { address_postcode: long(21) }], ["address", { address_country: "gb" }],
        ["address", { address_city: " C" }], ["address", { billing_address: "B" }], ["target", { site_id: null }],
      ]],
    );
    for (const [table, row, cases] of bad) {
      for (const [check, change] of cases) {
        expect(await outcome(table, row(change)), `${table} ${JSON.stringify(change)}`).toBe(
          `23514 ${table}_${check}_check`,
        );
      }
    }
  });
});

describe("no row can name another company's row (G3-05), and ids are a company's own (G3-07)", () => {
  it("refuses each reference across companies, by key name", async () => {
    const [a, b] = [await company(), await company()];
    const [clientId, siteId] = [randomUUID(), randomUUID()];
    await add("clients", client(b, { client_id: clientId }));
    await add("sites", site(b, clientId, { site_id: siteId }));
    await add("worker_profiles", profile(b));
    const own = randomUUID();
    await add("clients", client(a, { client_id: own }));
    const ownSite = randomUUID();
    await add("sites", site(a, own, { site_id: ownSite }));
    await add("worker_profiles", profile(a));

    const cases: [string, Row, string][] = [
      ["clients", client(a, { created_by: b.userId }), "clients_created_by_fkey"],
      ["sites", site(a, clientId), "sites_client_id_fkey"],
      ["sites", site(a, own, { assigned_pm_id: b.userId }), "sites_assigned_pm_id_fkey"],
      ["sites", site(a, own, { created_by: b.userId }), "sites_created_by_fkey"],
      ["sites", site(a, own, { status: "archived", archived_at: new Date(), archived_by: b.userId }), "sites_archived_by_fkey"],
      ["site_contacts", contact(a, siteId), "site_contacts_site_id_fkey"],
      ["previous_addresses", oldAddress(a, { client_id: clientId, billing_address: "B" }), "previous_addresses_client_id_fkey"],
      ["previous_addresses", oldAddress(a, { site_id: siteId, ...oldSite }), "previous_addresses_site_id_fkey"],
      ["previous_addresses", oldAddress(a, { client_id: own, billing_address: "B", replaced_by: b.userId }), "previous_addresses_replaced_by_fkey"],
      ["site_contacts", contact(a, ownSite, { created_by: b.userId }), "site_contacts_created_by_fkey"],
      ["site_contacts", contact(a, ownSite, { removed_at: new Date(), removed_by: b.userId }), "site_contacts_removed_by_fkey"],
      ["pm_profiles", { company_id: a.id, user_id: b.userId, created_by: a.userId }, "pm_profiles_user_id_fkey"],
      ["pm_profiles", { company_id: a.id, user_id: a.userId, created_by: b.userId }, "pm_profiles_created_by_fkey"],
      ["worker_rates", rate(a, { worker_id: b.userId }), "worker_rates_worker_id_fkey"],
      ["worker_rates", rate(a, { set_by: b.userId }), "worker_rates_set_by_fkey"],
    ];
    for (const [table, row, key] of cases) {
      expect(await outcome(table, row), key).toBe(`23503 ${key}`);
    }
  });

  it("refuses a worker profile for another company's user", async () => {
    const [a, b] = [await company(), await company()];
    expect(await outcome("worker_profiles", profile(a, { user_id: b.userId }))).toBe(
      "23503 worker_profiles_user_id_fkey",
    );
    expect(await outcome("worker_profiles", profile(a, { created_by: b.userId }))).toBe(
      "23503 worker_profiles_created_by_fkey",
    );
  });

  it("refuses a company that does not exist", async () => {
    const c = await company();
    expect(await outcome("clients", client(c, { company_id: randomUUID() }))).toMatch(/^23503 clients_(company_id|created_by)_fkey$/);
  });

  it("lets two companies use the same caller-made ids", async () => {
    const [clientId, siteId, contactId] = [randomUUID(), randomUUID(), randomUUID()];
    for (const c of [await company(), await company()]) {
      await add("clients", client(c, { client_id: clientId }));
      await add("sites", site(c, clientId, { site_id: siteId }));
      await add("site_contacts", contact(c, siteId, { contact_id: contactId }));
    }
  });
});
