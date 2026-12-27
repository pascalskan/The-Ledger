import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTenantAdmin,
  InvalidValueError,
  NotAuthorisedError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SamePlanError,
  TenantNotActiveError,
} from "../modules/tenant/admin";
import {
  getTenantConfiguration,
  tenantModule,
  updateTenantConfiguration,
  type UpdateConfigurationInput,
} from "../modules/tenant/index";
import { openScriptRuntime, type ScriptRuntime } from "../platform/system/index";
import {
  createExecutionContext,
  createLogger,
  createTestPools,
  createUnitOfWorkRunner,
  readTestDatabaseInputs,
  toCompanyId,
  type Actor,
  type TestPools,
  type UnitOfWork,
} from "../platform/testing/index";

// UC-05 to UC-07 (Phase 1 spec §9.7 to §9.9: G1-20, G1-33, G1-41, G1-46 to G1-52) as ledger_app.
// The administrator's contexts come from the real script runtime; a CEO's is built directly.

let pools: TestPools;
let runtime: ScriptRuntime;
const logged: string[] = [];
const logger = createLogger({ service: "script", level: "warn", destination: { write: (line) => void logged.push(line) } });
const admin = createTenantAdmin({ logger });

beforeAll(async () => {
  pools = createTestPools();
  runtime = await openScriptRuntime(
    [tenantModule],
    { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl },
    { logger, loadOptions: { appDir: os.tmpdir() } },
  );
});
afterAll(async () => {
  await runtime.close();
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

const scriptRunId = randomUUID();
const operator = <C extends "provision" | "suspend" | "terminate" | "change-plan">(command: C) => ({
  name: "Sam",
  hostAccount: "runner",
  scriptRunId,
  command,
});

const adminUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>) =>
  runtime.runInTransactionAs("tenant", runtime.createContext(id, "tenant-cli"), work);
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
  runtime.runInTransactionAs("tenant", contextOf(id, ceoOf(id)), work);

const patch = (id: string, input: UpdateConfigurationInput) =>
  ceoUnit(id, (uow) => updateTenantConfiguration(uow, input));
const read = (id: string) => ceoUnit(id, (uow) => getTenantConfiguration(uow));
const suspend = (id: string) =>
  adminUnit(id, (uow) => admin.suspendTenant(uow, { reason: "late", operator: operator("suspend") }));
const terminate = (id: string) =>
  adminUnit(id, (uow) =>
    admin.terminateTenant(uow, { reason: "gone", operator: operator("terminate"), confirmCompanyId: id }),
  );
const changePlan = (id: string, planCode: string, reason = "upgrade") =>
  adminUnit(id, (uow) => admin.changeTenantPlan(uow, { planCode, reason, operator: operator("change-plan") }));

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

async function newPlan(isActive = true): Promise<string> {
  const code = `p_${randomBytes(8).toString("hex")}`;
  await owner("INSERT INTO tenant.plans (code, name, feature_flags, limits, is_active) VALUES ($1, 'P', '{}', '{}', $2)", [
    code,
    isActive,
  ]);
  return code;
}

const row = async (table: "configurations" | "subscriptions", id: string) =>
  // Times as text, so that a change of a microsecond shows.
  (await owner<Record<string, unknown>>(`SELECT to_jsonb(t) AS row FROM tenant.${table} t WHERE company_id = $1`, [id]))[0]
    .row as Record<string, unknown>;
const auditRows = (id: string, type?: string) =>
  owner<Record<string, unknown>>(
    "SELECT * FROM audit.audit_entries WHERE company_id = $1 AND ($2::text IS NULL OR entry_type = $2) ORDER BY sequence_no",
    [id, type ?? null],
  );
const eventRows = (id: string, type: string) =>
  owner<{ payload: Record<string, unknown> } & Record<string, unknown>>(
    "SELECT * FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = $2",
    [id, type],
  );
/** Everything UC-05 and UC-06 could change. */
const snapshot = async (id: string) => ({
  configuration: await row("configurations", id),
  subscription: await row("subscriptions", id),
  audit: (await auditRows(id)).length,
  events: (await owner("SELECT 1 FROM intelligence.event_outbox WHERE company_id = $1", [id])).length,
});

/** Every statement sent while `work` runs, apart from those that open and close a unit. */
async function statementsDuring(work: () => Promise<unknown>): Promise<{ sent: string[]; error: unknown }> {
  const prototype = await pools.owner.withClient(async (client) => Object.getPrototypeOf(client) as typeof client);
  const spy = vi.spyOn(prototype, "query");
  try {
    let error: unknown;
    await work().catch((caught: unknown) => {
      error = caught;
    });
    const sent = spy.mock.calls.map((call) => {
      const [first] = call as unknown as [string | { text: string }];
      return typeof first === "string" ? first : first.text;
    });
    return { sent: sent.filter((text) => !/^(BEGIN|COMMIT|ROLLBACK)/.test(text)), error };
  } finally {
    spy.mockRestore();
  }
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

const INSERTS = {
  audit: {
    table: "audit.audit_entries",
    columns:
      "company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id, destination_object_type, destination_object_id, job_id, site_id, client_id, previous_value, new_value, external_reference, metadata, causation_event_id, causation_actor_id",
    statement: /insert into audit\./i,
  },
  event: {
    table: "intelligence.event_outbox",
    columns:
      "event_id, event_type, event_version, source_module, company_id, actor_id, source_object_type, source_object_id, job_id, payload, causation_event_id, causation_actor_id",
    statement: /insert into intelligence\./i,
  },
} as const;

/** Holds one of the company's rows on the owner's connection while `work` runs. */
async function withRowHeld<T>(table: "companies" | "configurations", id: string, work: () => Promise<T>): Promise<T> {
  return pools.owner.withClient(async (holder) => {
    await holder.query("BEGIN");
    try {
      await holder.query(`SELECT 1 FROM tenant.${table} WHERE company_id = $1 FOR NO KEY UPDATE`, [id]);
      return await work();
    } finally {
      await holder.query("ROLLBACK");
    }
  });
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

    const [audit, ...more] = await auditRows(id, "tenant_configuration_updated");
    expect(more).toEqual([]);
    expect(audit).toMatchObject({
      actor_id: userOf(id),
      actor_role: "ceo",
      source_object_type: "TenantConfiguration",
      source_object_id: id,
      causation_event_id: null,
    });
    expect(audit.previous_value).toStrictEqual({ address: null, website: null });
    expect(audit.new_value).toStrictEqual({ address: "2 Low Rd", website: "https://ZQX-leak-7.example" });
    expect(audit.metadata).toStrictEqual({ changedFields: ["address", "website"] });

    const [event, ...others] = await eventRows(id, "TenantConfigurationUpdated");
    expect(others).toEqual([]);
    expect(event).toMatchObject({ actor_id: userOf(id), source_object_type: "TenantConfiguration", source_object_id: id });
    expect(event.payload).toStrictEqual({ companyId: id, changedFields: ["address", "website"] });
    expect(JSON.stringify(event)).not.toContain("ZQX-leak-7");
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
    const { sent, error } = await statementsDuring(async () => (result = await patch(id, input)));
    expect(error).toBeUndefined();
    expect(result).toMatchObject({ changed: false, configuration: { legalName: "Acme", address: null } });
    expect(sent.filter((text) => /^(update|insert)/i.test(text))).toEqual([]);
    expect(await snapshot(id)).toEqual(before);
  });

  it("stores a padded change trimmed, and clears with null", async () => {
    const id = await company();
    await patch(id, { address: "  1 High St  " });
    expect((await row("configurations", id)).address).toBe("1 High St");
    await patch(id, { address: null });
    expect((await row("configurations", id)).address).toBeNull();
    const audit = (await auditRows(id, "tenant_configuration_updated")).at(-1)!;
    expect(audit.previous_value).toStrictEqual({ address: "1 High St" });
    expect(audit.new_value).toStrictEqual({ address: null });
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
    const { sent, error } = await statementsDuring(() => patch(id, input));
    expect(error).toBeInstanceOf(InvalidValueError);
    expect(sent).toEqual([]);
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
      const before = (await auditRows(id, "tenant_configuration_updated")).length;
      let both!: Promise<unknown>;
      await withRowHeld("configurations", id, async () => {
        const one = patch(id, changes[0]);
        await lockWaiters(1);
        const two = patch(id, changes[1]);
        await lockWaiters(2);
        both = Promise.all([one, two]);
      });
      await both;

      const [first, second] = (await auditRows(id, "tenant_configuration_updated")).slice(before) as {
        previous_value: Record<string, unknown>;
        new_value: Record<string, unknown>;
      }[];
      const [field] = Object.keys(first.new_value) as ("address" | "contactPhone")[];
      expect(first.previous_value[field], context).toBe(stored[field]);
      if (which === "the same field") {
        expect(second.previous_value, context).toEqual(first.new_value);
      } else {
        const [other] = Object.keys(second.new_value) as ("address" | "contactPhone")[];
        expect(other, context).not.toBe(field);
        expect(second.previous_value[other], context).toBe(stored[other]);
      }
      expect(await read(id), context).toMatchObject({ ...first.new_value, ...second.new_value });
    }
  }, 60_000);

  it("gives up on a held row after its lock timeout, writing nothing", async () => {
    const id = await company();
    const before = await snapshot(id);
    const runner = createUnitOfWorkRunner({ pool: pools.app });
    await withRowHeld("configurations", id, async () => {
      const work = runner.run("tenant", contextOf(id, ceoOf(id)), (uow) => updateTenantConfiguration(uow, { address: "x" }), {
        lockTimeoutMs: 300,
      });
      await expect(work).rejects.toMatchObject({ code: "55P03" });
    });
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("G1-49 and G1-52: the change, its audit entry and its event are inseparable", () => {
  it.each(
    (["configuration", "plan"] as const).flatMap((change) =>
      (["audit", "event"] as const).map((write) => [change, write] as const),
    ),
  )("a %s change leaves nothing when the %s insert fails", async (change, write) => {
    const { table, columns, statement } = INSERTS[write];
    const id = await company();
    const planCode = await newPlan();
    const work = () => (change === "plan" ? changePlan(id, planCode) : patch(id, { address: "new" }));
    const before = await snapshot(id);
    await owner(`REVOKE INSERT ON ${table} FROM ledger_runtime`);
    try {
      const { sent, error } = await statementsDuring(work);
      expect(error).toMatchObject({ code: "42501" });
      const saved = change === "plan" ? /^update "tenant"\."subscriptions"/i : /^update "tenant"\."configurations"/i;
      expect(sent.some((text) => saved.test(text))).toBe(true);
      expect(sent.at(-1)).toMatch(statement);
    } finally {
      await owner(`GRANT INSERT (${columns}) ON ${table} TO ledger_runtime`);
    }
    expect(await snapshot(id)).toEqual(before);
    await work();
    expect((await snapshot(id)).audit).toBe(before.audit + 1);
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
    expect(await auditRows(id, "tenant_configuration_updated")).toEqual([]);
  });

  it("makes a suspension wait for an uncommitted update", async () => {
    const id = await company();
    const suspension = await whileUncommitted(
      (finish) =>
        ceoUnit(id, async (uow) => {
          await updateTenantConfiguration(uow, { address: "in time" });
          await finish();
        }),
      () => suspend(id),
    );
    expect(suspension.status).toBe("fulfilled");
    expect((await auditRows(id)).slice(-2).map((entry) => entry.entry_type)).toEqual([
      "tenant_configuration_updated",
      "tenant_suspended",
    ]);
  });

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

  /** Stops an update at its audit entry, when it holds every row it locks. */
  const withAuditClosed = (work: () => Promise<void>) =>
    pools.owner.withClient(async (holder) => {
      await holder.query("BEGIN");
      try {
        await holder.query("LOCK TABLE audit.audit_entries IN SHARE MODE");
        await work();
      } finally {
        await holder.query("ROLLBACK");
      }
    });

  it("commits an update that holds its locks before the suspension that queues behind it", async () => {
    const id = await company();
    const settled = await race(id, withAuditClosed, ["patch", "suspend"]);
    expect(settled.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await auditRows(id)).slice(-2).map((entry) => entry.entry_type)).toEqual([
      "tenant_configuration_updated",
      "tenant_suspended",
    ]);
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
      const types = (await auditRows(id)).map((entry) => entry.entry_type);
      const suspended = types.indexOf("tenant_suspended");
      expect(suspended, `seed ${seed}, round ${round}`).toBeGreaterThan(-1);
      expect(types.indexOf("tenant_configuration_updated"), `seed ${seed}, round ${round}`).toBeLessThan(suspended);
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
    const { sent, error } = await statementsDuring(() => read(id));
    expect(error).toBeUndefined();
    // The platform's own statement before the commit aside.
    const tenantStatements = sent.filter((text) => text.includes('"tenant".'));
    expect(tenantStatements).toHaveLength(1);
    expect(tenantStatements[0]).not.toMatch(/for (share|no key update|update)/i);
    expect(await snapshot(id)).toEqual(before);
    await withRowHeld("companies", id, async () => {
      await withRowHeld("configurations", id, () => expect(read(id)).resolves.toMatchObject({ companyId: id }));
    });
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
      (uow: UnitOfWork): Promise<unknown> => updateTenantConfiguration(uow, { contactEmail: "bad" }),
      (uow: UnitOfWork): Promise<unknown> => getTenantConfiguration(uow),
    ]) {
      const { sent, error } = await statementsDuring(() =>
        runtime.runInTransactionAs("tenant", contextOf(id, actor), work),
      );
      expect(error).toBeInstanceOf(NotAuthorisedError);
      expect(sent).toEqual([]);
    }
  });
});

describe("G1-52: changing the plan", () => {
  it.each(["active", "suspended"] as const)("changes the plan of an %s company", async (status) => {
    const id = await company();
    if (status === "suspended") await suspend(id);
    const planCode = await newPlan();
    const before = await row("subscriptions", id);
    expect(await changePlan(id, planCode, "ZQX-leak-7")).toEqual({ companyId: id, status, planCode });
    const after = await row("subscriptions", id);
    expect(after.plan_id).not.toBe(before.plan_id);
    expect(Date.parse(after.updated_at as string)).toBeGreaterThan(Date.parse(before.updated_at as string));

    const [audit, ...more] = await auditRows(id, "tenant_plan_changed");
    expect(more).toEqual([]);
    expect(audit).toMatchObject({
      actor_id: null,
      actor_role: "system",
      source_object_type: "Subscription",
      source_object_id: after.subscription_id,
      causation_event_id: null,
    });
    expect(audit.previous_value).toStrictEqual({ planCode: "standard" });
    expect(audit.new_value).toStrictEqual({ planCode });
    expect(audit.metadata).toStrictEqual({
      platformAdmin: { operator: "Sam", hostAccount: "runner", scriptRunId, command: "change-plan", reason: "ZQX-leak-7" },
    });
    const [event, ...others] = await eventRows(id, "TenantPlanChanged");
    expect(others).toEqual([]);
    expect(event).toMatchObject({ source_object_type: "Subscription", source_object_id: after.subscription_id });
    expect(event.payload).toStrictEqual({ companyId: id, previousPlanCode: "standard", newPlanCode: planCode });
    expect(JSON.stringify(event)).not.toContain("ZQX-leak-7");
  });

  it.each([
    ["the current plan", SamePlanError, async (): Promise<string> => "standard"],
    ["an unknown plan", PlanNotFoundError, async (): Promise<string> => "no_such_plan"],
    ["an inactive plan", PlanNotAssignableError, (): Promise<string> => newPlan(false)],
    ["a badly formed code", InvalidValueError, async (): Promise<string> => "Standard"],
  ])("refuses %s and writes nothing", async (_case, expected, planCode) => {
    const id = await company();
    const code = await planCode();
    const before = await snapshot(id);
    await expect(changePlan(id, code)).rejects.toThrow(expected);
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a terminated company", async () => {
    const id = await company();
    const planCode = await newPlan();
    await terminate(id);
    const before = await snapshot(id);
    await expect(changePlan(id, planCode)).rejects.toEqual(
      expect.objectContaining({ name: "TenantNotActiveError", status: "terminated" }),
    );
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses an operator record that names another command", async () => {
    const id = await company();
    const planCode = await newPlan();
    const before = await snapshot(id);
    const work = adminUnit(id, (uow) =>
      admin.changeTenantPlan(uow, { planCode, reason: "x", operator: operator("suspend") }),
    );
    await expect(work).rejects.toThrow(InvalidValueError);
    expect(await snapshot(id)).toEqual(before);
  });

  it("is refused to a CEO before any SQL, with one WARN line", async () => {
    const id = await company();
    const planCode = await newPlan();
    logged.length = 0;
    const { sent, error } = await statementsDuring(() =>
      ceoUnit(id, (uow) =>
        admin.changeTenantPlan(uow, { planCode, reason: "x", operator: operator("change-plan") }),
      ),
    );
    expect(error).toBeInstanceOf(NotAuthorisedError);
    expect(sent).toEqual([]);
    expect(logged.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({ level: "WARN", component: "user", command: "change-plan", companyId: id }),
    ]);
  });

  it("waits for an uncommitted termination, then refuses", async () => {
    const id = await company();
    const planCode = await newPlan();
    const change = await whileUncommitted(
      (finish) =>
        adminUnit(id, async (uow) => {
          await admin.terminateTenant(uow, { reason: "gone", operator: operator("terminate"), confirmCompanyId: id });
          await finish();
        }),
      () => changePlan(id, planCode),
    );
    expect(change).toMatchObject({ status: "rejected", reason: expect.any(TenantNotActiveError) });
    expect(await auditRows(id, "tenant_plan_changed")).toEqual([]);
  });

  it("orders two changes, so each records the plan the other stored", async () => {
    const id = await company();
    const [one, two] = [await newPlan(), await newPlan()];
    const second = await whileUncommitted(
      (finish) =>
        adminUnit(id, async (uow) => {
          await admin.changeTenantPlan(uow, { planCode: one, reason: "x", operator: operator("change-plan") });
          await finish();
        }),
      () => changePlan(id, two),
    );
    expect(second.status).toBe("fulfilled");
    expect((await auditRows(id, "tenant_plan_changed")).map((entry) => entry.previous_value)).toEqual([
      { planCode: "standard" },
      { planCode: one },
    ]);
  });
});
