import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The catalogue of §3 (G2-04), then each CHECK, unique index and composite key on a bad row (G2-09,
// G2-10). Rows are written as the owner, so that grants cannot mask a constraint.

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
      `INSERT INTO identity.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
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

const hash32 = () => randomBytes(32);
const email = () => `u${randomBytes(8).toString("hex")}@example.test`;
const passwordHash = (cost = "12") => `$2b$${cost}$${"a".repeat(53)}`;
const soon = (hours = 1) => new Date(Date.now() + hours * 3_600_000);

async function company(): Promise<string> {
  const id = randomUUID();
  await seedCompanies(pools.owner, id);
  return id;
}

type User = { company_id: string; user_id: string };

async function user(change: Row = {}): Promise<User> {
  const ids = { company_id: (change.company_id as string) ?? (await company()), user_id: randomUUID() };
  await add("users", { ...ids, display_name: "Ada", ...change });
  return ids;
}

async function session(owner: User): Promise<string> {
  const id = randomUUID();
  await add("sessions", { session_id: id, ...owner, tenant_lifecycle_version: 1, absolute_expires_at: soon() });
  return id;
}

const passwordToken = (owner: User, change: Row = {}): Row => ({
  ...owner,
  purpose: "reset",
  token_hash: hash32(),
  address_hash: hash32(),
  expires_at: soon(),
  ...change,
});

const challenge = (owner: User, change: Row = {}): Row => ({
  ...owner,
  token_hash: hash32(),
  password_set_at: new Date(),
  method: "app",
  enrolled_at: new Date(),
  password_checked_at: new Date(),
  expires_at: soon(),
  ...change,
});

const emailChallenge = { method: "email", enrolled_at: null, code_box: hash32(), code_nonce: hash32(), code_key_id: "k1" };

const TABLES = [
  "address_history", "authenticators", "company_guards", "credentials", "custom_roles", "password_tokens",
  "recovery_codes", "refresh_tokens", "sessions", "sign_in_addresses", "sign_in_attempts", "sign_in_challenges",
  "user_custom_roles", "user_roles", "users",
];

describe("the identity schema (G2-04)", () => {
  it("holds exactly the fifteen tables and their indexes", async () => {
    expect(
      await lines(
        `SELECT c.relkind::text || ' ' || c.relname AS line
           FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace ORDER BY c.relkind, c.relname COLLATE "C"`,
      ),
    ).toEqual([
      ...[
        "address_history_company_id_user_id_changed_at_idx",
        "address_history_pkey",
        "authenticators_pkey",
        "company_guards_pkey",
        "credentials_pkey",
        "custom_roles_company_id_custom_role_id_key",
        "custom_roles_pkey",
        "password_tokens_live_link_key",
        "password_tokens_pkey",
        "password_tokens_token_hash_key",
        "password_tokens_user_id_expires_at_idx",
        "recovery_codes_pkey",
        "recovery_codes_user_id_code_hash_key",
        "refresh_tokens_live_token_key",
        "refresh_tokens_pkey",
        "refresh_tokens_token_hash_key",
        "sessions_company_id_session_id_key",
        "sessions_company_id_user_id_absolute_expires_at_idx",
        "sessions_pkey",
        "sign_in_addresses_email_key",
        "sign_in_addresses_pkey",
        "sign_in_attempts_pkey",
        "sign_in_challenges_pkey",
        "sign_in_challenges_token_hash_key",
        "sign_in_challenges_user_id_expires_at_idx",
        "user_custom_roles_live_key",
        "user_roles_one_role_key",
        "user_roles_pkey",
        "users_company_id_created_at_user_id_idx",
        "users_company_id_user_id_key",
        "users_pkey",
      ].map((name) => `i ${name}`),
      ...TABLES.map((name) => `r ${name}`),
    ]);
  });

  it("has the specified columns, types, nullability and defaults", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE ' null' END
              || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.relnamespace = 'identity'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    const uuid = (name: string) => `${name} uuid not null`;
    const key = (name: string) => `${name} uuid not null default gen_random_uuid()`;
    const now = (name: string) => `${name} ${time} not null default now()`;
    const at = (name: string) => `${name} ${time} null`;
    const list = (name: string) => `${name} ${time}[] not null default '{}'::${time}[]`;
    const expected: Record<string, string[]> = {
      address_history: [
        key("change_id"), uuid("company_id"), uuid("user_id"), "previous_email text not null", "new_email text not null",
        "changed_by uuid null", now("changed_at"),
      ],
      authenticators: [
        uuid("user_id"), uuid("company_id"), "secret_box bytea null", "secret_nonce bytea null", "key_id text null",
        at("confirmed_at"), "pending_box bytea null", "pending_nonce bytea null", "pending_key_id text null",
        at("pending_created_at"), "pending_from_recovery boolean null", at("changes_held_until"),
        "last_used_step bigint null", list("recent_failures"), now("updated_at"),
      ],
      company_guards: [uuid("company_id"), now("locked_at")],
      credentials: [
        uuid("user_id"), uuid("company_id"), "password_hash text null", at("password_set_at"),
        "reentry_count integer not null default 0", now("reentry_window_started_at"), at("reentry_blocked_until"),
        list("email_code_sends"), at("email_code_last_send_at"), list("email_code_failures"), list("email_code_refunds"),
      ],
      custom_roles: [
        key("custom_role_id"), uuid("company_id"), "name text not null", "description text null",
        "permission_keys text[] not null default '{}'::text[]", now("created_at"), now("updated_at"), at("archived_at"),
      ],
      password_tokens: [
        key("token_id"), uuid("company_id"), uuid("user_id"), "purpose text not null", "token_hash bytea not null",
        "address_hash bytea not null", now("created_at"), `expires_at ${time} not null`, at("used_at"),
        at("superseded_at"),
      ],
      recovery_codes: [
        key("code_id"), uuid("company_id"), uuid("user_id"), "code_hash bytea not null", now("created_at"),
        at("used_at"), at("revoked_at"),
      ],
      refresh_tokens: [
        key("token_id"), uuid("company_id"), uuid("session_id"), "token_hash bytea not null", now("issued_at"),
        `expires_at ${time} not null`, at("rotated_at"),
      ],
      sessions: [
        key("session_id"), uuid("company_id"), uuid("user_id"), "tenant_lifecycle_version integer not null",
        now("created_at"), `absolute_expires_at ${time} not null`,
        "may_replace_authenticator boolean not null default false", at("revoked_at"), "revoke_reason text null",
      ],
      sign_in_addresses: [uuid("user_id"), uuid("company_id"), "email text not null", at("released_at")],
      sign_in_attempts: [
        "address_hash bytea not null", "purpose text not null", "failure_count integer not null",
        `window_started_at ${time} not null`, at("blocked_until"),
      ],
      sign_in_challenges: [
        key("challenge_id"), uuid("company_id"), uuid("user_id"), "token_hash bytea not null",
        `password_set_at ${time} not null`, "method text not null", at("enrolled_at"),
        `password_checked_at ${time} not null`, "code_box bytea null", "code_nonce bytea null", "code_key_id text null",
        now("created_at"), `expires_at ${time} not null`, "recovery_failures integer not null default 0",
        at("ended_at"),
      ],
      user_custom_roles: [
        uuid("company_id"), uuid("user_id"), uuid("custom_role_id"), now("assigned_at"), at("removed_at"),
      ],
      user_roles: [uuid("company_id"), uuid("user_id"), "role text not null", now("updated_at")],
      users: [
        key("user_id"), uuid("company_id"), "display_name text not null", "status text not null default 'invited'::text",
        "created_by uuid null", now("created_at"), at("activated_at"), at("deactivated_at"), now("updated_at"),
      ],
    };
    expect(actual).toEqual(TABLES.flatMap((table) => expected[table].map((column) => `${table}.${column}`)));
  });

  it("has exactly the named constraints", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || k.contype::text || ' ' || k.conname AS line
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.relnamespace = 'identity'::regnamespace AND k.contype <> 'n'`,
    );
    const expected: Record<string, Record<string, string[]>> = {
      address_history: {
        p: ["pkey"], f: ["company_id_fkey", "user_id_fkey", "changed_by_fkey"],
        c: ["previous_email_check", "new_email_check"],
      },
      authenticators: {
        p: ["pkey"], f: ["company_id_fkey", "user_id_fkey"],
        c: [
          "secret_box_check", "secret_nonce_check", "pending_box_check", "pending_nonce_check", "secret_check",
          "pending_check", "recent_failures_check",
        ],
      },
      company_guards: { p: ["pkey"], f: ["company_id_fkey"] },
      credentials: {
        p: ["pkey"], f: ["company_id_fkey", "user_id_fkey"],
        c: [
          "password_hash_check", "password_set_at_check", "reentry_count_check", "email_code_sends_check",
          "email_code_failures_check", "email_code_refunds_check",
        ],
      },
      custom_roles: {
        p: ["pkey"], u: ["company_id_custom_role_id_key"], f: ["company_id_fkey"],
        c: ["name_check", "description_check", "permission_keys_check"],
      },
      password_tokens: {
        p: ["pkey"], u: ["token_hash_key"], f: ["company_id_fkey", "user_id_fkey"],
        c: ["token_hash_check", "address_hash_check", "purpose_check", "ended_check", "lifetime_check"],
      },
      recovery_codes: {
        p: ["pkey"], u: ["user_id_code_hash_key"], f: ["company_id_fkey", "user_id_fkey"], c: ["code_hash_check"],
      },
      refresh_tokens: {
        p: ["pkey"], u: ["token_hash_key"], f: ["company_id_fkey", "session_id_fkey"], c: ["token_hash_check"],
      },
      sessions: {
        p: ["pkey"], u: ["company_id_session_id_key"], f: ["company_id_fkey", "user_id_fkey"],
        c: ["revoke_reason_check", "revoked_at_check"],
      },
      sign_in_addresses: { p: ["pkey"], f: ["company_id_fkey", "user_id_fkey"], c: ["email_check"] },
      sign_in_attempts: { p: ["pkey"], c: ["address_hash_check", "purpose_check", "failure_count_check"] },
      sign_in_challenges: {
        p: ["pkey"], u: ["token_hash_key"], f: ["company_id_fkey", "user_id_fkey"],
        c: ["token_hash_check", "method_check", "enrolled_at_check", "code_check"],
      },
      user_custom_roles: { f: ["company_id_fkey", "user_id_fkey", "custom_role_id_fkey"] },
      user_roles: { p: ["pkey"], f: ["company_id_fkey", "user_id_fkey"], c: ["role_check"] },
      users: {
        p: ["pkey"], u: ["company_id_user_id_key"], f: ["company_id_fkey", "created_by_fkey"],
        c: ["display_name_check", "status_check", "deactivated_at_check", "activated_at_check"],
      },
    };
    // The two deferred constraint triggers have rows here too.
    const all = ["users t users_last_active_ceo", "user_roles t user_roles_last_active_ceo"];
    for (const [table, byType] of Object.entries(expected)) {
      for (const [type, names] of Object.entries(byType)) all.push(...names.map((n) => `${table} ${type} ${table}_${n}`));
    }
    expect([...actual].sort()).toEqual(all.sort());
  });

  it("keys and references the specified columns, restricting deletes", async () => {
    const actual = await lines(
      `SELECT k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
         FROM pg_constraint k WHERE k.connamespace = 'identity'::regnamespace AND k.contype IN ('p', 'u', 'f')`,
    );
    const companyKeys = TABLES.filter((t) => t !== "sign_in_attempts").map(
      (t) => `${t}_company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT`,
    );
    const ofUser = (name: string, column: string) =>
      `${name} FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;
    const userKeys = [
      "address_history", "authenticators", "credentials", "password_tokens", "recovery_codes", "sessions",
      "sign_in_addresses", "sign_in_challenges", "user_custom_roles", "user_roles",
    ].map((t) => ofUser(`${t}_user_id_fkey`, "user_id"));
    expect([...actual].sort()).toEqual(
      [
        ...companyKeys,
        ...userKeys,
        ofUser("address_history_changed_by_fkey", "changed_by"),
        ofUser("users_created_by_fkey", "created_by"),
        "refresh_tokens_session_id_fkey FOREIGN KEY (company_id, session_id) REFERENCES identity.sessions(company_id, session_id) ON DELETE RESTRICT",
        "user_custom_roles_custom_role_id_fkey FOREIGN KEY (company_id, custom_role_id) REFERENCES identity.custom_roles(company_id, custom_role_id) ON DELETE RESTRICT",
        "address_history_pkey PRIMARY KEY (change_id)",
        "authenticators_pkey PRIMARY KEY (user_id)",
        "company_guards_pkey PRIMARY KEY (company_id)",
        "credentials_pkey PRIMARY KEY (user_id)",
        "custom_roles_company_id_custom_role_id_key UNIQUE (company_id, custom_role_id)",
        "custom_roles_pkey PRIMARY KEY (custom_role_id)",
        "password_tokens_pkey PRIMARY KEY (token_id)",
        "password_tokens_token_hash_key UNIQUE (token_hash)",
        "recovery_codes_pkey PRIMARY KEY (code_id)",
        "recovery_codes_user_id_code_hash_key UNIQUE (user_id, code_hash)",
        "refresh_tokens_pkey PRIMARY KEY (token_id)",
        "refresh_tokens_token_hash_key UNIQUE (token_hash)",
        "sessions_company_id_session_id_key UNIQUE (company_id, session_id)",
        "sessions_pkey PRIMARY KEY (session_id)",
        "sign_in_addresses_pkey PRIMARY KEY (user_id)",
        "sign_in_attempts_pkey PRIMARY KEY (address_hash, purpose)",
        "sign_in_challenges_pkey PRIMARY KEY (challenge_id)",
        "sign_in_challenges_token_hash_key UNIQUE (token_hash)",
        "user_roles_pkey PRIMARY KEY (user_id, role)",
        "users_company_id_user_id_key UNIQUE (company_id, user_id)",
        "users_pkey PRIMARY KEY (user_id)",
      ].sort(),
    );
  });

  it("has the specified indexes", async () => {
    const definitions = await lines(
      `SELECT indexdef AS line FROM pg_indexes i
        WHERE schemaname = 'identity'
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = i.indexname AND k.connamespace = 'identity'::regnamespace)
        ORDER BY indexname COLLATE "C"`,
    );
    const summary = definitions.map((d) =>
      d.replace(/^CREATE (UNIQUE )?INDEX (\S+) ON identity\.(\S+) USING btree /, "$1$2 $3 "),
    );
    expect(summary).toEqual([
      "address_history_company_id_user_id_changed_at_idx address_history (company_id, user_id, changed_at)",
      "UNIQUE password_tokens_live_link_key password_tokens (user_id) WHERE ((purpose = ANY (ARRAY['invitation'::text, 'reset'::text])) AND (used_at IS NULL) AND (superseded_at IS NULL))",
      "password_tokens_user_id_expires_at_idx password_tokens (user_id, expires_at) WHERE ((used_at IS NULL) AND (superseded_at IS NULL))",
      "UNIQUE refresh_tokens_live_token_key refresh_tokens (session_id) WHERE (rotated_at IS NULL)",
      "sessions_company_id_user_id_absolute_expires_at_idx sessions (company_id, user_id, absolute_expires_at) WHERE (revoked_at IS NULL)",
      "UNIQUE sign_in_addresses_email_key sign_in_addresses (email) WHERE (released_at IS NULL)",
      "sign_in_challenges_user_id_expires_at_idx sign_in_challenges (user_id, expires_at) WHERE (ended_at IS NULL)",
      "UNIQUE user_custom_roles_live_key user_custom_roles (user_id, custom_role_id) WHERE (removed_at IS NULL)",
      "UNIQUE user_roles_one_role_key user_roles (user_id)",
      "users_company_id_created_at_user_id_idx users (company_id, created_at, user_id)",
    ]);
  });

  // Listed one by one: a cascading TRUNCATE is refused by a child's trigger whether or not the
  // parent has its own, so behaviour alone cannot show that each table has one.
  it("has exactly these triggers, all enabled", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || t.tgname || ' ' || p.proname || ' ' || t.tgtype || ' ' || t.tgenabled::text
              || CASE WHEN t.tgdeferrable THEN ' deferrable' ELSE '' END
              || CASE WHEN t.tginitdeferred THEN ' initially deferred' ELSE '' END AS line
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE c.relnamespace = 'identity'::regnamespace AND NOT t.tgisinternal`,
    );
    // pg_trigger.tgtype: ROW 1, BEFORE 2, INSERT 4, DELETE 8, UPDATE 16, TRUNCATE 32.
    const [beforeUpdate, beforeInsertOrUpdate, beforeDelete, beforeTruncate, afterUpdate] = [19, 23, 11, 34, 17];
    const expected = [
      `users users_a_deactivated guard_deactivated_user ${beforeUpdate} O`,
      `users users_c_status guard_user_status ${beforeUpdate} O`,
      `sign_in_addresses sign_in_addresses_c_rules guard_sign_in_address ${beforeInsertOrUpdate} O`,
      `sessions sessions_c_replacement_right guard_replacement_right ${beforeUpdate} O`,
      `users users_last_active_ceo require_active_ceo ${afterUpdate} O deferrable initially deferred`,
      `user_roles user_roles_last_active_ceo require_active_ceo ${afterUpdate} O deferrable initially deferred`,
    ];
    for (const table of TABLES.filter((t) => !["custom_roles", "user_custom_roles", "company_guards", "sign_in_attempts"].includes(t))) {
      expected.push(`${table} ${table}_b_columns guard_columns ${beforeUpdate} O`);
    }
    for (const table of TABLES.filter((t) => t !== "sign_in_attempts")) {
      expected.push(`${table} ${table}_no_delete refuse_delete ${beforeDelete} O`);
      expected.push(`${table} ${table}_no_truncate refuse_delete ${beforeTruncate} O`);
    }
    expect(expected).toHaveLength(45);
    expect([...actual].sort()).toEqual(expected.sort());
  });

  it("has exactly these functions and no other type", async () => {
    expect(
      await lines(
        `SELECT p.proname::text AS line FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace
         UNION ALL
         SELECT t.typname::text FROM pg_type t
          WHERE t.typnamespace = 'identity'::regnamespace AND t.typrelid = 0 AND t.typcategory <> 'A'
         ORDER BY 1`,
      ),
    ).toEqual([
      "guard_columns", "guard_deactivated_user", "guard_replacement_right", "guard_sign_in_address",
      "guard_user_status", "refuse_delete", "require_active_ceo", "user_is_active", "user_is_ceo",
    ]);
  });

  // Row Level Security is Phase 9 (§3.3, Phase 1 §3.1.8).
  it("has no row-level security and no policy yet", async () => {
    expect(
      await lines(
        `SELECT relname::text AS line FROM pg_class
          WHERE relnamespace = 'identity'::regnamespace AND (relrowsecurity OR relforcerowsecurity)
         UNION ALL
         SELECT policyname::text FROM pg_policies WHERE schemaname = 'identity'`,
      ),
    ).toEqual([]);
  });

  it("has no SECURITY DEFINER function and none that sets configuration (G2-11)", async () => {
    expect(
      await lines(
        `SELECT proname::text AS line FROM pg_proc
          WHERE pronamespace = 'identity'::regnamespace
            AND (prosecdef OR prosrc ~* 'set_config|\\mSET\\s+(LOCAL|SESSION|ROLE)\\M')`,
      ),
    ).toEqual([]);
  });
});

describe("the constraints refuse bad rows (G2-09)", () => {
  it("checks a user", async () => {
    const companyId = await company();
    const row = (change: Row) => ({ company_id: companyId, display_name: "Ada", ...change });
    for (const name of ["", " a", "a ", "a\tb", "a\u2028b", "a".repeat(201)]) {
      expect(await outcome("users", row({ display_name: name })), name).toBe("23514 users_display_name_check");
    }
    await add("users", row({ display_name: "\u{1F600}".repeat(200) }));
    expect(await outcome("users", row({ status: "archived" }))).toBe("23514 users_status_check");
    expect(await outcome("users", row({ status: "deactivated" }))).toBe("23514 users_deactivated_at_check");
    expect(await outcome("users", row({ deactivated_at: new Date() }))).toBe("23514 users_deactivated_at_check");
    expect(await outcome("users", row({ status: "active" }))).toBe("23514 users_activated_at_check");
    await add("users", row({ status: "active", activated_at: new Date() }));
    // The C1 controls, at both ends and in the middle.
    for (const name of ["a\u0080b", "a\u0085b", "a\u009fb"]) {
      expect(await outcome("users", row({ display_name: name }))).toBe("23514 users_display_name_check");
    }
  });

  it.each(["A@example.test", "\u00e9@example.test", "a b@example.test", "a@example", "a@b.co@c", `${"a".repeat(250)}@b.co`])(
    "refuses the address %s",
    async (bad) => {
      const owner = await user();
      expect(await outcome("sign_in_addresses", { ...owner, email: bad })).toBe("23514 sign_in_addresses_email_check");
      const change = { ...owner, previous_email: email(), new_email: email() };
      expect(await outcome("address_history", { ...change, previous_email: bad })).toBe(
        "23514 address_history_previous_email_check",
      );
      expect(await outcome("address_history", { ...change, new_email: bad })).toBe(
        "23514 address_history_new_email_check",
      );
    },
  );

  it("holds an address once until it is released, and one role for a user", async () => {
    const [first, second] = [await user(), await user()];
    const address = email();
    await add("sign_in_addresses", { ...first, email: address });
    expect(await outcome("sign_in_addresses", { ...second, email: address })).toBe("23505 sign_in_addresses_email_key");
    const cancelled = await user({ status: "deactivated", deactivated_at: new Date() });
    await add("sign_in_addresses", { ...cancelled, email: email(), released_at: new Date() });

    expect(await outcome("user_roles", { ...first, role: "owner" })).toBe("23514 user_roles_role_check");
    await add("user_roles", { ...first, role: "pm" });
    expect(await outcome("user_roles", { ...first, role: "worker" })).toBe("23505 user_roles_one_role_key");
  });

  it("checks a credential", async () => {
    const owner = await user();
    const row = (change: Row) => ({ ...owner, password_hash: passwordHash(), password_set_at: new Date(), ...change });
    expect(await outcome("credentials", row({ password_hash: passwordHash("10") }))).toBe(
      "23514 credentials_password_hash_check",
    );
    expect(await outcome("credentials", row({ password_set_at: null }))).toBe("23514 credentials_password_set_at_check");
    expect(await outcome("credentials", row({ password_hash: null }))).toBe("23514 credentials_password_set_at_check");
    expect(await outcome("credentials", row({ reentry_count: -1 }))).toBe("23514 credentials_reentry_count_check");
    for (const [column, most] of [["email_code_sends", 10], ["email_code_failures", 30], ["email_code_refunds", 10]] as const) {
      expect(await outcome("credentials", row({ [column]: Array(most + 1).fill(new Date()) })), column).toBe(
        `23514 credentials_${column}_check`,
      );
    }
    await add("credentials", row({ email_code_failures: Array(30).fill(new Date()) }));
  });

  it("refuses a half-filled authenticator", async () => {
    const owner = await user();
    const secret = { secret_box: randomBytes(36), secret_nonce: randomBytes(12), key_id: "k1", confirmed_at: new Date() };
    const pending = {
      pending_box: randomBytes(36), pending_nonce: randomBytes(12), pending_key_id: "k1",
      pending_created_at: new Date(), pending_from_recovery: false,
    };
    const row = (change: Row) => ({ ...owner, ...secret, ...pending, ...change });
    for (const column of Object.keys(secret)) {
      expect(await outcome("authenticators", row({ [column]: null })), column).toBe("23514 authenticators_secret_check");
    }
    for (const column of Object.keys(pending)) {
      expect(await outcome("authenticators", row({ [column]: null })), column).toBe("23514 authenticators_pending_check");
    }
    for (const column of ["secret_box", "secret_nonce", "pending_box", "pending_nonce"]) {
      expect(await outcome("authenticators", row({ [column]: randomBytes(11) })), column).toBe(
        `23514 authenticators_${column}_check`,
      );
    }
    expect(await outcome("authenticators", row({ recent_failures: Array(31).fill(new Date()) }))).toBe(
      "23514 authenticators_recent_failures_check",
    );
    await add("authenticators", row({}));
  });

  it("checks a recovery code and a challenge; two challenges may be live", async () => {
    const owner = await user();
    const code = { ...owner, code_hash: hash32() };
    await add("recovery_codes", code);
    expect(await outcome("recovery_codes", code)).toBe("23505 recovery_codes_user_id_code_hash_key");
    expect(await outcome("recovery_codes", { ...owner, code_hash: randomBytes(31) })).toBe(
      "23514 recovery_codes_code_hash_check",
    );

    const table = "sign_in_challenges";
    await add(table, challenge(owner));
    await add(table, challenge(owner));
    await add(table, challenge(owner, emailChallenge));
    const refused = async (change: Row) => outcome(table, challenge(owner, change));
    expect(await refused({ token_hash: randomBytes(31) })).toBe("23514 sign_in_challenges_token_hash_check");
    expect(await refused({ method: "sms", enrolled_at: null })).toBe("23514 sign_in_challenges_method_check");
    expect(await refused({ enrolled_at: null })).toBe("23514 sign_in_challenges_enrolled_at_check");
    expect(await refused({ ...emailChallenge, enrolled_at: new Date() })).toBe("23514 sign_in_challenges_enrolled_at_check");
    expect(await refused({ code_key_id: "k1" })).toBe("23514 sign_in_challenges_code_check");
    expect(await refused({ ...emailChallenge, code_box: null })).toBe("23514 sign_in_challenges_code_check");
  });

  it("checks a session and its tokens", async () => {
    const owner = await user();
    const row = { ...owner, tenant_lifecycle_version: 1, absolute_expires_at: soon() };
    expect(await outcome("sessions", { ...row, revoked_at: new Date(), revoke_reason: "bored" })).toBe(
      "23514 sessions_revoke_reason_check",
    );
    expect(await outcome("sessions", { ...row, revoked_at: new Date() })).toBe("23514 sessions_revoked_at_check");
    expect(await outcome("sessions", { ...row, revoke_reason: "logout" })).toBe("23514 sessions_revoked_at_check");

    const session_id = await session(owner);
    const token = () => ({ company_id: owner.company_id, session_id, token_hash: hash32(), expires_at: soon() });
    await add("refresh_tokens", { ...token(), rotated_at: new Date() });
    await add("refresh_tokens", token());
    expect(await outcome("refresh_tokens", token())).toBe("23505 refresh_tokens_live_token_key");
    expect(await outcome("refresh_tokens", { ...token(), token_hash: randomBytes(31) })).toBe(
      "23514 refresh_tokens_token_hash_check",
    );
  });

  it("allows one live password link, any number of set-up tokens, and at most 72 hours", async () => {
    const owner = await user();
    const table = "password_tokens";
    await add(table, passwordToken(owner));
    expect(await outcome(table, passwordToken(owner, { purpose: "invitation" }))).toBe(
      "23505 password_tokens_live_link_key",
    );
    await add(table, passwordToken(owner, { superseded_at: new Date() }));
    await add(table, passwordToken(owner, { purpose: "two_factor" }));
    await add(table, passwordToken(owner, { purpose: "two_factor" }));
    const refused = async (change: Row) => outcome(table, passwordToken(owner, { purpose: "two_factor", ...change }));
    expect(await refused({ purpose: "other" })).toBe("23514 password_tokens_purpose_check");
    expect(await refused({ used_at: new Date(), superseded_at: new Date() })).toBe("23514 password_tokens_ended_check");
    expect(await refused({ token_hash: randomBytes(31) })).toBe("23514 password_tokens_token_hash_check");
    expect(await refused({ address_hash: randomBytes(31) })).toBe("23514 password_tokens_address_hash_check");
    const start = new Date();
    const after = (hours: number) => new Date(start.getTime() + hours * 3_600_000);
    expect(await refused({ created_at: start, expires_at: after(73) })).toBe("23514 password_tokens_lifetime_check");
    await add(table, passwordToken(owner, { purpose: "two_factor", created_at: start, expires_at: after(72) }));
  });

  it("checks the counters and the custom roles", async () => {
    const attempt = { address_hash: hash32(), purpose: "sign_in", failure_count: 0, window_started_at: new Date() };
    await add("sign_in_attempts", attempt);
    expect(await outcome("sign_in_attempts", attempt)).toBe("23505 sign_in_attempts_pkey");
    expect(await outcome("sign_in_attempts", { ...attempt, purpose: "other" })).toBe("23514 sign_in_attempts_purpose_check");
    expect(await outcome("sign_in_attempts", { ...attempt, address_hash: randomBytes(31) })).toBe(
      "23514 sign_in_attempts_address_hash_check",
    );
    expect(await outcome("sign_in_attempts", { ...attempt, purpose: "reset", failure_count: -1 })).toBe(
      "23514 sign_in_attempts_failure_count_check",
    );

    const owner = await user();
    const role = { company_id: owner.company_id, name: "Estimator" };
    await add("custom_roles", { ...role, permission_keys: [] });
    await add("custom_roles", { ...role, permission_keys: ["ab", "read_jobs", "a".repeat(50)] });
    for (const keys of [["a"], ["Ab"], ["ab", "c d"], ["ab,cd"], ["a".repeat(51)], ["ab", null], [""]]) {
      expect(await outcome("custom_roles", { ...role, permission_keys: keys }), JSON.stringify(keys)).toBe(
        "23514 custom_roles_permission_keys_check",
      );
    }
    expect(await outcome("custom_roles", { ...role, name: " x" })).toBe("23514 custom_roles_name_check");
    expect(await outcome("custom_roles", { ...role, description: "x".repeat(501) })).toBe(
      "23514 custom_roles_description_check",
    );

    const custom_role_id = randomUUID();
    await add("custom_roles", { ...role, custom_role_id });
    await add("user_custom_roles", { ...owner, custom_role_id, removed_at: new Date() });
    await add("user_custom_roles", { ...owner, custom_role_id });
    expect(await outcome("user_custom_roles", { ...owner, custom_role_id })).toBe("23505 user_custom_roles_live_key");
  });
});

describe("a child never crosses companies (G2-10)", () => {
  it("refuses a user of another company in every child table", async () => {
    const theirs = await user();
    const mine = await user();
    // The company of one, the user of the other.
    const mixed = { company_id: mine.company_id, user_id: theirs.user_id };
    const custom_role_id = randomUUID();
    await add("custom_roles", { custom_role_id, company_id: mine.company_id, name: "Estimator" });
    const theirSession = await session(theirs);
    const cases: [string, Row, string][] = [
      ["users", { company_id: mine.company_id, display_name: "B", created_by: theirs.user_id }, "users_created_by_fkey"],
      ["sign_in_addresses", { ...mixed, email: email() }, "sign_in_addresses_user_id_fkey"],
      ["address_history", { ...mixed, previous_email: email(), new_email: email() }, "address_history_user_id_fkey"],
      [
        "address_history",
        { ...mine, previous_email: email(), new_email: email(), changed_by: theirs.user_id },
        "address_history_changed_by_fkey",
      ],
      ["credentials", { ...mixed }, "credentials_user_id_fkey"],
      ["authenticators", { ...mixed }, "authenticators_user_id_fkey"],
      ["recovery_codes", { ...mixed, code_hash: hash32() }, "recovery_codes_user_id_fkey"],
      ["sign_in_challenges", challenge(mixed), "sign_in_challenges_user_id_fkey"],
      ["user_roles", { ...mixed, role: "worker" }, "user_roles_user_id_fkey"],
      ["sessions", { ...mixed, tenant_lifecycle_version: 1, absolute_expires_at: soon() }, "sessions_user_id_fkey"],
      [
        "refresh_tokens",
        { company_id: mine.company_id, session_id: theirSession, token_hash: hash32(), expires_at: soon() },
        "refresh_tokens_session_id_fkey",
      ],
      ["password_tokens", passwordToken(mixed), "password_tokens_user_id_fkey"],
      ["user_custom_roles", { ...mixed, custom_role_id }, "user_custom_roles_user_id_fkey"],
      ["user_custom_roles", { ...theirs, custom_role_id }, "user_custom_roles_custom_role_id_fkey"],
    ];
    for (const [table, row, constraint] of cases) {
      expect(await outcome(table, row), constraint).toBe(`23503 ${constraint}`);
    }
  });

  it("refuses a company that does not exist", async () => {
    const company_id = randomUUID();
    expect(await outcome("users", { company_id, display_name: "Ada" })).toBe("23503 users_company_id_fkey");
    expect(await outcome("company_guards", { company_id })).toBe("23503 company_guards_company_id_fkey");
    expect(await outcome("custom_roles", { company_id, name: "x" })).toBe("23503 custom_roles_company_id_fkey");
  });
});
