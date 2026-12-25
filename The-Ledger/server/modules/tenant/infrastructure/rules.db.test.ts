import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, type DbPool, type TestPools } from "../../../platform/testing/index";

// The database rules and the seed (Phase 1 spec §3.6, §3.2): G1-07, G1-08, G1-09, the illegal
// transition of G1-06 and the seed read of G1-10. Each test that changes a status uses its own
// company.

let pools: TestPools;
let planId: string;
let otherPlanId: string;

beforeAll(async () => {
  pools = createTestPools();
  planId = await newPlan();
  otherPlanId = await newPlan();
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

async function newPlan(): Promise<string> {
  const [plan] = await owner<{ plan_id: string }>(
    "INSERT INTO tenant.plans (code, name) VALUES ($1, 'Probe') RETURNING plan_id",
    [`r_${randomBytes(8).toString("hex")}`],
  );
  return plan.plan_id;
}

type Status = "active" | "suspended" | "terminated";

/** A company with its configuration and subscription, brought to the status by legal transitions. */
async function newCompany(status: Status = "active"): Promise<string> {
  const id = randomUUID();
  await owner("INSERT INTO tenant.companies (company_id, name) VALUES ($1, 'Acme')", [id]);
  await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Acme', 'GBP')", [
    id,
  ]);
  await owner("INSERT INTO tenant.subscriptions (company_id, plan_id) VALUES ($1, $2)", [id, planId]);
  if (status === "suspended") await owner(transition("suspended"), [id]);
  if (status === "terminated") await owner(transition("terminated"), [id]);
  return id;
}

/** A complete, legal change to the given status; `change` overrides or adds assignments. */
function transition(to: string, change: Record<string, string> = {}): string {
  const assignments = {
    status: `'${to}'`,
    lifecycle_version: "lifecycle_version + 1",
    status_changed_at: "clock_timestamp()",
    terminated_at: to === "terminated" ? "clock_timestamp()" : "NULL",
    ...change,
  };
  const list = Object.entries(assignments).map(([column, value]) => `${column} = ${value}`);
  return `UPDATE tenant.companies SET ${list.join(", ")} WHERE company_id = $1`;
}

/** The SQLSTATE that refused the statement, or "ok". */
async function outcome(pool: DbPool, sql: string, values: unknown[] = []): Promise<string> {
  try {
    await pool.withClient((client) => client.query(sql, values));
    return "ok";
  } catch (error) {
    return (error as { code: string }).code;
  }
}

const everything = (id: string) =>
  owner(
    `SELECT to_jsonb(c) AS company, to_jsonb(f) AS configuration, to_jsonb(s) AS subscription
       FROM tenant.companies c
       JOIN tenant.configurations f USING (company_id)
       JOIN tenant.subscriptions s USING (company_id)
      WHERE c.company_id = $1`,
    [id],
  );

/** The statement is refused with 42501 and the company's three rows are untouched. */
async function expectRefused(pool: DbPool, id: string, sql: string, values: unknown[] = [id]): Promise<void> {
  const before = await everything(id);
  expect(await outcome(pool, sql, values), sql).toBe("42501");
  expect(await everything(id), sql).toEqual(before);
}

// The runtime role that holds the company update grant, and the owner, which holds everything.
const WRITERS = ["owner", "app"] as const;

describe.each(WRITERS)("company lifecycle rules, as %s", (who) => {
  it.each([
    ["active", "suspended"],
    ["active", "terminated"],
    ["suspended", "active"],
    ["suspended", "terminated"],
  ] as const)("allows %s to %s", async (from, to) => {
    const id = await newCompany(from);
    expect(await outcome(pools[who], transition(to), [id])).toBe("ok");
    const [row] = await owner<{ status: string }>("SELECT status FROM tenant.companies WHERE company_id = $1", [id]);
    expect(row.status).toBe(to);
  });

  it.each([
    ["terminated", "active"],
    ["terminated", "suspended"],
    ["terminated", "terminated"],
    ["active", "active"],
    ["suspended", "suspended"],
    ["active", "deleted"],
  ] as const)("refuses %s to %s", async (from, to) => {
    const id = await newCompany(from);
    await expectRefused(pools[who], id, transition(to));
  });

  // Each of these is a legal suspension apart from the one defect, so only the rule for that
  // defect can refuse it.
  it.each([
    ["an unchanged lifecycle_version", { lifecycle_version: "lifecycle_version" }],
    ["a lifecycle_version two higher", { lifecycle_version: "lifecycle_version + 2" }],
    ["a lifecycle_version one lower", { lifecycle_version: "lifecycle_version - 1" }],
    ["a NULL lifecycle_version", { lifecycle_version: "NULL" }],
    ["status_changed_at left as it was", { status_changed_at: "status_changed_at" }],
    ["a NULL status_changed_at", { status_changed_at: "NULL" }],
    ["a termination time", { terminated_at: "clock_timestamp()" }],
    ["a NULL status", { status: "NULL" }],
  ])("refuses a suspension with %s", async (_what, change) => {
    const id = await newCompany();
    await expectRefused(pools[who], id, transition("suspended", change));
  });

  it("leaves a termination without a termination time to the table's CHECK", async () => {
    const id = await newCompany();
    expect(await outcome(pools[who], transition("terminated", { terminated_at: "NULL" }), [id])).toBe("23514");
  });

  it("refuses any change to a terminated company", async () => {
    const id = await newCompany("terminated");
    for (const set of ["terminated_at = clock_timestamp()", "lifecycle_version = lifecycle_version + 1"]) {
      await expectRefused(pools[who], id, `UPDATE tenant.companies SET ${set} WHERE company_id = $1`);
    }
  });
});

describe("immutable columns, as the owner (runtime roles hold no grant on them)", () => {
  // Alongside a legal suspension, so that the transition rules cannot be what refuses.
  it.each([
    ["company_id", "gen_random_uuid()"],
    ["name", "'Renamed'"],
    ["is_demo", "NOT is_demo"],
    ["created_at", "created_at - interval '1 day'"],
  ])("keeps companies.%s", async (column, value) => {
    const id = await newCompany();
    await expectRefused(pools.owner, id, transition("suspended", { [column]: value }));
  });

  it.each([
    ["subscriptions", "subscription_id", "gen_random_uuid()"],
    ["subscriptions", "created_at", "created_at - interval '1 day'"],
    ["configurations", "default_currency", "'EUR'"],
    ["configurations", "created_at", "created_at - interval '1 day'"],
  ])("keeps %s.%s", async (table, column, value) => {
    const id = await newCompany();
    await expectRefused(pools.owner, id, `UPDATE tenant.${table} SET ${column} = ${value} WHERE company_id = $1`);
  });

  it.each(["subscriptions", "configurations"])("keeps %s.company_id", async (table) => {
    const id = await newCompany();
    const free = randomUUID();
    await owner("INSERT INTO tenant.companies (company_id, name) VALUES ($1, 'Free')", [free]);
    await expectRefused(pools.owner, id, `UPDATE tenant.${table} SET company_id = $2 WHERE company_id = $1`, [id, free]);
  });
});

describe.each(WRITERS)("retention, as %s", (who) => {
  const configuration = "UPDATE tenant.configurations SET legal_name = 'Other' WHERE company_id = $1";
  const subscription = "UPDATE tenant.subscriptions SET plan_id = $2, updated_at = clock_timestamp() WHERE company_id = $1";

  it("lets an active company change its configuration and plan", async () => {
    const id = await newCompany();
    expect(await outcome(pools[who], configuration, [id])).toBe("ok");
    expect(await outcome(pools[who], subscription, [id, otherPlanId])).toBe("ok");
  });

  it("freezes a suspended company's configuration but not its plan", async () => {
    const id = await newCompany("suspended");
    await expectRefused(pools[who], id, configuration);
    expect(await outcome(pools[who], subscription, [id, otherPlanId])).toBe("ok");
  });

  it("freezes a terminated company's configuration and plan", async () => {
    const id = await newCompany("terminated");
    await expectRefused(pools[who], id, configuration);
    await expectRefused(pools[who], id, subscription, [id, otherPlanId]);
  });
});

const TABLES = ["plans", "companies", "subscriptions", "configurations"];

describe("no row is ever removed (G1-07)", () => {
  const counts = () =>
    owner(
      `SELECT (SELECT count(*) FROM tenant.plans) AS plans, (SELECT count(*) FROM tenant.companies) AS companies,
              (SELECT count(*) FROM tenant.subscriptions) AS subscriptions,
              (SELECT count(*) FROM tenant.configurations) AS configurations`,
    );

  beforeAll(async () => {
    await newCompany();
  });

  it.each(TABLES)("refuses the owner's DELETE from %s", async (table) => {
    const before = await counts();
    expect(await outcome(pools.owner, `DELETE FROM tenant.${table}`)).toBe("42501");
    expect(await counts()).toEqual(before);
  });

  // PostgreSQL refuses a plain TRUNCATE of a referenced table before any trigger runs.
  it.each([
    ["tenant.plans", ["0A000", "42501"]],
    ["tenant.companies", ["0A000", "42501"]],
    ["tenant.plans CASCADE", ["42501"]],
    ["tenant.companies CASCADE", ["42501"]],
    ["tenant.subscriptions", ["42501"]],
    ["tenant.configurations", ["42501"]],
  ])("refuses the owner's TRUNCATE %s", async (target, states) => {
    const before = await counts();
    expect(states).toContain(await outcome(pools.owner, `TRUNCATE ${target}`));
    expect(await counts()).toEqual(before);
  });
});

describe("the functions and triggers (G1-08)", () => {
  it("has exactly the four functions, none privileged, none executable by PUBLIC", async () => {
    const functions = await owner<{ line: string; body: string }>(
      `SELECT p.proname || ' ' || l.lanname || ' definer=' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',')
              || ' public=' || EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                        WHERE a.grantee = 0) AS line,
              p.prosrc AS body
         FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.pronamespace = 'tenant'::regnamespace ORDER BY p.proname`,
    );
    expect(functions.map((f) => f.line)).toEqual(
      ["enforce_company_rules", "refuse_delete", "refuse_immutable_change", "require_company_state"].map(
        (name) => `${name} plpgsql definer=false search_path=pg_catalog public=false`,
      ),
    );
    // No function changes a setting or touches the tenant setting (Phase 0 §4.10).
    for (const { line, body } of functions) expect(body, line).not.toMatch(/set_config|\bset\b|app\.company_id/i);
  });

  // Some triggers cannot be told apart by behaviour (a CASCADE reaches the child tables' own
  // TRUNCATE triggers), so the whole list is pinned.
  it("has exactly these triggers, all enabled", async () => {
    const triggers = await owner<{ line: string }>(
      `SELECT t.tgenabled::text || ' ' || pg_get_triggerdef(t.oid) AS line
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'tenant'::regnamespace AND NOT t.tgisinternal
        ORDER BY t.tgname`,
    );
    const trigger = (name: string, event: string, table: string, level: string, call: string) =>
      `O CREATE TRIGGER ${name} BEFORE ${event} ON tenant.${table} FOR EACH ${level} EXECUTE FUNCTION tenant.${call}`;
    const removal = TABLES.flatMap((table) => [
      trigger(`${table}_no_delete`, "DELETE", table, "ROW", "refuse_delete()"),
      trigger(`${table}_no_truncate`, "TRUNCATE", table, "STATEMENT", "refuse_delete()"),
    ]);
    const update = [
      trigger("companies_enforce_rules", "UPDATE", "companies", "ROW", "enforce_company_rules()"),
      trigger(
        "configurations_immutable_columns",
        "UPDATE",
        "configurations",
        "ROW",
        "refuse_immutable_change('legal_name', 'address', 'contact_email', 'contact_phone', 'website', 'updated_by', 'updated_at')",
      ),
      trigger("configurations_require_active_company", "UPDATE", "configurations", "ROW", "require_company_state()"),
      trigger(
        "subscriptions_immutable_columns",
        "UPDATE",
        "subscriptions",
        "ROW",
        "refuse_immutable_change('plan_id', 'updated_at')",
      ),
      trigger("subscriptions_require_live_company", "UPDATE", "subscriptions", "ROW", "require_company_state()"),
    ];
    expect(triggers.map((t) => t.line).sort()).toEqual([...removal, ...update].sort());
  });
});

describe("the runtime roles after the tenant migrations (G1-09)", () => {
  it.each(["app", "worker"] as const)("ledger_%s passes the self-check and is a member of ledger_runtime only", async (who) => {
    // A new pooled connection runs the self-check before this statement. That check also refuses
    // a role that could change the platform's audit rows or rewrite an outbox envelope.
    const result = await pools[who].withClient((client) =>
      client.query(
        `SELECT ARRAY(SELECT b.rolname::text FROM pg_roles b
                       WHERE b.rolname <> current_user AND pg_has_role(current_user, b.oid, 'MEMBER')) AS member_of`,
      ),
    );
    expect(result.rows[0].member_of).toEqual(["ledger_runtime"]);
  });
});

describe("the seeded plan (G1-10)", () => {
  it("is standard, active and has no flags or limits", async () => {
    const seeded = await pools.app.withClient((client) =>
      client.query("SELECT code, name, feature_flags, limits, is_active FROM tenant.plans WHERE code = 'standard'"),
    );
    expect(seeded.rows).toEqual([
      { code: "standard", name: "Standard", feature_flags: {}, limits: {}, is_active: true },
    ]);
  });
});
