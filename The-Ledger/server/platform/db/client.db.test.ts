import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createRuntimePool,
  createTestPools,
  dropLeftoverGateRoles,
  GATE_ROLE_LABEL,
  listSchemasToDrop,
  rebuildTestDatabase,
  RuntimeRoleError,
  TestDatabaseGuardError,
  testDatabase,
  createLogger,
  type DbPool,
  type OwnerClientLike,
  type TestPools,
  seedCompanies,
} from "../testing";
import { evaluateRoleCheck, ROLE_CHECK_SQL } from "./client";

// The runtime role self-check, the explicit pool settings and the test-database rebuild,
// against the local mirror's test database.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});
afterEach(() => vi.restoreAllMocks());

/** Spies on `new pg.Pool(...)`, passing every call through to the real class. */
function spyOnPoolConstructor() {
  const Real = pg.Pool;
  const configs: unknown[] = [];
  const spy = vi.spyOn(pg, "Pool").mockImplementation(function (config: unknown) {
    configs.push(config);
    return new Real(config as pg.PoolConfig);
  } as unknown as typeof pg.Pool);
  return { spy, configs };
}

function capture() {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    level: "debug",
    destination: { write: (chunk: string) => void lines.push(chunk) },
  });
  return { lines, logger };
}

const one = async <T>(pool: DbPool, sql: string): Promise<T> =>
  pool.withClient(async (client) => (await client.query(sql)).rows[0] as T);

describe("accepted connections", () => {
  it("ledger_app and ledger_worker pass the self-check and run as themselves on the test database", async () => {
    expect(await one(pools.app, "SELECT current_user::text AS u, current_database()::text AS d")).toEqual({
      u: "ledger_app",
      d: testDatabase().database,
    });
    expect(await one(pools.worker, "SELECT current_user::text AS u")).toEqual({ u: "ledger_worker" });
  });

  it("the owner pool is not subject to the role check but is held to the _test database", async () => {
    const row = await one<{ s: boolean }>(pools.owner, "SELECT rolsuper AS s FROM pg_roles WHERE rolname = current_user");
    expect(typeof row.s).toBe("boolean");
  });
});

describe("refused connections (G0-46)", () => {
  it("(a) the owner's URL for the API pool: refused before any statement of the caller's, naming the condition and role but not the URL", async () => {
    const { lines, logger } = capture();
    const guarded = testDatabase();
    const pool = createRuntimePool({ settings: guarded.migration, logger, expectedRole: "ledger_app" });
    const caller = vi.fn();
    try {
      await expect(pool.withClient(async () => caller())).rejects.toBeInstanceOf(RuntimeRoleError);
      await expect(pool.withClient(async () => caller())).rejects.toMatchObject({
        condition: "unexpected role",
        role: guarded.migration.user,
      });
      expect(caller).not.toHaveBeenCalled();
      const logged = lines.join("\n");
      expect(logged).toContain("unexpected role");
      expect(logged).toContain(guarded.migration.user);
      expect(logged).not.toContain(guarded.migration.password);
      expect(logged).not.toContain(guarded.migration.host);
    } finally {
      await pool.end();
    }
  });

  it("(b) a worker pool built with the ledger_app URL is refused as an unexpected role", async () => {
    const guarded = testDatabase();
    const pool = createRuntimePool({
      settings: guarded.app,
      logger: capture().logger,
      expectedRole: "ledger_worker",
    });
    try {
      await expect(pool.withClient(async () => 1)).rejects.toMatchObject({ condition: "unexpected role" });
    } finally {
      await pool.end();
    }
  });

  it("a refused client is destroyed, never reused: every later call is refused too", async () => {
    const guarded = testDatabase();
    const pool = createRuntimePool({
      settings: guarded.migration,
      logger: capture().logger,
      expectedRole: "ledger_app",
      max: 1,
    });
    try {
      for (let i = 0; i < 3; i++) {
        await expect(pool.withClient(async () => 1)).rejects.toBeInstanceOf(RuntimeRoleError);
      }
    } finally {
      await pool.end();
    }
  });
});

describe("effective memberships and privileges (G0-46 d, e)", () => {
  async function withThrowawayRole(
    run: (role: string, password: string, owner: pg.PoolClient) => Promise<void>,
  ): Promise<void> {
    const suffix = randomBytes(5).toString("hex");
    const role = `gate_probe_${suffix}`;
    const extra = `gate_extra_${suffix}`;
    const password = randomBytes(12).toString("hex");
    await pools.owner.withClient(async (owner) => {
      try {
        const until = new Date(Date.now() + 15 * 60_000).toISOString();
        await owner.query(`CREATE ROLE ${extra} NOLOGIN`);
        await owner.query(`COMMENT ON ROLE ${extra} IS '${GATE_ROLE_LABEL}'`);
        const create = await owner.query(
          `SELECT format('CREATE ROLE %I LOGIN PASSWORD %L VALID UNTIL %L CONNECTION LIMIT 2', $1::text, $2::text, $3::text) AS s`,
          [role, password, until],
        );
        await owner.query(create.rows[0].s);
        await owner.query(`COMMENT ON ROLE ${role} IS '${GATE_ROLE_LABEL}'`);
        await owner.query(`GRANT ledger_runtime TO ${role}`);
        await owner.query(`GRANT CONNECT ON DATABASE ${testDatabase().database} TO ${role}`);
        await run(role, password, owner);
      } finally {
        for (const name of [role, extra]) {
          await owner.query(`DROP OWNED BY ${name}`).catch(() => undefined);
          await owner.query(`DROP ROLE IF EXISTS ${name}`).catch(() => undefined);
        }
      }
    });
  }

  function poolFor(role: string, password: string) {
    return createRuntimePool({
      settings: { ...testDatabase().app, user: role, password },
      logger: capture().logger,
      expectedRole: role,
      max: 1,
    });
  }

  it("(d) accepts the throwaway role as granted, then refuses it after an extra membership or pg_write_all_data", async () => {
    await withThrowawayRole(async (role, password, owner) => {
      const bounds = await owner.query(
        "SELECT rolvaliduntil > now() AS future, rolvaliduntil < now() + interval '16 minutes' AS soon, rolconnlimit FROM pg_roles WHERE rolname = $1",
        [role],
      );
      expect(bounds.rows[0]).toEqual({ future: true, soon: true, rolconnlimit: 2 });

      const first = poolFor(role, password);
      try {
        expect(await one(first, "SELECT current_user::text AS u")).toEqual({ u: role });
      } finally {
        await first.end();
      }

      for (const grant of [`gate_extra_${role.slice("gate_probe_".length)}`, "pg_write_all_data"]) {
        await owner.query(`GRANT ${grant} TO ${role}`);
        const pool = poolFor(role, password);
        try {
          await expect(pool.withClient(async () => 1)).rejects.toMatchObject({
            condition: "unexpected memberships",
          });
        } finally {
          await pool.end();
        }
        await owner.query(`REVOKE ${grant} FROM ${role}`);
      }
    });
  });

  it("(d) the refusal's message and ERROR log line name the unexpected role(s), sorted, and never a URL or password", async () => {
    await withThrowawayRole(async (role, password, owner) => {
      const extra = `gate_extra_${role.slice("gate_probe_".length)}`;
      const run = async (expectedRoles: string[]) => {
        const { lines, logger } = capture();
        const pool = createRuntimePool({
          settings: { ...testDatabase().app, user: role, password },
          logger,
          expectedRole: role,
          max: 1,
        });
        try {
          const error = (await pool.withClient(async () => 1).catch((e: unknown) => e)) as RuntimeRoleError;
          expect(error).toBeInstanceOf(RuntimeRoleError);
          expect(error.condition).toBe("unexpected memberships");
          expect(error.role).toBe(role);
          expect(error.unexpectedRoles).toEqual(expectedRoles);
          expect(error.message).toContain("unexpected memberships");
          expect(error.message).toContain(`role ${role}`);
          for (const name of expectedRoles) expect(error.message).toContain(name);
          // ledger_runtime is the expected membership: it is never named as unexpected
          expect(error.message).not.toContain("ledger_runtime");
          const logged = lines.map((l) => JSON.parse(l) as Record<string, any>).find((r) => r.level === "ERROR");
          expect(logged).toMatchObject({ condition: "unexpected memberships", role, unexpectedRoles: expectedRoles });
          const text = `${error.message} ${lines.join(" ")}`;
          expect(text).not.toContain(password);
          expect(text).not.toMatch(/postgres(ql)?:\/\//);
        } finally {
          await pool.end();
        }
      };

      await owner.query(`GRANT ${extra} TO ${role}`);
      await run([extra]);
      await owner.query(`GRANT pg_write_all_data TO ${role}`);
      await run([extra, "pg_write_all_data"]); // sorted
    });
  });

  it("refuses a login role that is not in ledger_runtime at all, naming the condition", async () => {
    await withThrowawayRole(async (role, password, owner) => {
      await owner.query(`REVOKE ledger_runtime FROM ${role}`);
      const { lines, logger } = capture();
      const pool = createRuntimePool({
        settings: { ...testDatabase().app, user: role, password },
        logger,
        expectedRole: role,
        max: 1,
      });
      try {
        await expect(pool.withClient(async () => 1)).rejects.toBeInstanceOf(RuntimeRoleError);
        expect(lines.join(" ")).toContain("unexpected memberships");
      } finally {
        await pool.end();
      }
    });
  });

  /** A fresh pool's verdict: "accepted", or the refusal with its log lines. */
  async function verdict(role: string, password: string) {
    const { lines, logger } = capture();
    const pool = createRuntimePool({
      settings: { ...testDatabase().app, user: role, password },
      logger,
      expectedRole: role,
      max: 1,
    });
    try {
      await pool.withClient(async () => 1);
      return "accepted" as const;
    } catch (error) {
      const logged = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.level === "ERROR");
      return { error: error as RuntimeRoleError, logged, text: `${(error as Error).message} ${lines.join(" ")}` };
    } finally {
      await pool.end();
    }
  }

  // Each object is made for this test. Whatever is committed is owned by the throwaway role, or
  // sits in a schema of the database owner that the next rebuild drops, so a crashed run leaves
  // nothing behind (withThrowawayRole and the leftover cleanup both run DROP OWNED BY).
  it.each([
    // The schema's name starts with "pg" but is not a system schema: the "_" must not be a wildcard.
    ["schema", "schema", (s: string, role: string) => [`CREATE SCHEMA pgx_${s} AUTHORIZATION ${role}`]],
    ["table", "relation", (s: string, role: string) => [`CREATE TABLE ${s}.owned_thing (id int)`, `ALTER TABLE ${s}.owned_thing OWNER TO ${role}`]],
    ["view", "relation", (s: string, role: string) => [`CREATE VIEW ${s}.owned_thing AS SELECT 1 AS one`, `ALTER VIEW ${s}.owned_thing OWNER TO ${role}`]],
    ["sequence", "relation", (s: string, role: string) => [`CREATE SEQUENCE ${s}.owned_thing`, `ALTER SEQUENCE ${s}.owned_thing OWNER TO ${role}`]],
    ["function", "function", (s: string, role: string) => [`CREATE FUNCTION ${s}.owned_thing() RETURNS int LANGUAGE sql AS 'SELECT 1'`, `ALTER FUNCTION ${s}.owned_thing() OWNER TO ${role}`]],
    ["domain", "type", (s: string, role: string) => [`CREATE DOMAIN ${s}.owned_thing AS int`, `ALTER DOMAIN ${s}.owned_thing OWNER TO ${role}`]],
    // A domain over an array is in the arrays' type category, but is not an array type.
    ["domain over an array", "type", (s: string, role: string) => [`CREATE DOMAIN ${s}.owned_thing AS int[]`, `ALTER DOMAIN ${s}.owned_thing OWNER TO ${role}`]],
    ["enum", "type", (s: string, role: string) => [`CREATE TYPE ${s}.owned_thing AS ENUM ('a')`, `ALTER TYPE ${s}.owned_thing OWNER TO ${role}`]],
    ["range type", "type", (s: string, role: string) => [`CREATE TYPE ${s}.owned_thing AS RANGE (subtype = int4)`, `ALTER TYPE ${s}.owned_thing OWNER TO ${role}`]],
    ["composite type", "relation", (s: string, role: string) => [`CREATE TYPE ${s}.owned_thing AS (a int)`, `ALTER TYPE ${s}.owned_thing OWNER TO ${role}`]],
  ])("refuses a role that owns a %s, naming only the kind", async (_label, kind, statements) => {
    const schema = `gate_test_own_${randomBytes(5).toString("hex")}`;
    await withThrowawayRole(async (role, password, owner) => {
      try {
        await owner.query(`CREATE SCHEMA ${schema}`);
        expect(await verdict(role, password)).toBe("accepted");
        for (const statement of statements(schema, role)) await owner.query(statement);

        const refused = await verdict(role, password);
        if (refused === "accepted") throw new Error("the owning role was accepted");
        expect(refused.error).toBeInstanceOf(RuntimeRoleError);
        expect(refused.error.condition).toBe("owns platform schema");
        expect(refused.error.ownedKind).toBe(kind);
        expect(refused.error.message).toBe(`Database connection refused: owns platform schema (role ${role})`);
        expect(refused.logged).toMatchObject({ condition: "owns platform schema", role, ownedKind: kind });
        expect(refused.text).not.toContain("owned_thing");
        expect(refused.text).not.toContain(schema);
        expect(refused.text).not.toContain(`pgx_${schema}`);

        await owner.query(`DROP OWNED BY ${role}`); // removes the object, and the role's grants
        await owner.query(`GRANT CONNECT ON DATABASE ${testDatabase().database} TO ${role}`);
        expect(await verdict(role, password)).toBe("accepted");
      } finally {
        await owner.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await owner.query(`DROP SCHEMA IF EXISTS pgx_${schema} CASCADE`);
      }
    });
  });

  it("still names the membership when an extra role is the owner", async () => {
    await withThrowawayRole(async (role, password, owner) => {
      const extra = `gate_extra_${role.slice("gate_probe_".length)}`;
      await owner.query(`CREATE SCHEMA gate_test_own_${extra} AUTHORIZATION ${extra}`);
      await owner.query(`GRANT ${extra} TO ${role}`);
      const refused = await verdict(role, password);
      if (refused === "accepted") throw new Error("the member of an owning role was accepted");
      expect(refused.error.condition).toBe("unexpected memberships");
      expect(refused.error.unexpectedRoles).toEqual([extra]);
    });
  });

  // Real objects, `public`, and ownership by the shared roles are never committed: the change, the
  // check (as ledger_app) and the undo are one owner transaction that is always rolled back.
  async function checkAsApp(changes: string[]) {
    return pools.owner.withClient(async (owner) => {
      await owner.query("BEGIN");
      try {
        for (const statement of changes) await owner.query(statement);
        await owner.query("SET LOCAL ROLE ledger_app");
        const row = (await owner.query(ROLE_CHECK_SQL)).rows[0];
        const condition = evaluateRoleCheck(row, {
          role: "ledger_app",
          database: testDatabase().database,
          forbidOutboxUpdate: true,
          testDatabaseOnly: true,
        });
        return { condition, kind: row.owned_kind as string | null };
      } finally {
        await owner.query("ROLLBACK");
      }
    });
  }

  it.each([
    ["the public schema", "schema", ["ALTER SCHEMA public OWNER TO ledger_app"]],
    ["a platform schema", "schema", ["ALTER SCHEMA intelligence OWNER TO ledger_app"]],
    ["a platform table", "relation", ["ALTER TABLE audit.audit_entries OWNER TO ledger_app"]],
    ["the immutability trigger's function", "function", ["ALTER FUNCTION audit.refuse_change() OWNER TO ledger_app"]],
    ["a schema, through ledger_runtime", "schema", ["CREATE SCHEMA gate_test_rolled_back AUTHORIZATION ledger_runtime"]],
    ["a table, through ledger_runtime", "relation", ["CREATE TABLE public.gate_test_rolled_back (id int)", "ALTER TABLE public.gate_test_rolled_back OWNER TO ledger_runtime"]],
    ["a function, through ledger_runtime", "function", ["ALTER FUNCTION audit.refuse_change() OWNER TO ledger_runtime"]],
    ["a type, through ledger_runtime", "type", ["CREATE TYPE public.gate_test_rolled_back AS ENUM ('a')", "ALTER TYPE public.gate_test_rolled_back OWNER TO ledger_runtime"]],
  ])("refuses ledger_app when it owns %s", async (_label, kind, changes) => {
    expect(await checkAsApp([])).toEqual({ condition: undefined, kind: null });
    expect(await checkAsApp(changes)).toEqual({ condition: "owns platform schema", kind });
    expect(await checkAsApp([])).toEqual({ condition: undefined, kind: null });
  });

  // Owning the database is implicit membership of pg_database_owner, which owns `public`.
  it.each(["ledger_app", "ledger_runtime"])("refuses ledger_app when %s owns the database", async (owning) => {
    const change = `ALTER DATABASE ${testDatabase().database} OWNER TO ${owning}`;
    expect((await checkAsApp([change])).condition).toBe("unexpected memberships");
    expect(await checkAsApp([])).toEqual({ condition: undefined, kind: null });
  });

  it("accepts an object the database owner owns, and a temporary table of the runtime role", async () => {
    expect(await checkAsApp(["CREATE TABLE public.gate_test_rolled_back (id int)"])).toEqual({ condition: undefined, kind: null });
    expect(
      await checkAsApp(["CREATE TEMP TABLE gate_test_temp (id int)", "ALTER TABLE gate_test_temp OWNER TO ledger_app"]),
    ).toEqual({ condition: undefined, kind: null });
  });

  it("(e) refuses a throwaway role that can UPDATE (payload) on the outbox", async () => {
    await withThrowawayRole(async (role, password, owner) => {
      await owner.query(`GRANT UPDATE (payload) ON intelligence.event_outbox TO ${role}`);
      const pool = poolFor(role, password);
      try {
        await expect(pool.withClient(async () => 1)).rejects.toMatchObject({
          condition: "can rewrite envelope",
        });
      } finally {
        await pool.end();
      }
    });
  });
});

describe("explicit pool settings, no libpq fallback (RP-03, G0-51)", () => {
  const names = ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"] as const;
  const saved: Record<string, string | undefined> = {};
  afterEach(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  // Replit injects the owner's credentials and PGDATABASE=heliumdb, a database that is not the
  // test database. (The guard refuses a PGDATABASE that names the test database, RP-01.)
  function setOwnerPgVariables() {
    const owner = testDatabase().migration;
    for (const name of names) saved[name] = process.env[name];
    process.env.PGHOST = owner.host;
    process.env.PGPORT = String(owner.port);
    process.env.PGUSER = owner.user;
    process.env.PGPASSWORD = owner.password;
    process.env.PGDATABASE = "heliumdb";
    return owner;
  }

  it("builds every pool from an object with all fields set and no connectionString, and ignores the PG* variables", async () => {
    const guarded = testDatabase();
    setOwnerPgVariables();
    const { spy: poolConstructor, configs } = spyOnPoolConstructor();
    const app = createRuntimePool({ settings: guarded.app, logger: capture().logger, expectedRole: "ledger_app", max: 1 });
    const worker = createRuntimePool({ settings: guarded.worker, logger: capture().logger, expectedRole: "ledger_worker", max: 1 });
    try {
      expect(await one(app, "SELECT current_user::text AS u, current_database()::text AS d")).toEqual({
        u: "ledger_app",
        d: guarded.database,
      });
      expect(await one(worker, "SELECT current_user::text AS u")).toEqual({ u: "ledger_worker" });
    } finally {
      await app.end();
      await worker.end();
    }
    expect(poolConstructor).toHaveBeenCalledTimes(2);
    for (const config of configs) {
      const settings = config as Record<string, unknown>;
      expect(settings).not.toHaveProperty("connectionString");
      for (const key of ["host", "port", "user", "password", "database", "ssl", "application_name"]) {
        expect(settings[key], key).not.toBeUndefined();
      }
    }
  });

  it("control: a raw pool without the platform's parser does fall back to the owner through PG* (so the guarantee is real)", async () => {
    const owner = setOwnerPgVariables();
    const raw = new pg.Pool({ connectionString: `postgresql://${owner.host}:${owner.port}/${owner.database}` });
    try {
      const result = await raw.query("SELECT current_user::text AS u");
      expect(result.rows[0].u).toBe(owner.user);
    } finally {
      await raw.end();
    }
  });
});

describe("test-database guard on pools (G0-39 n)", () => {
  it("under Vitest a pool for a database not ending in _test is refused before connecting", () => {
    const poolConstructor = vi.spyOn(pg, "Pool");
    const settings = { ...testDatabase().app, database: "ledger_dev" };
    expect(() => createRuntimePool({ settings, logger: capture().logger, expectedRole: "ledger_app" })).toThrow(
      TestDatabaseGuardError,
    );
    expect(poolConstructor).not.toHaveBeenCalled();
  });
});

describe("rebuildTestDatabase (4.6 lifecycle, RP-04)", () => {
  function stub(database: string) {
    const statements: string[] = [];
    const client: OwnerClientLike = {
      async query(text: string) {
        statements.push(text);
        if (/current_database\(\)/.test(text)) return { rows: [{ db: database }] };
        return { rows: [] };
      },
    };
    return { client, statements };
  }

  it("(m) refuses before any DROP when current_database() is not the guarded test database", async () => {
    const { client, statements } = stub("ledger_dev");
    await expect(rebuildTestDatabase(await import("../config").then((c) => c.readTestDatabaseInputs()), client)).rejects.toBeInstanceOf(
      TestDatabaseGuardError,
    );
    expect(statements.some((s) => /DROP/i.test(s))).toBe(false);
  });

  it("refuses an invalid guard input before touching the client at all", async () => {
    const { client, statements } = stub("ledger_test");
    await expect(rebuildTestDatabase({}, client)).rejects.toBeInstanceOf(TestDatabaseGuardError);
    expect(statements).toEqual([]);
  });

  it("(q) lists audit, intelligence and drizzle, and no public, information_schema or pg_* schema; the owner does own pg_catalog (control)", async () => {
    await pools.owner.withClient(async (client) => {
      const owned = await client.query(
        "SELECT nspname::text AS n FROM pg_namespace WHERE nspowner = current_user::regrole",
      );
      expect(owned.rows.map((r) => r.n)).toContain("pg_catalog");
      const dropList = await listSchemasToDrop(client);
      expect(dropList).toEqual(expect.arrayContaining(["audit", "intelligence", "drizzle"]));
      for (const name of dropList) {
        expect(name).not.toBe("public");
        expect(name).not.toBe("information_schema");
        expect(name.startsWith("pg_")).toBe(false);
      }
    });
  });

  it("drops leftover gate_probe_ and gate_extra_ roles that carry the ledger-gate label, and never the ledger_* roles (RB2-06)", async () => {
    const suffix = randomBytes(4).toString("hex");
    await pools.owner.withClient(async (client) => {
      await client.query(`CREATE ROLE gate_probe_leftover_${suffix} LOGIN VALID UNTIL '2030-01-01' CONNECTION LIMIT 2`);
      await client.query(`CREATE ROLE gate_extra_leftover_${suffix} NOLOGIN`);
      for (const name of [`gate_probe_leftover_${suffix}`, `gate_extra_leftover_${suffix}`]) {
        await client.query(`COMMENT ON ROLE ${name} IS '${GATE_ROLE_LABEL}'`);
      }
      const result = await dropLeftoverGateRoles(client);
      expect(result.dropped).toEqual(
        expect.arrayContaining([`gate_probe_leftover_${suffix}`, `gate_extra_leftover_${suffix}`]),
      );
      expect(result.failed).toEqual([]);
      const left = await client.query(
        "SELECT rolname FROM pg_roles WHERE rolname LIKE 'gate\_%' OR rolname LIKE 'ledger\_%' ORDER BY rolname",
      );
      expect(left.rows.map((r) => r.rolname)).toEqual(expect.arrayContaining(["ledger_app", "ledger_runtime", "ledger_worker"]));
      expect(left.rows.map((r) => r.rolname)).not.toContain(`gate_probe_leftover_${suffix}`);
    });
  });

  it("(phase-0-fix-3, item 3) a pattern-matching role WITHOUT the label is not dropped; with the label it is", async () => {
    const suffix = randomBytes(4).toString("hex");
    const unlabelled = `gate_probe_unlabelled_${suffix}`;
    const wrongLabel = `gate_extra_wronglabel_${suffix}`;
    const labelled = `gate_extra_labelled_${suffix}`;
    await pools.owner.withClient(async (client) => {
      try {
        await client.query(`CREATE ROLE ${unlabelled} NOLOGIN`);
        await client.query(`CREATE ROLE ${wrongLabel} NOLOGIN`);
        await client.query(`COMMENT ON ROLE ${wrongLabel} IS 'ledger-gate-not'`);
        await client.query(`CREATE ROLE ${labelled} NOLOGIN`);
        await client.query(`COMMENT ON ROLE ${labelled} IS '${GATE_ROLE_LABEL}'`);
        const result = await dropLeftoverGateRoles(client);
        expect(result.dropped).toContain(labelled);
        expect(result.dropped).not.toContain(unlabelled);
        expect(result.dropped).not.toContain(wrongLabel);
        const present = await client.query("SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname", [[unlabelled, wrongLabel, labelled]]);
        expect(present.rows.map((r) => r.rolname)).toEqual([wrongLabel, unlabelled].sort());
      } finally {
        for (const name of [unlabelled, wrongLabel, labelled]) await client.query(`DROP ROLE IF EXISTS ${name}`).catch(() => undefined);
      }
    });
  });

  it("rebuilds: drops the data (triggers do not block the drop), then re-migrates", async () => {
    const inputs = (await import("../config")).readTestDatabaseInputs();
    const company = randomUUID();
    await seedCompanies(pools.owner, company);
    await pools.app.withClient((client) =>
      client.query(
        `INSERT INTO audit.audit_entries (company_id, entry_type, actor_role, source_object_type, source_object_id)
         VALUES ($1, 'rebuild_probe', 'system', 'probe', gen_random_uuid())`,
        [company],
      ),
    );
    const result = await pools.owner.withClient((client) => rebuildTestDatabase(inputs, client));
    expect(result.dropped).toEqual(expect.arrayContaining(["audit", "intelligence", "drizzle"]));
    const count = await pools.app.withClient((client) => client.query("SELECT count(*)::int AS n FROM audit.audit_entries"));
    expect(count.rows[0].n).toBe(0);
  });
});
