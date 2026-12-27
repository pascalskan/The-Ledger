import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  bind,
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  importAuthKeys,
  loadApiConfig,
  readTestDatabaseInputs,
  signPlatformToken,
  toCompanyId,
  userAuthorityPort,
  type Actor,
  type AuthKeys,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
  type UserAuthorityPort,
} from "../../platform/testing/index";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createTenantAdmin } from "./admin";
import { updateTenantConfiguration, type UpdateConfigurationInput } from "./application/configuration-service";
import { InvalidValueError, NotAuthorisedError, TenantNotActiveError } from "./domain/errors";
import { getTenantConfiguration, tenantModule } from "./index";
import { tenantRepository } from "./infrastructure/tenant-repository";

// UC-06 and UC-07 called directly (Phase 1 spec §9.7 to §9.9: G1-20, G1-33, G1-41, G1-46 to
// G1-51) as ledger_app. UC-06 is not on the module's public surface, so these cases live here.

// A module test cannot open a script runtime, so the administrator's contexts pass the script check
// by this stand-in; the check itself is tested with the administrator's use cases.
vi.mock("../../platform", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isScriptRuntimeContext: () => true,
}));

let pools: TestPools;
let runner: UnitOfWorkRunner;
let keys: AuthKeys;
let app: ReturnType<typeof createApiApp>;
const admin = createTenantAdmin({
  logger: createLogger({ service: "script", level: "fatal" }),
  allowSecondCompany: true,
});

// The API's check of the signed-in user, and the confirmation inside a unit: both say yes.
const SESSION_ID = randomUUID();
const authority: UserAuthorityPort = {
  check: async () => ({
    status: "active",
    role: "ceo",
    session: { live: true, tenantLifecycleVersion: Number.MAX_SAFE_INTEGER },
  }),
  lockAndConfirm: async () => {},
};

beforeAll(async () => {
  pools = createTestPools();
  const logger = createLogger({ service: "api", level: "fatal" });
  runner = buildRegistries({ modules: [tenantModule], process: "script", pool: pools.app, logger, nodeEnv: "test" }).runner;

  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `test:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API case needs full mode");
  keys = await importAuthKeys(config);
  const identity = { name: "probe", providesPorts: [bind(userAuthorityPort, () => authority)] };
  app = createApiApp({ config, logger, db: pools.app, auth: keys, modules: [tenantModule, identity] });
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

const scriptRunId = randomUUID();
const operator = <C extends "provision" | "suspend" | "terminate">(command: C) => ({
  name: "Sam",
  hostAccount: "runner",
  scriptRunId,
  command,
});

const adminUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>) =>
  runner.run("tenant", createSystemContext(id, "tenant-cli"), work);
const contextOf = (id: string, actor: Actor) => createExecutionContext({ companyId: toCompanyId(id), actor });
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

const ceoOf = (id: string): Actor => ({ kind: "user", role: "ceo", userId: userOf(id) });
const ceoUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>) =>
  runner.run("tenant", contextOf(id, ceoOf(id)), work);

/** UC-06 as the router's factory builds it, with a port that confirms. */
const change = (uow: UnitOfWork, input: UpdateConfigurationInput) =>
  updateTenantConfiguration({ repository: tenantRepository, userAuthority: authority }, recording(uow), input);
const patch = (id: string, input: UpdateConfigurationInput) => ceoUnit(id, (uow) => change(uow, input));
const getConfiguration = (uow: UnitOfWork) => getTenantConfiguration(uow);
const read = (id: string) => ceoUnit(id, getConfiguration);
const suspend = (id: string) =>
  adminUnit(id, (uow) => admin.suspendTenant(uow, { reason: "late", operator: operator("suspend") }));
const terminate = (id: string) =>
  adminUnit(id, (uow) =>
    admin.terminateTenant(uow, { reason: "gone", operator: operator("terminate"), confirmCompanyId: id }),
  );

async function company(changes: { name?: string; defaultCurrency?: string; isDemo?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await adminUnit(id, (uow) =>
    admin.provisionTenant(uow, {
      name: "Acme",
      planCode: "standard",
      defaultCurrency: "GBP",
      operator: operator("provision"),
      ...changes,
    }),
  );
  await seedUser(id);
  return id;
}

const row = async (table: "configurations" | "subscriptions", id: string) =>
  // Times as text, so that a change of a microsecond shows.
  (await owner<Record<string, unknown>>(`SELECT to_jsonb(t) AS row FROM tenant.${table} t WHERE company_id = $1`, [id]))[0]
    .row as Record<string, unknown>;
/**
 * What a committed or uncommitted unit handed the platform. A module file may not name the
 * platform's tables; the stored rows are checked in server/scripts/tenant-api.db.test.ts.
 */
type Entry = Parameters<UnitOfWork["audit"]["append"]>[0];
type Announcement = Parameters<UnitOfWork["events"]["record"]>[0];
const appended: Entry[] = [];
const recorded: Announcement[] = [];
/** Runs once the next audit entry is written, while the unit still holds its locks. */
let afterAudit: (() => Promise<void>) | undefined;

const recording = (uow: UnitOfWork): UnitOfWork => ({
  ...uow,
  audit: {
    append: async (entry: Entry) => {
      const written = await uow.audit.append(entry);
      appended.push(entry);
      const hold = afterAudit;
      afterAudit = undefined;
      await hold?.();
      return written;
    },
  },
  events: {
    record: async (event: Announcement) => {
      const written = await uow.events.record(event);
      recorded.push(event);
      return written;
    },
  },
});
const auditOf = (id: string) => appended.filter((entry) => entry.sourceObjectId === id);
const eventsOf = (id: string) => recorded.filter((event) => event.sourceObjectId === id);

/** Everything UC-06 could change. */
const snapshot = async (id: string) => ({
  configuration: await row("configurations", id),
  audit: auditOf(id).length,
  events: eventsOf(id).length,
});

/**
 * The statements sent while `work` runs: `sent` leaves out those that open and close a unit, `all`
 * does not, so that an empty `sent` comes with proof that the spy saw the unit at all.
 */
async function textsDuring(work: () => Promise<unknown>): Promise<{ all: string[]; sent: string[]; error: unknown }> {
  let error: unknown;
  const statements = await statementsDuring(pools.owner, () =>
    work().catch((caught: unknown) => {
      error = caught;
    }),
  );
  const all = statements.map(({ text }) => text);
  return { all, sent: all.filter((text) => !/^(BEGIN|COMMIT|ROLLBACK)/i.test(text)), error };
}

/** A promise the test resolves itself. */
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Resolves once `count` backends of the test database are waiting for a lock. */
async function lockWaiters(count: number): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const waiting = await owner(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (waiting.length >= count) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`fewer than ${count} backends are waiting for a lock`);
}

/** A small seeded generator (mulberry32), so a failing order can be replayed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Holds one of the company's rows in a unit of its own while `work` runs. */
async function withRowHeld<T>(table: "companies" | "configurations", id: string, work: () => Promise<T>): Promise<T> {
  const ready = signal();
  const release = signal();
  const holding = ceoUnit(id, async (uow) => {
    await (table === "companies"
      ? tenantRepository.lockCompanyForLifecycle(uow)
      : tenantRepository.lockForConfigurationUpdate(uow));
    ready.resolve();
    await release.promise;
  });
  await Promise.race([ready.promise, holding]);
  try {
    return await work();
  } finally {
    release.resolve();
    await holding;
  }
}

/**
 * Runs `first` and, while its unit is still uncommitted, starts `second`, which must be waiting
 * for a lock before `first` commits.
 */
async function whileUncommitted(
  first: (finish: () => Promise<void>) => Promise<unknown>,
  second: () => Promise<unknown>,
): Promise<PromiseSettledResult<unknown>> {
  const ready = signal();
  const release = signal();
  const holding = first(async () => {
    ready.resolve();
    await release.promise;
  });
  await Promise.race([ready.promise, holding]);
  // Started from here, not from inside the first unit, which would count as nesting.
  const other = Promise.allSettled([second()]).then(([settled]) => settled);
  try {
    await lockWaiters(1);
  } finally {
    release.resolve();
  }
  await holding;
  return other;
}

const ALL_FIELDS = {
  A: {
    legalName: "Alpha Works Ltd",
    address: "1 Alpha Road",
    contactEmail: "office@alpha.example",
    contactPhone: "0100 111111",
    website: "https://alpha.example",
  },
  B: {
    legalName: "Bravo Build plc",
    address: "2 Bravo Street",
    contactEmail: "hello@bravo.example",
    contactPhone: "0200 222222",
    website: "https://bravo.example",
  },
};

const URL = "/api/v1/tenant/configuration";
const bearer = async (id: string) =>
  `Bearer ${await signPlatformToken(
    { sub: userOf(id), company_id: id, role: "ceo", email: "someone@example.test", sid: SESSION_ID },
    keys.platform,
  )}`;
const http = {
  get: async (id: string) => request(app).get(URL).set("Authorization", await bearer(id)),
  patch: async (id: string, body: object) => request(app).patch(URL).set("Authorization", await bearer(id)).send(body),
};

describe("G1-41: a CEO updates the configuration", () => {
  it("writes, audits and announces only what changed", async () => {
    const id = await company();
    const before = await row("configurations", id);
    const result = await patch(id, { address: " 2 Low Rd ", website: "https://ZQX-leak-7.example", legalName: "Acme" });
    expect(result.changed).toBe(true);
    expect(result.configuration).toMatchObject({
      companyId: id,
      legalName: "Acme",
      address: "2 Low Rd",
      website: "https://ZQX-leak-7.example",
      defaultCurrency: "GBP",
      isDemo: false,
    });
    const after = await row("configurations", id);
    expect(after.updated_by).toBe(userOf(id));
    expect(Date.parse(after.updated_at as string)).toBeGreaterThan(Date.parse(before.updated_at as string));

    const changedFields = ["address", "website"];
    expect(auditOf(id)).toStrictEqual([
      {
        entryType: "tenant_configuration_updated",
        sourceObjectType: "TenantConfiguration",
        sourceObjectId: id,
        previousValue: { address: null, website: null },
        newValue: { address: "2 Low Rd", website: "https://ZQX-leak-7.example" },
        metadata: { changedFields },
      },
    ]);
    expect(eventsOf(id)).toStrictEqual([
      {
        eventType: "TenantConfigurationUpdated",
        sourceObjectType: "TenantConfiguration",
        sourceObjectId: id,
        payload: { companyId: id, changedFields },
      },
    ]);
  });
});

describe("G1-46: the text rule and a request that changes nothing", () => {
  it.each([
    ["the stored value, padded", { legalName: "  Acme " }],
    ["null where nothing is stored", { address: null }],
  ])("writes nothing for %s", async (_case, input) => {
    const id = await company();
    const before = await snapshot(id);
    let result: unknown;
    const { all, sent, error } = await textsDuring(async () => (result = await patch(id, input)));
    expect(error).toBeUndefined();
    expect(result).toMatchObject({ changed: false, configuration: { legalName: "Acme", address: null } });
    expect(sent.filter((text) => /^(update|insert)/i.test(text))).toEqual([]);
    expect(all.at(-1)).toMatch(/^COMMIT/);
    expect(await snapshot(id)).toEqual(before);
  });

  it("stores a padded change trimmed, and clears with null", async () => {
    const id = await company();
    await patch(id, { address: "  1 High St  " });
    expect((await row("configurations", id)).address).toBe("1 High St");
    await patch(id, { address: null });
    expect((await row("configurations", id)).address).toBeNull();
    expect(auditOf(id).at(-1)).toMatchObject({ previousValue: { address: "1 High St" }, newValue: { address: null } });
  });
});

describe("G1-47: no accepted input fails a CHECK", () => {
  const astral = "\u{1F600}";
  const edges = [
    " x ", "\tx\t", "\u00a0x\u00a0", "\nx\n", "a\nb", "a\tb", "", "   ", "x",
    ...["\u0001", "\u001f", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029"].flatMap((c) => [`a${c}b`, `${c}ab`, `ab${c}`]),
  ];
  const lengths = (max: number) => ["a".repeat(max), "a".repeat(max + 1), astral.repeat(max), astral.repeat(max + 1)];
  const CASES: Record<keyof UpdateConfigurationInput, string[]> = {
    legalName: [...edges, ...lengths(200)],
    address: [...edges, ...lengths(500)],
    contactEmail: [...edges, "a@b.co", "a@b", "a@b.c", " a@b.co ", `${"a".repeat(249)}@b.co`, `${"a".repeat(250)}@b.co`],
    contactPhone: [...edges, "+44 (0) 1.2/3-4", "1".repeat(40), "1".repeat(41), "07x"],
    website: [...edges, "http://x", "https://a b", "ftp://x", `https://${"a".repeat(292)}`, `https://${"a".repeat(293)}`],
  };

  it.each(Object.entries(CASES))("%s is stored trimmed or refused as a value", async (field, inputs) => {
    const id = await company();
    for (const input of inputs) {
      try {
        await patch(id, { [field]: input });
      } catch (error) {
        expect(error, JSON.stringify(input)).toBeInstanceOf(InvalidValueError);
        continue;
      }
      const stored = await read(id);
      expect(stored[field as keyof UpdateConfigurationInput], JSON.stringify(input)).toBe(input.trim());
    }
  }, 30_000);

  it.each([{}, { legalName: null as unknown as string }])("refuses %j with no SQL", async (input) => {
    const id = await company();
    const { all, sent, error } = await textsDuring(() => patch(id, input));
    expect(error).toBeInstanceOf(InvalidValueError);
    expect(sent).toEqual([]);
    expect(all.at(-1)).toMatch(/^ROLLBACK/);
  });
});

describe("G1-48: two updates at once", () => {
  const RUNS = 20;
  it.each(["different fields", "the same field"])("%s", async (which) => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const next = random(seed);
    const id = await company();
    for (let round = 0; round < RUNS; round++) {
      const context = `seed ${seed}, round ${round}`;
      const stored = await read(id);
      const changes: UpdateConfigurationInput[] =
        which === "the same field"
          ? [{ address: `first ${round}` }, { address: `second ${round}` }]
          : [{ address: `address ${round}` }, { contactPhone: `${round} 1` }];
      if (next() < 0.5) changes.reverse();
      const before = auditOf(id).length;
      let both!: Promise<unknown>;
      await withRowHeld("configurations", id, async () => {
        const one = patch(id, changes[0]);
        await lockWaiters(1);
        const two = patch(id, changes[1]);
        await lockWaiters(2);
        both = Promise.all([one, two]);
      });
      await both;

      // In the order they were written, which is the order of the two commits.
      const [first, second] = auditOf(id).slice(before) as {
        previousValue: Record<string, unknown>;
        newValue: Record<string, unknown>;
      }[];
      const [field] = Object.keys(first.newValue) as ("address" | "contactPhone")[];
      expect(first.previousValue[field], context).toBe(stored[field]);
      if (which === "the same field") {
        expect(second.previousValue, context).toEqual(first.newValue);
      } else {
        const [other] = Object.keys(second.newValue) as ("address" | "contactPhone")[];
        expect(other, context).not.toBe(field);
        expect(second.previousValue[other], context).toBe(stored[other]);
      }
      expect(await read(id), context).toMatchObject({ ...first.newValue, ...second.newValue });
    }
  }, 60_000);

  it("gives up on a held row after its lock timeout, writing nothing", async () => {
    const id = await company();
    const before = await snapshot(id);
    const runner = createUnitOfWorkRunner({ pool: pools.app });
    await withRowHeld("configurations", id, async () => {
      const work = runner.run("tenant", contextOf(id, ceoOf(id)), (uow) => change(uow, { address: "x" }), {
        lockTimeoutMs: 300,
      });
      await expect(work).rejects.toMatchObject({ code: "55P03" });
    });
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("G1-50 and G1-20: nothing for a company that is not active", () => {
  it.each(["suspended", "terminated"] as const)("refuses to read or write a %s company's configuration", async (status) => {
    const id = await company();
    await (status === "suspended" ? suspend(id) : terminate(id));
    const before = await snapshot(id);
    for (const work of [() => patch(id, { address: "x" }), () => read(id), () => patch(id, { legalName: "Acme" })]) {
      await expect(work()).rejects.toEqual(expect.objectContaining({ name: "TenantNotActiveError", status }));
    }
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("G1-51: the currency is fixed", () => {
  it("is refused to the application and to the owner", async () => {
    const id = await company();
    const update = "UPDATE tenant.configurations SET default_currency = 'USD' WHERE company_id = $1";
    await expect(owner(update, [id])).rejects.toMatchObject({ code: "42501" });
    await expect(pools.app.withClient((client) => client.query(update, [id]))).rejects.toMatchObject({ code: "42501" });
    await patch(id, { address: "x", ...{ defaultCurrency: "USD", isDemo: true } });
    expect(await read(id)).toMatchObject({ defaultCurrency: "GBP", isDemo: false });
  });
});

describe("G1-33: no configuration write commits after a committed suspension", () => {
  it("makes an update wait for an uncommitted suspension, then refuses it", async () => {
    const id = await company();
    const before = await row("configurations", id);
    const update = await whileUncommitted(
      (finish) =>
        adminUnit(id, async (uow) => {
          await admin.suspendTenant(uow, { reason: "late", operator: operator("suspend") });
          await finish();
        }),
      () => patch(id, { address: "too late" }),
    );
    expect(update).toMatchObject({ status: "rejected", reason: expect.any(TenantNotActiveError) });
    expect(await row("configurations", id)).toEqual(before);
    expect(auditOf(id)).toEqual([]);
  });

  it("makes a suspension wait for an uncommitted update", async () => {
    const id = await company();
    const suspension = await whileUncommitted(
      (finish) =>
        ceoUnit(id, async (uow) => {
          await change(uow, { address: "in time" });
          await finish();
        }),
      () => suspend(id),
    );
    expect(suspension.status).toBe("fulfilled");
    await expectUpdateFirst(id, "in time");
  });

  /** The update is stored, and was made before the suspension. */
  async function expectUpdateFirst(id: string, address: string) {
    const [times] = await owner<{ address: string; first: boolean; status: string }>(
      `SELECT f.address, f.updated_at < c.status_changed_at AS first, c.status
         FROM tenant.companies c JOIN tenant.configurations f USING (company_id) WHERE c.company_id = $1`,
      [id],
    );
    expect(times).toEqual({ address, first: true, status: "suspended" });
  }

  /** Both queue behind what `hold` keeps locked, in the order given. */
  async function race(
    id: string,
    hold: (work: () => Promise<void>) => Promise<void>,
    order: ("patch" | "suspend")[],
  ) {
    const results: Promise<PromiseSettledResult<unknown>>[] = [];
    await hold(async () => {
      for (const [index, name] of order.entries()) {
        const work = name === "patch" ? patch(id, { address: "raced" }) : suspend(id);
        results.push(Promise.allSettled([work]).then(([settled]) => settled));
        await lockWaiters(index + 1);
      }
    });
    return Promise.all(results);
  }

  it("commits an update that holds its locks before the suspension that queues behind it", async () => {
    const id = await company();
    const settled = await whileUncommitted(
      (finish) => {
        afterAudit = finish;
        return patch(id, { address: "raced" });
      },
      () => suspend(id),
    );
    expect(settled.status).toBe("fulfilled");
    await expectUpdateFirst(id, "raced");
  });

  it("refuses an update that queues behind a suspension", async () => {
    const id = await company();
    const [suspension, update] = await race(id, (work) => withRowHeld("companies", id, work), ["suspend", "patch"]);
    expect(suspension.status).toBe("fulfilled");
    expect(update).toMatchObject({ status: "rejected", reason: expect.any(TenantNotActiveError) });
    expect((await row("configurations", id)).address).toBeNull();
  });

  it("holds in twenty random interleavings", async () => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const next = random(seed);
    for (let round = 0; round < 20; round++) {
      const id = await company();
      const pause = () => new Promise((done) => setTimeout(done, Math.floor(next() * 8)));
      await Promise.allSettled([
        pause().then(() => patch(id, { address: "raced" })),
        pause().then(() => suspend(id)),
      ]);
      const [times] = await owner<{ status: string; late: boolean | null }>(
        `SELECT c.status, f.address IS NOT NULL AND f.updated_at >= c.status_changed_at AS late
           FROM tenant.companies c JOIN tenant.configurations f USING (company_id) WHERE c.company_id = $1`,
        [id],
      );
      expect(times, `seed ${seed}, round ${round}`).toEqual({ status: "suspended", late: false });
    }
  }, 60_000);
});

describe("one company never sees or changes another (INV-8)", () => {
  it("reads and writes only the company of the context", async () => {
    const a = await company({ name: "Alpha", defaultCurrency: "GBP", isDemo: false });
    const b = await company({ name: "Bravo", defaultCurrency: "USD", isDemo: true });
    // B is written first and created last, so a missing condition could meet either.
    await patch(b, ALL_FIELDS.B);
    await patch(a, ALL_FIELDS.A);
    const expected = {
      A: { companyId: a, ...ALL_FIELDS.A, defaultCurrency: "GBP", isDemo: false },
      B: { companyId: b, ...ALL_FIELDS.B, defaultCurrency: "USD", isDemo: true },
    };
    expect(await read(a)).toStrictEqual({ ...expected.A, updatedAt: expect.any(Date) });
    expect(await read(b)).toStrictEqual({ ...expected.B, updatedAt: expect.any(Date) });

    const before = await snapshot(b);
    const result = await patch(a, { legalName: ALL_FIELDS.B.legalName, ...{ companyId: b } });
    expect(result.configuration).toMatchObject({ companyId: a, legalName: ALL_FIELDS.B.legalName });
    expect(await snapshot(b)).toEqual(before);
    expect(await read(b)).toMatchObject(expected.B);
  });

  it("reads with one statement, no lock and no audit entry", async () => {
    const id = await company();
    const before = await snapshot(id);
    const { sent, error } = await textsDuring(() => read(id));
    expect(error).toBeUndefined();
    // The platform's own statement before the commit aside.
    const tenantStatements = sent.filter((text) => text.includes('"tenant".'));
    expect(tenantStatements).toHaveLength(1);
    expect(tenantStatements[0]).not.toMatch(/for (share|no key update|update)/i);
    expect(await snapshot(id)).toEqual(before);
    for (const table of ["companies", "configurations"] as const) {
      await withRowHeld(table, id, () => expect(read(id)).resolves.toMatchObject({ companyId: id }));
    }
  });

  const OTHERS: [string, Actor][] = [
    ["a PM", { kind: "user", role: "pm", userId: randomUUID() }],
    ["a worker", { kind: "user", role: "worker", userId: randomUUID() }],
    ["a portal user", { kind: "portal_user", role: "client", portalAccountId: randomUUID(), clientId: randomUUID() }],
    ["a system actor", { kind: "system", component: "tenant-cli" }],
  ];
  it.each(OTHERS)("refuses %s before any value or SQL", async (_case, actor) => {
    const id = await company();
    for (const work of [
      (uow: UnitOfWork): Promise<unknown> => change(uow, { contactEmail: "bad" }),
      (uow: UnitOfWork): Promise<unknown> => getConfiguration(uow),
    ]) {
      const { all, sent, error } = await textsDuring(() =>
        runner.run("tenant", contextOf(id, actor), work),
      );
      expect(error).toBeInstanceOf(NotAuthorisedError);
      expect(sent).toEqual([]);
      expect(all.at(-1)).toMatch(/^ROLLBACK/);
    }
  });
});

describe("a busy configuration row", () => {
  it("answers 503 after the API's five seconds, writing nothing", async () => {
    const id = await company();
    await http.get(id);
    const held = signal();
    const release = signal();
    const holder = ceoUnit(id, async (uow) => {
      await change(uow, { contactPhone: "1" });
      held.resolve();
      await release.promise;
    });
    await held.promise;
    let response: request.Response;
    const started = Date.now();
    try {
      response = await http.patch(id, { address: "waited" });
    } finally {
      release.resolve();
    }
    const waited = Date.now() - started;
    await holder;
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({ code: "SERVICE_BUSY", details: {} });
    expect(waited).toBeGreaterThan(4500);
    expect(waited).toBeLessThan(8000);
    expect((await http.get(id)).body.data).toMatchObject({ address: null, contactPhone: "1" });
    expect((await http.patch(id, { address: "now" })).status).toBe(200);
  }, 30_000);
});
