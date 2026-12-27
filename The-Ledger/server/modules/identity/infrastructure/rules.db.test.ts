import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type DbPool, type TestPools } from "../../../platform/testing/index";

// G2-07, G2-08 and G2-197 (Phase 2 spec §3.12): the triggers, tried with direct SQL. Several
// statements sent as one query run as one transaction, which is where the deferred rule answers.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** The SQLSTATE and constraint that refused the statement, or "ok". */
async function outcome(pool: DbPool, sql: string, values?: unknown[]): Promise<string> {
  try {
    await pool.withClient((client) => client.query(sql, values));
    return "ok";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint ? `${code} ${constraint}` : `${code}`;
  }
}

const owner = async (sql: string, values: unknown[] = []) => expect(await outcome(pools.owner, sql, values), sql).toBe("ok");
const refused = (name: string) => `23514 ${name}`;

async function company(): Promise<string> {
  const id = randomUUID();
  await seedCompanies(pools.owner, id);
  return id;
}

type Status = "invited" | "active" | "deactivated";

async function user(
  companyId: string,
  options: { status?: Status; role?: string; activated?: boolean; createdBy?: string } = {},
): Promise<string> {
  const { status = "active", role, activated = status === "active", createdBy } = options;
  const id = randomUUID();
  await owner(
    `INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at, deactivated_at, created_by)
     VALUES ($1, $2, 'Ada', $3, CASE WHEN $4::boolean THEN now() END, CASE WHEN $3 = 'deactivated' THEN now() END, $5)`,
    [id, companyId, status, activated, createdBy ?? null],
  );
  if (role) await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, id, role]);
  return id;
}

const address = () => `u${randomBytes(8).toString("hex")}@example.test`;
const setUsers = (id: string, set: string) => `UPDATE identity.users SET ${set} WHERE user_id = '${id}'`;
const deactivate = (id: string) => setUsers(id, "status = 'deactivated', deactivated_at = now()");
const demote = (id: string) => `UPDATE identity.user_roles SET role = 'pm' WHERE user_id = '${id}'`;

/** One row in each table of a new company, so that every trigger has a row to answer for. */
async function world() {
  const companyId = await company();
  const userId = await user(companyId, { status: "invited", role: "worker" });
  const [sessionId, roleId] = [randomUUID(), randomUUID()];
  const ids = [companyId, userId];
  const hash = () => randomBytes(32);
  await owner("INSERT INTO identity.sign_in_addresses (company_id, user_id, email) VALUES ($1, $2, $3)", [...ids, address()]);
  await owner(
    "INSERT INTO identity.address_history (company_id, user_id, previous_email, new_email) VALUES ($1, $2, $3, $4)",
    [...ids, address(), address()],
  );
  await owner("INSERT INTO identity.credentials (company_id, user_id) VALUES ($1, $2)", ids);
  await owner("INSERT INTO identity.authenticators (company_id, user_id) VALUES ($1, $2)", ids);
  await owner("INSERT INTO identity.recovery_codes (company_id, user_id, code_hash) VALUES ($1, $2, $3)", [...ids, hash()]);
  await owner(
    `INSERT INTO identity.sign_in_challenges
       (company_id, user_id, token_hash, password_set_at, method, enrolled_at, password_checked_at, expires_at)
     VALUES ($1, $2, $3, now(), 'app', now(), now(), now())`,
    [...ids, hash()],
  );
  await owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     VALUES ($3, $1, $2, 1, now())`,
    [...ids, sessionId],
  );
  await owner(
    "INSERT INTO identity.refresh_tokens (company_id, session_id, token_hash, expires_at) VALUES ($1, $2, $3, now())",
    [companyId, sessionId, hash()],
  );
  await owner(
    `INSERT INTO identity.password_tokens (company_id, user_id, purpose, token_hash, address_hash, expires_at)
     VALUES ($1, $2, 'two_factor', $3, $4, now())`,
    [...ids, hash(), hash()],
  );
  await owner("INSERT INTO identity.custom_roles (custom_role_id, company_id, name) VALUES ($1, $2, 'x')", [roleId, companyId]);
  await owner("INSERT INTO identity.user_custom_roles (company_id, user_id, custom_role_id) VALUES ($1, $2, $3)", [...ids, roleId]);
  await owner("INSERT INTO identity.company_guards (company_id) VALUES ($1)", [companyId]);
  return { companyId, userId, sessionId };
}

// Each table with a protected column, the column that finds the world's row, and a changed value
// of each "never" column.
const uuid = "gen_random_uuid()";
const text = (column: string) => `${column} || 'x'`;
const bytes = (column: string) => `coalesce(${column}, ''::bytea) || '\\x00'::bytea`;
const later = (column: string) => `coalesce(${column}, now()) + interval '1 second'`;
const NEVER: [string, Record<string, string>][] = [
  ["users", { user_id: uuid, company_id: uuid, created_by: uuid, created_at: later("created_at") }],
  ["sign_in_addresses", { user_id: uuid, company_id: uuid }],
  [
    "address_history",
    {
      change_id: uuid, company_id: uuid, user_id: uuid, previous_email: text("previous_email"),
      new_email: text("new_email"), changed_by: uuid, changed_at: later("changed_at"),
    },
  ],
  ["credentials", { user_id: uuid, company_id: uuid }],
  ["authenticators", { user_id: uuid, company_id: uuid }],
  [
    "recovery_codes",
    { code_id: uuid, company_id: uuid, user_id: uuid, code_hash: bytes("code_hash"), created_at: later("created_at") },
  ],
  [
    "sign_in_challenges",
    {
      challenge_id: uuid, company_id: uuid, user_id: uuid, token_hash: bytes("token_hash"),
      password_set_at: later("password_set_at"), method: "'email'", enrolled_at: later("enrolled_at"),
      password_checked_at: later("password_checked_at"), code_box: bytes("code_box"),
      code_nonce: bytes("code_nonce"), code_key_id: "'k2'", created_at: later("created_at"),
      expires_at: later("expires_at"),
    },
  ],
  ["user_roles", { company_id: uuid, user_id: uuid }],
  [
    "sessions",
    {
      session_id: uuid, company_id: uuid, user_id: uuid, tenant_lifecycle_version: "tenant_lifecycle_version + 1",
      created_at: later("created_at"), absolute_expires_at: later("absolute_expires_at"),
    },
  ],
  [
    "refresh_tokens",
    {
      token_id: uuid, company_id: uuid, session_id: uuid, token_hash: bytes("token_hash"),
      issued_at: later("issued_at"), expires_at: later("expires_at"),
    },
  ],
  [
    "password_tokens",
    {
      token_id: uuid, company_id: uuid, user_id: uuid, purpose: "'reset'", token_hash: bytes("token_hash"),
      address_hash: bytes("address_hash"), created_at: later("created_at"), expires_at: later("expires_at"),
    },
  ],
];

describe("identity_column_frozen", () => {
  it.each(NEVER)("keeps every never column of %s", async (table, columns) => {
    const { companyId } = await world();
    for (const [column, value] of Object.entries(columns)) {
      expect(
        await outcome(pools.owner, `UPDATE identity.${table} SET ${column} = ${value} WHERE company_id = '${companyId}'`),
        column,
      ).toBe(refused("identity_column_frozen"));
    }
  });
});

describe("identity_column_once", () => {
  it("reports the frozen column when one update breaks a never and a once column", async () => {
    const { companyId } = await world();
    const where = `WHERE company_id = '${companyId}'`;
    expect(await outcome(pools.owner, `UPDATE identity.refresh_tokens SET rotated_at = now() ${where}`)).toBe("ok");
    expect(await outcome(pools.owner, `UPDATE identity.refresh_tokens SET rotated_at = NULL, expires_at = now() + interval '1 day' ${where}`))
      .toBe(refused("identity_column_frozen"));
  });

  it.each([
    ["recovery_codes", "used_at"],
    ["recovery_codes", "revoked_at"],
    ["sign_in_challenges", "ended_at"],
    ["refresh_tokens", "rotated_at"],
    ["password_tokens", "used_at"],
    ["password_tokens", "superseded_at"],
    ["users", "activated_at"],
  ])("sets %s.%s once", async (table, column) => {
    const { companyId } = await world();
    const set = (value: string) => outcome(pools.owner, `UPDATE identity.${table} SET ${column} = ${value} WHERE company_id = '${companyId}'`);
    expect(await set("now()")).toBe("ok");
    expect(await set(column)).toBe("ok");
    expect(await set(`${column} + interval '1 second'`)).toBe(refused("identity_column_once"));
    expect(await set("NULL")).toBe(refused("identity_column_once"));
  });

  it("sets a session's revocation once", async () => {
    const { sessionId } = await world();
    const set = (values: string) => outcome(pools.owner, `UPDATE identity.sessions SET ${values} WHERE session_id = '${sessionId}'`);
    expect(await set("revoked_at = now(), revoke_reason = 'logout'")).toBe("ok");
    for (const change of ["revoked_at = now() + interval '1 second'", "revoke_reason = 'revoke_all'", "revoked_at = NULL", "revoke_reason = NULL"]) {
      expect(await set(change), change).toBe(refused("identity_column_once"));
    }
  });

  it("releases an address once", async () => {
    const companyId = await company();
    const id = await user(companyId, { status: "deactivated" });
    await owner("INSERT INTO identity.sign_in_addresses (company_id, user_id, email, released_at) VALUES ($1, $2, $3, now())", [companyId, id, address()]);
    for (const value of ["released_at + interval '1 second'", "NULL"]) {
      expect(await outcome(pools.owner, `UPDATE identity.sign_in_addresses SET released_at = ${value} WHERE user_id = '${id}'`)).toBe(
        refused("identity_column_once"),
      );
    }
  });
});

describe("the user's status", () => {
  it.each(["app", "owner"] as const)("moves only as §4.2 allows, as %s", async (who) => {
    const companyId = await company();
    const run = (id: string, set: string) => outcome(pools[who], setUsers(id, set));
    const invited = await user(companyId, { status: "invited" });
    expect(await run(invited, "status = 'active', activated_at = now()")).toBe("ok");
    expect(await run(invited, "status = 'invited'")).toBe(refused("users_status_transition"));
    expect(await run(invited, "status = 'deactivated', deactivated_at = now()")).toBe("ok");
  });

  it("freezes an archived user, except to reactivate one who was activated", async () => {
    const companyId = await company();
    const used = await user(companyId, { status: "deactivated", activated: true });
    const never = await user(companyId, { status: "deactivated" });
    const run = (id: string, set: string) => outcome(pools.owner, setUsers(id, set));
    const frozen = refused("users_deactivated_frozen");
    for (const set of [
      "status = 'active'",
      "status = 'active', deactivated_at = NULL",
      "status = 'invited'",
      "display_name = 'Bo'",
      "company_id = gen_random_uuid()",
      "updated_at = now() + interval '1 second'",
      "activated_at = NULL",
      "status = 'invited', deactivated_at = NULL, activated_at = NULL",
    ]) {
      expect(await run(used, set), set).toBe(frozen);
    }
    const reactivate = "status = 'invited', deactivated_at = NULL, updated_at = now()";
    expect(await run(never, reactivate)).toBe(frozen);
    expect(await run(used, reactivate)).toBe("ok");
  });

  it("changes and releases an address only as the user's state allows", async () => {
    const companyId = await company();
    const row = async (status: Status, activated?: boolean) => {
      const id = await user(companyId, { status, activated });
      await owner("INSERT INTO identity.sign_in_addresses (company_id, user_id, email) VALUES ($1, $2, $3)", [companyId, id, address()]);
      return id;
    };
    const change = (id: string) => outcome(pools.app, "UPDATE identity.sign_in_addresses SET email = $2 WHERE user_id = $1", [id, address()]);
    const release = (id: string) => outcome(pools.app, "UPDATE identity.sign_in_addresses SET released_at = now() WHERE user_id = $1", [id]);
    const [invited, active, archived, cancelled] = [
      await row("invited"),
      await row("active"),
      await row("deactivated", true),
      await row("deactivated"),
    ];
    expect(await change(invited)).toBe("ok");
    for (const id of [active, archived, cancelled]) expect(await change(id)).toBe(refused("sign_in_addresses_email_frozen"));
    for (const id of [invited, active, archived]) expect(await release(id)).toBe(refused("sign_in_addresses_release"));
    expect(await release(cancelled)).toBe("ok");
    expect(
      await outcome(
        pools.owner,
        "INSERT INTO identity.sign_in_addresses (company_id, user_id, email, released_at) VALUES ($1, $2, $3, now())",
        [companyId, await user(companyId), address()],
      ),
    ).toBe(refused("sign_in_addresses_release"));
  });

  it("only ever withdraws the right to replace an authenticator", async () => {
    const { sessionId } = await world();
    const set = (value: boolean) =>
      outcome(pools.app, "UPDATE identity.sessions SET may_replace_authenticator = $2 WHERE session_id = $1", [sessionId, value]);
    expect(await set(false)).toBe("ok");
    expect(await set(true)).toBe(refused("sessions_replacement_right"));
  });
});

describe("identity_no_delete", () => {
  const kept = [
    "users", "sign_in_addresses", "address_history", "credentials", "authenticators", "recovery_codes",
    "sign_in_challenges", "user_roles", "sessions", "refresh_tokens", "password_tokens", "custom_roles",
    "user_custom_roles", "company_guards",
  ];

  it.each(kept)("refuses the owner DELETE and TRUNCATE on %s", async (table) => {
    const { companyId } = await world();
    expect(await outcome(pools.owner, `DELETE FROM identity.${table} WHERE company_id = '${companyId}'`)).toBe(
      refused("identity_no_delete"),
    );
    // CASCADE, or a referencing key answers before the trigger does.
    expect(await outcome(pools.owner, `TRUNCATE identity.${table} CASCADE`)).toBe(refused("identity_no_delete"));
  });

  it("lets the owner trim the counters", async () => {
    const hash = randomBytes(32);
    await owner(
      "INSERT INTO identity.sign_in_attempts (address_hash, purpose, failure_count, window_started_at) VALUES ($1, 'reset', 1, now())",
      [hash],
    );
    await owner("DELETE FROM identity.sign_in_attempts WHERE address_hash = $1", [hash]);
  });
});

describe("users_last_active_ceo", () => {
  const lastCeo = refused("users_last_active_ceo");
  const lone = async () => {
    const companyId = await company();
    return { companyId, ceo: await user(companyId, { role: "ceo" }) };
  };

  it.each(["app", "owner"] as const)("refuses %s the removal of the only active CEO", async (who) => {
    const { ceo } = await lone();
    expect(await outcome(pools[who], deactivate(ceo))).toBe(lastCeo);
    expect(await outcome(pools[who], demote(ceo))).toBe(lastCeo);
    expect(await outcome(pools[who], `${demote(ceo)}; ${deactivate(ceo)}`)).toBe(lastCeo);
    expect(await outcome(pools[who], `${deactivate(ceo)}; ${demote(ceo)}`)).toBe(lastCeo);
  });

  it.each(["app", "owner"] as const)("lets %s remove one of two active CEOs, but not both", async (who) => {
    const { companyId, ceo } = await lone();
    const second = await user(companyId, { role: "ceo" });
    expect(await outcome(pools[who], `${deactivate(ceo)}; ${deactivate(second)}`)).toBe(lastCeo);
    expect(await outcome(pools[who], deactivate(ceo))).toBe("ok");
    expect(await outcome(pools[who], demote(second))).toBe(lastCeo);
  });

  it("answers at commit, so another CEO may be made later in the same transaction", async () => {
    const { companyId, ceo } = await lone();
    const pm = await user(companyId, { role: "pm" });
    expect(
      await outcome(pools.app, `${demote(ceo)}; UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = '${pm}'`),
    ).toBe("ok");
  });

  it("does not count an invited CEO, and ignores people who are not the CEO", async () => {
    const { companyId, ceo } = await lone();
    await user(companyId, { status: "invited", role: "ceo" });
    expect(await outcome(pools.owner, deactivate(ceo))).toBe(lastCeo);

    const other = await company();
    const invitedCeo = await user(other, { status: "invited", role: "ceo" });
    const pm = await user(other, { role: "pm" });
    expect(await outcome(pools.app, demote(invitedCeo))).toBe("ok");
    expect(await outcome(pools.app, deactivate(pm))).toBe("ok");
  });

  it("allows the replacement only by a CEO the script creates in the same transaction (G2-197)", async () => {
    const { companyId, ceo } = await lone();
    await user(companyId, { status: "invited", role: "ceo" });
    const create = (createdBy: string) => {
      const id = randomUUID();
      return `INSERT INTO identity.users (user_id, company_id, display_name, created_by) VALUES ('${id}', '${companyId}', 'New', ${createdBy});
        INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ('${companyId}', '${id}', 'ceo')`;
    };
    for (const remove of [deactivate(ceo), demote(ceo)]) {
      expect(await outcome(pools.app, remove)).toBe(lastCeo);
      expect(await outcome(pools.app, `${remove}; ${create(`'${ceo}'`)}`)).toBe(lastCeo);
    }
    expect(await outcome(pools.app, `${deactivate(ceo)}; ${create("NULL")}`)).toBe("ok");
  });

  it.each([
    ["already activated", "'invited', now(), NULL"],
    ["not invited", "'deactivated', NULL, now()"],
  ])("does not take a new CEO that is %s for the replacement", async (_case, state) => {
    const { companyId, ceo } = await lone();
    const id = randomUUID();
    const create = `INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at, deactivated_at)
        VALUES ('${id}', '${companyId}', 'New', ${state});
      INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ('${companyId}', '${id}', 'ceo')`;
    expect(await outcome(pools.owner, `${deactivate(ceo)}; ${create}`)).toBe(lastCeo);
  });

  it("refuses the second of two transactions that remove different CEOs without the guard", async () => {
    const { companyId, ceo } = await lone();
    const second = await user(companyId, { role: "ceo" });
    await owner("INSERT INTO identity.company_guards (company_id) VALUES ($1)", [companyId]);
    // One query is one transaction. The rule is made to answer at the update, and the transaction is
    // then held open, so the second is certainly checked before the first has committed.
    const remove = (id: string, seconds: number) =>
      outcome(pools.app, `SET CONSTRAINTS ALL IMMEDIATE; ${deactivate(id)}; SELECT pg_sleep(${seconds})`);
    const first = remove(ceo, 1.5);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await Promise.all([first, remove(second, 0)])).toEqual(["ok", lastCeo]);
  });
});
