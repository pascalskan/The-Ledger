import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type DbPool, type TestPools } from "../../../platform/testing/index";

// G2-05 and G2-06 (Phase 2 spec §3.11): what each runtime role can really do, tried as that role,
// and the complete privilege list of the schema.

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

type Table = {
  table: string;
  columns: string[];
  appInsert: string[];
  appUpdate: string[];
  appReads: string[];
  workerReads: string[];
  workerInsert: string[];
  workerUpdate: string[];
};

const words = (list: string) => list.split(" ").filter(Boolean);

/** `runtime` is what ledger_runtime holds, so both roles; the rest is one role's own. */
function spec(
  table: string,
  columns: string,
  grants: { reads?: "both" | "app" | string; insert?: string; update?: string; runtimeUpdate?: string; workerInsert?: string },
): Table {
  const all = words(columns);
  const runtimeUpdate = words(grants.runtimeUpdate ?? "");
  const reads = grants.reads;
  return {
    table,
    columns: all,
    appInsert: words(grants.insert ?? ""),
    appUpdate: [...runtimeUpdate, ...words(grants.update ?? "")],
    appReads: reads ? all : [],
    workerReads: reads === "both" ? all : reads && reads !== "app" ? words(reads) : [],
    workerInsert: words(grants.workerInsert ?? ""),
    workerUpdate: runtimeUpdate,
  };
}

const linkColumns = "company_id user_id purpose token_hash address_hash expires_at";

const TABLES: Table[] = [
  spec("users", "user_id company_id display_name status created_by created_at activated_at deactivated_at updated_at", {
    reads: "both",
    insert: "user_id company_id display_name created_by",
    update: "status activated_at deactivated_at updated_at",
  }),
  spec("sign_in_addresses", "user_id company_id email released_at", {
    reads: "both",
    insert: "user_id company_id email",
    update: "email released_at",
  }),
  spec("address_history", "change_id company_id user_id previous_email new_email changed_by changed_at", {
    reads: "app",
    insert: "company_id user_id previous_email new_email changed_by",
  }),
  spec(
    "credentials",
    "user_id company_id password_hash password_set_at reentry_count reentry_window_started_at reentry_blocked_until email_code_sends email_code_last_send_at email_code_failures email_code_refunds",
    {
      reads: "app",
      insert: "user_id company_id password_hash password_set_at",
      update:
        "password_hash password_set_at reentry_count reentry_window_started_at reentry_blocked_until email_code_sends email_code_last_send_at email_code_failures email_code_refunds",
    },
  ),
  spec(
    "authenticators",
    "user_id company_id secret_box secret_nonce key_id confirmed_at pending_box pending_nonce pending_key_id pending_created_at pending_from_recovery changes_held_until last_used_step recent_failures updated_at",
    {
      reads: "app",
      insert: "user_id company_id pending_box pending_nonce pending_key_id pending_created_at pending_from_recovery",
      update:
        "secret_box secret_nonce key_id confirmed_at pending_box pending_nonce pending_key_id pending_created_at pending_from_recovery changes_held_until last_used_step recent_failures updated_at",
    },
  ),
  spec("recovery_codes", "code_id company_id user_id code_hash created_at used_at revoked_at", {
    reads: "app",
    insert: "company_id user_id code_hash",
    update: "used_at revoked_at",
  }),
  spec(
    "sign_in_challenges",
    "challenge_id company_id user_id token_hash password_set_at method enrolled_at password_checked_at code_box code_nonce code_key_id created_at expires_at recovery_failures ended_at",
    {
      reads: "app",
      insert:
        "challenge_id company_id user_id token_hash method password_set_at enrolled_at password_checked_at code_box code_nonce code_key_id expires_at",
      update: "recovery_failures ended_at",
    },
  ),
  spec("user_roles", "company_id user_id role updated_at", {
    reads: "both",
    insert: "company_id user_id role",
    update: "role updated_at",
  }),
  spec(
    "sessions",
    "session_id company_id user_id tenant_lifecycle_version created_at absolute_expires_at may_replace_authenticator revoked_at revoke_reason",
    {
      reads: "both",
      insert: "session_id company_id user_id tenant_lifecycle_version absolute_expires_at may_replace_authenticator",
      update: "may_replace_authenticator",
      runtimeUpdate: "revoked_at revoke_reason",
    },
  ),
  spec("refresh_tokens", "token_id company_id session_id token_hash issued_at expires_at rotated_at", {
    reads: "app",
    insert: "company_id session_id token_hash expires_at",
    update: "rotated_at",
  }),
  spec(
    "password_tokens",
    "token_id company_id user_id purpose token_hash address_hash created_at expires_at used_at superseded_at",
    {
      reads: "token_id company_id user_id purpose address_hash created_at expires_at used_at superseded_at",
      insert: linkColumns,
      update: "used_at",
      runtimeUpdate: "superseded_at",
      workerInsert: linkColumns,
    },
  ),
  spec(
    "custom_roles",
    "custom_role_id company_id name description permission_keys created_at updated_at archived_at",
    {},
  ),
  spec("user_custom_roles", "company_id user_id custom_role_id assigned_at removed_at", {}),
  spec("sign_in_attempts", "address_hash purpose failure_count window_started_at blocked_until", {
    reads: "app",
    insert: "address_hash purpose failure_count window_started_at blocked_until",
    update: "address_hash purpose failure_count window_started_at blocked_until",
  }),
  spec("company_guards", "company_id locked_at", { reads: "app", insert: "company_id", update: "locked_at" }),
];

// A privilege is checked before any row is touched, so these probes change nothing. A permitted
// insert is proved with real rows below, and the permitted update matches no row.
const insertNaming = (table: string, columns: readonly string[]) =>
  `INSERT INTO identity.${table} (${columns.join(", ")}) VALUES (${columns.map(() => "DEFAULT").join(", ")})`;
const updateOf = (table: string, column: string) => `UPDATE identity.${table} SET ${column} = DEFAULT WHERE false`;

describe.each(TABLES)("identity.$table as the runtime roles", (t) => {
  it.each(["app", "worker"] as const)("lets ledger_%s read exactly its columns", async (who) => {
    const readable = who === "app" ? t.appReads : t.workerReads;
    for (const column of t.columns) {
      expect(await outcome(pools[who], `SELECT ${column} FROM identity.${t.table}`), column).toBe(
        readable.includes(column) ? "ok" : "42501",
      );
    }
  });

  it.each(["app", "worker"] as const)("lets ledger_%s update exactly its columns", async (who) => {
    const updatable = who === "app" ? t.appUpdate : t.workerUpdate;
    for (const column of t.columns) {
      expect(await outcome(pools[who], updateOf(t.table, column)), column).toBe(
        updatable.includes(column) ? "ok" : "42501",
      );
    }
  });

  it.each(["app", "worker"] as const)("refuses ledger_%s an insert that names an ungranted column", async (who) => {
    const granted = who === "app" ? t.appInsert : t.workerInsert;
    for (const column of t.columns.filter((name) => !granted.includes(name))) {
      expect(await outcome(pools[who], insertNaming(t.table, [...granted, column])), column).toBe("42501");
    }
  });

  it.each(["app", "worker"] as const)("refuses DELETE and TRUNCATE to ledger_%s", async (who) => {
    expect(await outcome(pools[who], `DELETE FROM identity.${t.table}`)).toBe("42501");
    expect(await outcome(pools[who], `TRUNCATE identity.${t.table} CASCADE`)).toBe("42501");
  });
});

describe("the writes the runtime roles need, on real rows", () => {
  async function ok(pool: DbPool, sql: string, values: unknown[] = []): Promise<void> {
    expect(await outcome(pool, sql, values), sql).toBe("ok");
  }

  it("inserts with every granted column and updates every granted column", async () => {
    const [companyId, userId, sessionId, challengeId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await seedCompanies(pools.owner, companyId);
    const address = () => `u${randomBytes(8).toString("hex")}@example.test`;
    const hash = () => randomBytes(32);
    const ids = [companyId, userId];
    const app = (sql: string, values: unknown[] = []) => ok(pools.app, sql, values);

    await app("INSERT INTO identity.company_guards (company_id) VALUES ($1)", [companyId]);
    await app("SELECT 1 FROM identity.company_guards WHERE company_id = $1 FOR UPDATE", [companyId]);
    await app(
      "INSERT INTO identity.users (user_id, company_id, display_name, created_by) VALUES ($2, $1, 'Ada', NULL)",
      ids,
    );
    await app("INSERT INTO identity.sign_in_addresses (user_id, company_id, email) VALUES ($2, $1, $3)", [
      ...ids,
      address(),
    ]);
    await app("UPDATE identity.sign_in_addresses SET email = $2 WHERE user_id = $1", [userId, address()]);
    await app("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, 'worker')", ids);
    await app("UPDATE identity.user_roles SET role = 'pm', updated_at = now() WHERE user_id = $1", [userId]);
    await app("UPDATE identity.users SET status = 'active', activated_at = now(), updated_at = now() WHERE user_id = $1", [
      userId,
    ]);
    await app(
      `INSERT INTO identity.address_history (company_id, user_id, previous_email, new_email, changed_by)
       VALUES ($1, $2, $3, $4, $2)`,
      [...ids, address(), address()],
    );
    await app(
      `INSERT INTO identity.credentials (user_id, company_id, password_hash, password_set_at)
       VALUES ($2, $1, $3, now())`,
      [...ids, `$2b$12$${"a".repeat(53)}`],
    );
    await app(
      `UPDATE identity.credentials SET password_hash = NULL, password_set_at = NULL, reentry_count = 1,
         reentry_window_started_at = now(), reentry_blocked_until = now(), email_code_sends = ARRAY[now()],
         email_code_last_send_at = now(), email_code_failures = ARRAY[now()], email_code_refunds = ARRAY[now()]
       WHERE user_id = $1`,
      [userId],
    );
    await app(
      `INSERT INTO identity.authenticators
         (user_id, company_id, pending_box, pending_nonce, pending_key_id, pending_created_at, pending_from_recovery)
       VALUES ($2, $1, $3, $4, 'k1', now(), false)`,
      [...ids, randomBytes(36), randomBytes(12)],
    );
    await app(
      `UPDATE identity.authenticators SET secret_box = pending_box, secret_nonce = pending_nonce,
         key_id = pending_key_id, confirmed_at = now(), pending_box = NULL, pending_nonce = NULL,
         pending_key_id = NULL, pending_created_at = NULL, pending_from_recovery = NULL,
         changes_held_until = now(), last_used_step = 1, recent_failures = ARRAY[now()], updated_at = now()
       WHERE user_id = $1`,
      [userId],
    );
    await app("INSERT INTO identity.recovery_codes (company_id, user_id, code_hash) VALUES ($1, $2, $3)", [...ids, hash()]);
    await app("UPDATE identity.recovery_codes SET used_at = now(), revoked_at = now() WHERE user_id = $1", [userId]);
    await app(
      `INSERT INTO identity.sign_in_challenges
         (challenge_id, company_id, user_id, token_hash, method, password_set_at, enrolled_at, password_checked_at,
          code_box, code_nonce, code_key_id, expires_at)
       VALUES ($1, $2, $3, $4, 'email', now(), NULL, now(), $5, $6, 'k1', now() + interval '10 minutes')`,
      [challengeId, ...ids, hash(), randomBytes(22), randomBytes(12)],
    );
    await app("UPDATE identity.sign_in_challenges SET recovery_failures = 1, ended_at = now() WHERE challenge_id = $1", [
      challengeId,
    ]);
    await app(
      `INSERT INTO identity.sessions
         (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at, may_replace_authenticator)
       VALUES ($1, $2, $3, 1, now() + interval '30 days', true)`,
      [sessionId, ...ids],
    );
    await app("UPDATE identity.sessions SET may_replace_authenticator = false WHERE session_id = $1", [sessionId]);
    await app(
      `INSERT INTO identity.refresh_tokens (company_id, session_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '7 days')`,
      [companyId, sessionId, hash()],
    );
    await app("UPDATE identity.refresh_tokens SET rotated_at = now() WHERE session_id = $1", [sessionId]);

    const link = `INSERT INTO identity.password_tokens (${linkColumns.split(" ").join(", ")})
       VALUES ($1, $2, $3, $4, $5, now() + interval '1 hour')`;
    const workerHash = hash();
    await ok(pools.worker, link, [...ids, "reset", workerHash, hash()]);
    await ok(pools.worker, "UPDATE identity.password_tokens SET superseded_at = now() WHERE user_id = $1 AND superseded_at IS NULL", [userId]);
    const appHash = hash();
    await app(link, [...ids, "two_factor", appHash, hash()]);
    await app("UPDATE identity.password_tokens SET used_at = now() WHERE token_hash = $1", [appHash]);
    await ok(pools.worker, "UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1", [
      sessionId,
    ]);

    const addressHash = hash();
    await app(
      `INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at)
       VALUES ($1, 'sign_in', 1, now())`,
      [addressHash],
    );
    await app("UPDATE identity.sign_in_attempts SET failure_count = 2, blocked_until = now() WHERE address_hash = $1", [
      addressHash,
    ]);

    // Archiving a user who was activated, then the cancelled-invitation release, on a second user.
    await app("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [userId]);
    const invited = randomUUID();
    await app("INSERT INTO identity.users (user_id, company_id, display_name) VALUES ($1, $2, 'Bo')", [invited, companyId]);
    await app("INSERT INTO identity.sign_in_addresses (user_id, company_id, email) VALUES ($1, $2, $3)", [
      invited,
      companyId,
      address(),
    ]);
    await app("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [invited]);
    await app("UPDATE identity.sign_in_addresses SET released_at = now() WHERE user_id = $1", [invited]);
  });
});

describe("the complete privilege list of the schema", () => {
  it("is exactly the specified one, to any role or PUBLIC", async () => {
    const result = await pools.owner.withClient((client) =>
      client.query(
        `WITH acls (object, owner, acl) AS (
           SELECT 'schema', nspowner, coalesce(nspacl, acldefault('n', nspowner))
             FROM pg_namespace WHERE nspname = 'identity'
           UNION ALL
           SELECT relname::text, relowner, coalesce(relacl, acldefault('r', relowner))
             FROM pg_class WHERE relnamespace = 'identity'::regnamespace AND relkind <> 'i'
           UNION ALL
           SELECT c.relname || '.' || a.attname, c.relowner, a.attacl
             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relnamespace = 'identity'::regnamespace AND a.attacl IS NOT NULL
           UNION ALL
           SELECT proname || '()', proowner, coalesce(proacl, acldefault('f', proowner))
             FROM pg_proc WHERE pronamespace = 'identity'::regnamespace
           UNION ALL
           SELECT 'default privileges', defaclrole, defaclacl
             FROM pg_default_acl WHERE defaclnamespace = 'identity'::regnamespace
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
      "SELECT users",
      "SELECT sign_in_addresses",
      "SELECT user_roles",
      "SELECT sessions",
      "UPDATE sessions.revoked_at",
      "UPDATE sessions.revoke_reason",
      "UPDATE password_tokens.superseded_at",
      ...TABLES.find((t) => t.table === "password_tokens")!.workerReads.map((c) => `SELECT password_tokens.${c}`),
    ];
    const app = [
      "EXECUTE user_is_active()",
      "EXECUTE user_is_ceo()",
      "INSERT sign_in_attempts",
      "UPDATE sign_in_attempts",
      "SELECT password_tokens",
      "SELECT sign_in_attempts",
      "SELECT company_guards",
      ...["address_history", "credentials", "authenticators", "recovery_codes", "sign_in_challenges", "refresh_tokens"].map(
        (table) => `SELECT ${table}`,
      ),
    ];
    for (const t of TABLES) {
      if (t.table === "sign_in_attempts") continue;
      app.push(...t.appInsert.map((c) => `INSERT ${t.table}.${c}`));
      app.push(...t.appUpdate.filter((c) => !t.workerUpdate.includes(c)).map((c) => `UPDATE ${t.table}.${c}`));
    }
    const expected = [
      ...runtime.map((privilege) => `ledger_runtime ${privilege}`),
      ...app.map((privilege) => `ledger_app ${privilege}`),
      ...linkColumns.split(" ").map((c) => `ledger_worker INSERT password_tokens.${c}`),
    ];

    expect(result.rows.map((row: { line: string }) => row.line).sort()).toEqual(expected.sort());
  });
});
