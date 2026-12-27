import { randomBytes, randomUUID } from "node:crypto";
import { getTableName, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  tenantWhere,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../../../platform/testing/index";
import { InvalidValueError } from "../domain/errors";
import { Address, CompanyName, ContactEmail, CurrencyCode, LegalName, PlanCode } from "../domain/values";
import { companies, configurations, subscriptions } from "./schema";
import { storedStatus, tenantRepository as repository } from "./tenant-repository";
import { statementsDuring } from "../../../scripts/tenant-statement-spy";

// The tenant repository (Phase 1 spec §3.5, §4.2, §5), inside real units of work as ledger_app.

let pools: TestPools;
let runner: UnitOfWorkRunner;
let workerRunner: UnitOfWorkRunner;
let planId: string;
let planCode: string;
let otherPlanId: string;

beforeAll(async () => {
  pools = createTestPools();
  runner = createUnitOfWorkRunner({ pool: pools.app });
  workerRunner = createUnitOfWorkRunner({ pool: pools.worker });
  ({ planId, code: planCode } = await newPlan());
  ({ planId: otherPlanId } = await newPlan());
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

/** A user of each company made here, so that `updated_by` may name them (Phase 2 spec §3.10). */
const users = new Map<string, string>();

async function seedUser(companyId: string): Promise<void> {
  const [row] = await owner<{ user_id: string }>(
    "INSERT INTO identity.users (company_id, display_name) VALUES ($1, 'Test user') RETURNING user_id",
    [companyId],
  );
  users.set(companyId, row!.user_id);
}

/** The company's seeded user; an unknown one for a company that has none, which can write nothing. */
const userOf = (companyId: string): string => users.get(companyId) ?? randomUUID();

async function newPlan(): Promise<{ planId: string; code: string }> {
  const code = `p_${randomBytes(8).toString("hex")}`;
  const [row] = await owner<{ plan_id: string }>(
    `INSERT INTO tenant.plans (code, name, feature_flags, limits)
     VALUES ($1, 'Probe', '{"exports": true}', '{"max_users": 3}') RETURNING plan_id`,
    [code],
  );
  return { planId: row.plan_id, code };
}

function inUnit<T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>, using = runner): Promise<T> {
  return using.run("tenant", createSystemContext(companyId, "tenant-cli"), work);
}

async function newCompany(name = "Acme"): Promise<string> {
  const id = randomUUID();
  await inUnit(id, async (uow) => {
    await repository.insertCompany(uow, { name: new CompanyName(name), isDemo: false });
    await repository.insertConfiguration(uow, {
      legalName: new LegalName(name),
      defaultCurrency: new CurrencyCode("GBP"),
    });
    await repository.insertSubscription(uow, { planId });
  });
  await seedUser(id);
  return id;
}

/** Every column of a company's three rows. */
const rowsOf = (id: string) =>
  owner(
    `SELECT to_jsonb(c) AS company, to_jsonb(f) AS configuration, to_jsonb(s) AS subscription
       FROM tenant.companies c
       JOIN tenant.configurations f USING (company_id)
       JOIN tenant.subscriptions s USING (company_id)
      WHERE c.company_id = $1`,
    [id],
  );

/** A promise the test resolves itself. */
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Resolves once some backend of the test database is waiting for a lock. */
async function lockWaiter(): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const waiting = await owner(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (waiting.length > 0) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error("nothing is waiting for a lock");
}

describe("inserts, as ledger_app", () => {
  it("creates the three rows with the database defaults", async () => {
    const id = await newCompany("Acme Ltd");
    const [{ company, configuration, subscription }] = (await rowsOf(id)) as Record<string, Record<string, unknown>>[];
    expect(company).toMatchObject({ company_id: id, name: "Acme Ltd", status: "active", is_demo: false, lifecycle_version: 1 });
    expect(configuration).toMatchObject({ company_id: id, legal_name: "Acme Ltd", default_currency: "GBP", address: null, updated_by: null });
    expect(subscription).toMatchObject({ company_id: id, plan_id: planId });
  });

  it("stores the demo flag", async () => {
    const id = randomUUID();
    await inUnit(id, (uow) => repository.insertCompany(uow, { name: new CompanyName("Demo"), isDemo: true }));
    expect(await owner("SELECT is_demo FROM tenant.companies WHERE company_id = $1", [id])).toEqual([{ is_demo: true }]);
  });
});

describe("one company never reaches another", () => {
  let a: string;
  let b: string;

  // B is created first, so that a query with no company condition would meet B's row first.
  beforeAll(async () => {
    b = await newCompany("Bravo");
    a = await newCompany("Alpha");
  });

  it("reads only the unit's own company", async () => {
    await inUnit(a, async (uow) => {
      expect((await repository.readConfiguration(uow))?.configuration).toMatchObject({ companyId: a, legalName: "Alpha" });
      expect((await repository.readConfiguration(uow))?.company.companyId).toBe(a);
      expect((await repository.readTenantInfo(uow))?.configuration.legalName).toBe("Alpha");
      expect((await repository.readSummary(uow))?.company.companyId).toBe(a);
      expect((await repository.lockCompanyForLifecycle(uow))?.companyId).toBe(a);
      expect((await repository.lockForPlanChange(uow))?.company.companyId).toBe(a);
      expect((await repository.lockForConfigurationUpdate(uow))?.configuration.companyId).toBe(a);
    });
  });

  it("changes only the unit's own rows, even when another company's id is passed", async () => {
    const before = await rowsOf(b);
    await inUnit(a, async (uow) => {
      const intruding = { companyId: b };
      await repository.lockForConfigurationUpdate(uow);
      await repository.saveConfiguration(uow, { ...intruding, legalName: new LegalName("Alpha 2") }, userOf(a));
      await repository.lockForPlanChange(uow);
      await repository.saveSubscriptionPlan(uow, otherPlanId);
      await repository.lockCompanyForLifecycle(uow);
      await repository.saveTransition(uow, "suspended");
    });
    expect(await rowsOf(b)).toEqual(before);
    const [after] = (await rowsOf(a)) as Record<string, Record<string, unknown>>[];
    expect(after.configuration.legal_name).toBe("Alpha 2");
    expect(after.subscription.plan_id).toBe(otherPlanId);
    expect(after.company.status).toBe("suspended");
  });

  it("refuses to insert for another company, whatever is passed", async () => {
    const fresh = randomUUID();
    await inUnit(fresh, (uow) =>
      repository.insertCompany(uow, { name: new CompanyName("Fresh"), isDemo: false, ...{ companyId: b } }),
    );
    expect(await owner("SELECT name FROM tenant.companies WHERE company_id = $1", [fresh])).toEqual([{ name: "Fresh" }]);
    expect(await owner("SELECT name FROM tenant.companies WHERE company_id = $1", [b])).toEqual([{ name: "Bravo" }]);
  });

  it("finds nothing, and updates nothing, for a company that does not exist", async () => {
    const nobody = randomUUID();
    await inUnit(nobody, async (uow) => {
      expect(await repository.readStatus(uow)).toBeNull();
      expect(await repository.readConfiguration(uow)).toBeNull();
      expect(await repository.readTenantInfo(uow)).toBeNull();
      expect(await repository.readSummary(uow)).toBeNull();
      expect(await repository.lockCompanyForLifecycle(uow)).toBeNull();
      expect(await repository.lockForPlanChange(uow)).toBeNull();
      expect(await repository.lockForConfigurationUpdate(uow)).toBeNull();
    });
    const saves: ((uow: UnitOfWork) => Promise<unknown>)[] = [
      (uow) => repository.saveTransition(uow, "suspended"),
      (uow) => repository.saveSubscriptionPlan(uow, planId),
      (uow) => repository.saveConfiguration(uow, { address: null }, randomUUID()),
    ];
    for (const save of saves) {
      await expect(inUnit(nobody, save)).rejects.toThrow("Expected to update one tenant row, updated 0");
    }
  });

  // Behaviour cannot show a missing condition on a joined table, so the SQL itself is checked:
  // every statement names the unit's company for every tenant table it touches.
  it("puts the company condition in every statement, for every table it touches", async () => {
    const id = randomUUID();
    // About the instance and not one company: the test below.
    type InstanceWide = "lockInstanceProvisioning" | "countCompanies" | "currentDatabaseName";
    const instanceWide: InstanceWide[] = ["lockInstanceProvisioning", "countCompanies", "currentDatabaseName"];
    const calls: Record<Exclude<keyof typeof repository, InstanceWide>, (uow: UnitOfWork) => Promise<unknown>> = {
      insertCompany: (uow) => repository.insertCompany(uow, { name: new CompanyName("Spy"), isDemo: false }),
      insertConfiguration: (uow) =>
        repository.insertConfiguration(uow, { legalName: new LegalName("Spy"), defaultCurrency: new CurrencyCode("GBP") }),
      insertSubscription: (uow) => repository.insertSubscription(uow, { planId }),
      findPlanByCode: (uow) => repository.findPlanByCode(uow, new PlanCode(planCode)),
      findPlanById: (uow) => repository.findPlanById(uow, planId),
      readConfiguration: (uow) => repository.readConfiguration(uow),
      readStatus: (uow) => repository.readStatus(uow),
      readStatusAndVersion: (uow) => repository.readStatusAndVersion(uow),
      readTenantInfo: (uow) => repository.readTenantInfo(uow),
      readSummary: (uow) => repository.readSummary(uow),
      lockForConfigurationUpdate: (uow) => repository.lockForConfigurationUpdate(uow),
      saveConfiguration: async (uow) => {
        // The company exists by now: an earlier call of this list inserted it.
        await seedUser(id);
        return repository.saveConfiguration(uow, { address: new Address("1 High St") }, userOf(id));
      },
      lockForPlanChange: (uow) => repository.lockForPlanChange(uow),
      saveSubscriptionPlan: (uow) => repository.saveSubscriptionPlan(uow, otherPlanId),
      lockCompanyForLifecycle: (uow) => repository.lockCompanyForLifecycle(uow),
      saveTransition: (uow) => repository.saveTransition(uow, "suspended"),
    };
    expect([...Object.keys(calls), ...instanceWide].sort()).toEqual(Object.keys(repository).sort());

    for (const [method, call] of Object.entries(calls)) {
      const statements = (await statementsDuring(pools.owner, () => inUnit(id, call))).filter(({ text }) => text.includes('"tenant".'));
      expect(statements.length, method).toBeGreaterThan(0);
      for (const { text, values } of statements) {
        const tables = [...new Set([...text.matchAll(/"tenant"\."(companies|subscriptions|configurations)"(?!\.)/g)].map((m) => m[1]))];
        if (text.startsWith("INSERT")) {
          expect(values[0], `${method}: ${text}`).toBe(id);
          continue;
        }
        for (const table of tables) {
          const condition = new RegExp(`"tenant"\\."${table}"\\."company_id" = \\$(\\d+)`).exec(text);
          expect(condition, `${method} has no company condition on ${table}: ${text}`).not.toBeNull();
          expect(values[Number(condition![1]) - 1], method).toBe(id);
        }
      }
    }
  });
});

describe("what is about the instance, not a company", () => {
  it("counts every company, of any status, and names the database", async () => {
    await newCompany();
    const [{ total }] = await owner<{ total: number }>("SELECT count(*)::int AS total FROM tenant.companies");
    await inUnit(randomUUID(), async (uow) => {
      await repository.lockInstanceProvisioning(uow);
      expect(await repository.countCompanies(uow)).toBe(total);
      expect(await repository.currentDatabaseName(uow)).toMatch(/_test$/);
    });
  });
});

describe("plans and reads", () => {
  it("finds a plan by code or id, and nothing for an unknown one", async () => {
    await inUnit(randomUUID(), async (uow) => {
      const found = await repository.findPlanByCode(uow, new PlanCode(planCode));
      expect(found).toEqual({ planId, code: planCode, isActive: true });
      expect(await repository.findPlanById(uow, planId)).toEqual(found);
      expect(await repository.findPlanByCode(uow, new PlanCode("no_such_plan"))).toBeNull();
    });
  });

  it("returns statuses, versions and Dates, not driver strings", async () => {
    const id = await newCompany();
    await inUnit(id, async (uow) => {
      const summary = await repository.readSummary(uow);
      expect(summary).toMatchObject({ planCode, company: { status: "active", lifecycleVersion: 1, terminatedAt: null } });
      expect(summary?.company.statusChangedAt).toBeInstanceOf(Date);
      expect((await repository.readConfiguration(uow))?.configuration.updatedAt).toBeInstanceOf(Date);
      expect(await repository.readStatus(uow)).toBe("active");
      expect(await repository.readStatusAndVersion(uow)).toStrictEqual({ status: "active", lifecycleVersion: 1 });
    });
  });

  it("reads the tenant context in one statement, as ledger_worker", async () => {
    const id = await newCompany("Worker Co");
    let info: unknown;
    const statements = await statementsDuring(pools.owner, () =>
      inUnit(id, async (uow) => (info = await repository.readTenantInfo(uow)), workerRunner),
    );
    expect(statements.filter(({ text }) => text.includes('"tenant".'))).toHaveLength(1);
    expect(info).toEqual({
      companyId: id,
      status: "active",
      lifecycleVersion: 1,
      isDemo: false,
      plan: { code: planCode, name: "Probe", featureFlags: { exports: true }, limits: { max_users: 3 } },
      configuration: { legalName: "Worker Co", defaultCurrency: "GBP" },
    });
  });
});

// The CHECKs allow any JSON object as flags or limits, so such a row can exist.
describe("a stored value the domain refuses", () => {
  it.each([
    ["a flag name", '{"BadName": true}', "{}"],
    ["a flag value", '{"exports": "yes"}', "{}"],
    ["a limit", "{}", '{"max_users": -1}'],
  ])("is an ordinary Error naming no value: %s", async (_case, flags, limits) => {
    const [bad] = await owner<{ plan_id: string }>(
      "INSERT INTO tenant.plans (code, name, feature_flags, limits) VALUES ($1, 'Bad', $2, $3) RETURNING plan_id",
      [`p_${randomBytes(8).toString("hex")}`, flags, limits],
    );
    const id = await newCompany();
    await inUnit(id, async (uow) => {
      await repository.lockForPlanChange(uow);
      await repository.saveSubscriptionPlan(uow, bad.plan_id);
    });
    const error = await inUnit(id, (uow) => repository.readTenantInfo(uow)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(InvalidValueError);
    expect((error as Error).message).toBe("A stored plan setting is not valid");
    expect((error as Error).cause).toBeUndefined();
  });

  // companies_status_check refuses every other status, so the mapping is tested directly.
  it("includes a status", () => {
    expect(() => storedStatus("deleted")).toThrow(new Error("A stored company status is not valid"));
    expect(() => storedStatus("deleted")).not.toThrow(InvalidValueError);
    expect(storedStatus("suspended")).toBe("suspended");
  });
});

// A company keeps a code that has since left the list: reading must not judge it again.
describe("a stored currency no longer on the list", () => {
  it("is returned as stored", async () => {
    const id = randomUUID();
    await owner("INSERT INTO tenant.companies (company_id, name) VALUES ($1, 'Old money')", [id]);
    await owner(
      "INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Old money', 'USN')",
      [id],
    );
    await owner("INSERT INTO tenant.subscriptions (company_id, plan_id) VALUES ($1, $2)", [id, planId]);
    await inUnit(id, async (uow) => {
      expect((await repository.readConfiguration(uow))?.configuration.defaultCurrency).toBe("USN");
      expect((await repository.readTenantInfo(uow))?.configuration.defaultCurrency).toBe("USN");
    });
  });
});

describe("saves", () => {
  it("advances the version and sets the termination time only on termination", async () => {
    const id = await newCompany();
    const save = (status: "active" | "suspended" | "terminated") =>
      inUnit(id, async (uow) => {
        await repository.lockCompanyForLifecycle(uow);
        return repository.saveTransition(uow, status);
      });
    expect(await save("suspended")).toMatchObject({ status: "suspended", lifecycleVersion: 2, terminatedAt: null });
    expect(await save("active")).toMatchObject({ status: "active", lifecycleVersion: 3, terminatedAt: null });
    const ended = await save("terminated");
    expect(ended).toMatchObject({ status: "terminated", lifecycleVersion: 4 });
    expect(ended.terminatedAt).toBeInstanceOf(Date);
  });

  it("changes the named configuration fields, clears on null and leaves the rest", async () => {
    const id = await newCompany();
    const user = userOf(id);
    const save = (changes: Parameters<typeof repository.saveConfiguration>[1]) =>
      inUnit(id, async (uow) => {
        await repository.lockForConfigurationUpdate(uow);
        return repository.saveConfiguration(uow, changes, user);
      });
    await save({ address: new Address("1 High St"), contactEmail: new ContactEmail("a@b.co") });
    const saved = await save({ address: null });
    expect(saved).toMatchObject({ legalName: "Acme", address: null, contactEmail: "a@b.co", website: null });
    expect(await owner("SELECT updated_by FROM tenant.configurations WHERE company_id = $1", [id])).toEqual([
      { updated_by: user },
    ]);
  });
});

/** Which row locks another transaction could take now: each is tried without waiting, then dropped. */
async function grantable(table: string, id: string): Promise<string[]> {
  const granted: string[] = [];
  for (const mode of ["KEY SHARE", "SHARE", "NO KEY UPDATE", "UPDATE"]) {
    try {
      await owner(`SELECT 1 FROM tenant.${table} WHERE company_id = $1 FOR ${mode} NOWAIT`, [id]);
      granted.push(mode);
    } catch (error) {
      if ((error as { code?: string }).code !== "55P03") throw error;
    }
  }
  return granted;
}

// What is left open under each row lock. A child insert's foreign-key check takes KEY SHARE.
const UNDER_NO_KEY_UPDATE = ["KEY SHARE"];
const UNDER_SHARE = ["KEY SHARE", "SHARE"];
const ALL = ["KEY SHARE", "SHARE", "NO KEY UPDATE", "UPDATE"];

describe("row locks (§4.2)", () => {
  async function locksHeldBy(method: (uow: UnitOfWork) => Promise<unknown>) {
    const id = await newCompany();
    const other = await newCompany();
    return inUnit(id, async (uow) => {
      await method(uow);
      return {
        company: await grantable("companies", id),
        subscription: await grantable("subscriptions", id),
        configuration: await grantable("configurations", id),
        anotherCompany: await grantable("companies", other),
      };
    });
  }

  it.each([
    ["lockCompanyForLifecycle", UNDER_NO_KEY_UPDATE, ALL, ALL],
    ["lockForPlanChange", UNDER_SHARE, UNDER_NO_KEY_UPDATE, ALL],
    ["lockForConfigurationUpdate", UNDER_SHARE, ALL, UNDER_NO_KEY_UPDATE],
  ] as const)("%s takes exactly its locks", async (method, company, subscription, configuration) => {
    expect(await locksHeldBy((uow) => repository[method](uow))).toEqual({
      company,
      subscription,
      configuration,
      anotherCompany: ALL,
    });
  });

  it.each(["readStatus", "readStatusAndVersion", "readConfiguration", "readTenantInfo", "readSummary"] as const)("%s takes none", async (method) => {
    expect(await locksHeldBy((uow) => repository[method](uow))).toEqual({
      company: ALL,
      subscription: ALL,
      configuration: ALL,
      anotherCompany: ALL,
    });
  });

  /** Runs `method` while another unit holds what it locks second, and reports what it holds then. */
  async function heldWhileWaiting(
    id: string,
    table: "companies" | "configurations",
    holdSecond: (uow: UnitOfWork) => Promise<unknown>,
    method: (uow: UnitOfWork) => Promise<unknown>,
  ) {
    const held = signal();
    const release = signal();
    const blocker = inUnit(id, async (uow) => {
      await holdSecond(uow);
      held.resolve();
      await release.promise;
    });
    await held.promise;
    const waiting = inUnit(id, method);
    try {
      await lockWaiter();
      return await grantable(table, id);
    } finally {
      release.resolve();
      await Promise.all([blocker, waiting]);
    }
  }

  it("lockForPlanChange locks the company before the subscription", async () => {
    const id = await newCompany();
    const holdSubscription = (uow: UnitOfWork) =>
      uow.tx
        .select({ companyId: subscriptions.companyId })
        .from(subscriptions)
        .where(tenantWhere(subscriptions, uow.context))
        .for("update");
    expect(await heldWhileWaiting(id, "companies", holdSubscription, (uow) => repository.lockForPlanChange(uow))).toEqual(
      UNDER_SHARE,
    );
  });

  it("lockForConfigurationUpdate locks the configuration before the company", async () => {
    const id = await newCompany();
    const holding = await heldWhileWaiting(
      id,
      "configurations",
      (uow) => repository.lockCompanyForLifecycle(uow),
      (uow) => repository.lockForConfigurationUpdate(uow),
    );
    expect(holding).toEqual(UNDER_NO_KEY_UPDATE);
  });

  it("makes a second lifecycle command wait, then see what the first did", async () => {
    const id = await newCompany();
    const held = signal();
    const release = signal();
    const first = inUnit(id, async (uow) => {
      await repository.lockCompanyForLifecycle(uow);
      held.resolve();
      await release.promise;
      await repository.saveTransition(uow, "suspended");
    });
    await held.promise;
    const second = inUnit(id, (uow) => repository.lockCompanyForLifecycle(uow));
    try {
      await lockWaiter();
    } finally {
      release.resolve();
    }
    await first;
    expect((await second)?.status).toBe("suspended");
  });
});

// G1-27 at repository level: a unit that began first, then had to wait for the row lock,
// records a time later than a moment at which the other unit still held that lock. Fails for
// now() and for a clock read before the lock.
describe("times are taken after the lock", () => {
  const CASES = [
    {
      save: "saveTransition",
      table: companies,
      column: companies.statusChangedAt,
      lock: (uow: UnitOfWork) => repository.lockCompanyForLifecycle(uow),
      first: (uow: UnitOfWork) => repository.saveTransition(uow, "suspended"),
      second: (uow: UnitOfWork) => repository.saveTransition(uow, "active"),
    },
    {
      save: "saveSubscriptionPlan",
      table: subscriptions,
      column: subscriptions.updatedAt,
      lock: (uow: UnitOfWork) => repository.lockForPlanChange(uow),
      first: (uow: UnitOfWork) => repository.saveSubscriptionPlan(uow, otherPlanId),
      second: (uow: UnitOfWork) => repository.saveSubscriptionPlan(uow, planId),
    },
    {
      save: "saveConfiguration",
      table: configurations,
      column: configurations.updatedAt,
      lock: (uow: UnitOfWork) => repository.lockForConfigurationUpdate(uow),
      first: (uow: UnitOfWork) => repository.saveConfiguration(uow, { address: new Address("1") }, userOf(uow.context.companyId)),
      second: (uow: UnitOfWork) => repository.saveConfiguration(uow, { address: new Address("2") }, userOf(uow.context.companyId)),
    },
  ];

  it.each(CASES)("$save", async ({ table, column, lock, first, second }) => {
    const id = await newCompany();
    const lateBegun = signal();
    const lockHeld = signal();
    // Begins its transaction before the other unit, and asks for the lock while that one holds it.
    const late = inUnit(id, async (uow) => {
      lateBegun.resolve();
      await lockHeld.promise;
      await lock(uow);
      await second(uow);
    });
    await lateBegun.promise;
    let whileHeld = "";
    const early = inUnit(id, async (uow) => {
      await lock(uow);
      lockHeld.resolve();
      await lockWaiter();
      await first(uow);
      // As text, to keep the microseconds.
      const { rows } = await uow.tx.execute(sql`SELECT clock_timestamp()::text AS time`);
      whileHeld = (rows[0] as { time: string }).time;
    });
    await Promise.all([early, late]);
    const [{ later }] = await owner<{ later: boolean }>(
      `SELECT ${column.name} > $2::timestamptz AS later FROM tenant.${getTableName(table)} WHERE company_id = $1`,
      [id, whileHeld],
    );
    expect(later).toBe(true);
  });
});
