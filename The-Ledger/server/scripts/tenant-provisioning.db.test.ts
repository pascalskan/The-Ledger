import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openScriptRuntime, type ScriptRuntime } from "../platform/system/index";
import {
  buildTypeCatalogue,
  createExecutionContext,
  createLogger,
  createTestPools,
  createUnitOfWorkRunner,
  readTestDatabaseInputs,
  toCompanyId,
  type ExecutionContext,
  type TestPools,
  type UnitOfWork,
} from "../platform/testing/index";
import { createTenantAdmin, NotAuthorisedError, PlanNotAssignableError, PlanNotFoundError } from "../modules/tenant/admin";
import type { ProvisionTenantInput } from "../modules/tenant/admin";
import { tenantModule } from "../modules/tenant/index";

// G1-13, G1-14 and G1-23 for UC-01 (Phase 1 spec §9), through the real script runtime as
// ledger_app. Here and not in the module because only a script's test may reach the script
// runtime, whose contexts are the only ones the use case accepts.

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
beforeEach(() => {
  logged.length = 0;
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

const scriptRunId = randomUUID();
const input = (changes: Partial<ProvisionTenantInput> = {}): ProvisionTenantInput => ({
  name: "Acme Ltd",
  planCode: "standard",
  defaultCurrency: "GBP",
  operator: { name: "Sam", hostAccount: "runner", scriptRunId, command: "provision" },
  ...changes,
});

const scriptContext = (id: string) => runtime.createContext(id, "tenant-cli");
const inUnit = <T>(context: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>) =>
  runtime.runInTransactionAs("tenant", context, work);
const provision = (id: string, changes: Partial<ProvisionTenantInput> = {}) =>
  inUnit(scriptContext(id), (uow) => admin.provisionTenant(uow, input(changes)));

/** The company's rows in the tenant tables, counted. */
async function tenantRows(id: string) {
  const [row] = await owner<{ companies: number; configurations: number; subscriptions: number }>(
    `SELECT (SELECT count(*) FROM tenant.companies WHERE company_id = $1)::int AS companies,
            (SELECT count(*) FROM tenant.configurations WHERE company_id = $1)::int AS configurations,
            (SELECT count(*) FROM tenant.subscriptions WHERE company_id = $1)::int AS subscriptions`,
    [id],
  );
  return row;
}
const NONE = { companies: 0, configurations: 0, subscriptions: 0 };
const ALL = { companies: 1, configurations: 1, subscriptions: 1 };

const auditRows = (id: string) => owner("SELECT * FROM audit.audit_entries WHERE company_id = $1", [id]);
const eventRows = (id: string) => owner("SELECT * FROM intelligence.event_outbox WHERE company_id = $1", [id]);
/** Everything a company has anywhere a provisioning writes. */
const everything = async (id: string) => ({
  ...(await tenantRows(id)),
  audit: (await auditRows(id)).length,
  events: (await eventRows(id)).length,
});
const NOTHING = { ...NONE, audit: 0, events: 0 };
const PROVISIONED = { ...ALL, audit: 1, events: 1 };

interface Sent {
  readonly text: string;
  readonly values: unknown[];
  readonly connection: unknown;
}

/** Runs `work` and records every statement sent on any connection, whether it succeeds or not. */
async function record(work: () => Promise<unknown>): Promise<{ sent: Sent[]; error: unknown }> {
  // The client class is reached through a connection: module files may not import the driver.
  const prototype = await pools.owner.withClient(async (client) => Object.getPrototypeOf(client) as typeof client);
  const spy = vi.spyOn(prototype, "query");
  try {
    let error: unknown;
    await work().catch((caught: unknown) => {
      error = caught;
    });
    const sent = spy.mock.calls.map((call, index) => {
      const [first, second] = call as unknown as [string | { text: string; values?: unknown[] }, unknown];
      const text = typeof first === "string" ? first : first.text;
      const values = Array.isArray(second) ? second : typeof first === "string" ? [] : (first.values ?? []);
      return { text, values, connection: spy.mock.contexts[index] };
    });
    return { sent, error };
  } finally {
    spy.mockRestore();
  }
}

/** The statements between the unit's opening and closing statements. */
const insideUnit = (sent: Sent[]) => sent.filter(({ text }) => !/^(BEGIN|COMMIT|ROLLBACK)/.test(text));

const WRITES = {
  company: /insert into "tenant"\."companies"/i,
  configuration: /insert into "tenant"\."configurations"/i,
  subscription: /insert into "tenant"\."subscriptions"/i,
  audit: /insert into audit\./i,
  event: /insert into intelligence\./i,
} as const;
const writesOf = (sent: Sent[]) =>
  sent.flatMap(({ text }) => Object.entries(WRITES).filter(([, pattern]) => pattern.test(text)).map(([name]) => name));

describe("G1-13: provisioning", () => {
  it("stores the company and records who did it, in one transaction", async () => {
    const id = randomUUID();
    let result: unknown;
    const { sent, error } = await record(async () => (result = await provision(id, { name: "  Acme Ltd " })));
    expect(error).toBeUndefined();
    expect(result).toEqual({ companyId: id, status: "active", planCode: "standard", isDemo: false });

    expect(writesOf(sent)).toEqual(["company", "configuration", "subscription", "audit", "event"]);
    expect(new Set(sent.map(({ connection }) => connection)).size).toBe(1);
    expect(sent.at(-1)?.text).toMatch(/^COMMIT/);

    expect(
      await owner(
        `SELECT c.name, c.status, c.lifecycle_version, c.is_demo, f.legal_name, f.default_currency, p.code
           FROM tenant.companies c
           JOIN tenant.configurations f USING (company_id)
           JOIN tenant.subscriptions s USING (company_id)
           JOIN tenant.plans p USING (plan_id)
          WHERE c.company_id = $1`,
        [id],
      ),
    ).toEqual([
      { name: "Acme Ltd", status: "active", lifecycle_version: 1, is_demo: false, legal_name: "Acme Ltd", default_currency: "GBP", code: "standard" },
    ]);

    const [audit, ...moreAudit] = await auditRows(id);
    expect(moreAudit).toEqual([]);
    expect(audit).toMatchObject({
      entry_type: "tenant_provisioned",
      actor_id: null,
      actor_role: "system",
      source_object_type: "Company",
      source_object_id: id,
      job_id: null,
      previous_value: null,
      causation_event_id: null,
      causation_actor_id: null,
    });
    expect(audit.new_value).toStrictEqual({
      name: "Acme Ltd",
      status: "active",
      lifecycleVersion: 1,
      isDemo: false,
      planCode: "standard",
      defaultCurrency: "GBP",
    });
    expect(audit.metadata).toStrictEqual({
      platformAdmin: { operator: "Sam", hostAccount: "runner", scriptRunId, command: "provision" },
    });

    const [event, ...moreEvents] = await eventRows(id);
    expect(moreEvents).toEqual([]);
    expect(event).toMatchObject({
      event_type: "TenantProvisioned",
      source_module: "tenant",
      actor_id: null,
      source_object_type: "Company",
      source_object_id: id,
    });
    expect(event.payload).toStrictEqual({ companyId: id, isDemo: false, planCode: "standard", lifecycleVersion: 1 });
    expect(event.created_at).toEqual(audit.occurred_at);
  });
});

describe("a plan that cannot be assigned writes nothing", () => {
  it.each([
    ["unknown", undefined, PlanNotFoundError],
    ["inactive", false, PlanNotAssignableError],
  ])("%s", async (_case, isActive, expected) => {
    const planCode = `p_${randomBytes(8).toString("hex")}`;
    if (isActive !== undefined) {
      await owner(
        "INSERT INTO tenant.plans (code, name, feature_flags, limits, is_active) VALUES ($1, 'Old', '{}', '{}', $2)",
        [planCode, isActive],
      );
    }
    const id = randomUUID();
    const { sent, error } = await record(() => provision(id, { planCode }));
    expect(error).toBeInstanceOf(expected);
    expect(writesOf(sent)).toEqual([]);
    expect(await everything(id)).toEqual(NOTHING);
  });
});

// Each fault is a real privilege taken away, so the statement is sent and PostgreSQL refuses it.
// Schema usage is what the platform grants for its own two tables (migration 0001).
const FAULTS = [
  ["company", "INSERT ON tenant.companies", "INSERT (company_id, name, is_demo) ON tenant.companies", "ledger_app"],
  [
    "configuration",
    "INSERT ON tenant.configurations",
    "INSERT (company_id, legal_name, address, contact_email, contact_phone, website, default_currency) ON tenant.configurations",
    "ledger_app",
  ],
  ["subscription", "INSERT ON tenant.subscriptions", "INSERT (company_id, plan_id) ON tenant.subscriptions", "ledger_app"],
  ["audit", "USAGE ON SCHEMA audit", "USAGE ON SCHEMA audit", "ledger_runtime"],
  ["event", "USAGE ON SCHEMA intelligence", "USAGE ON SCHEMA intelligence", "ledger_runtime"],
] as const;

async function withFault<T>(write: string, work: () => Promise<T>): Promise<T> {
  const [, revoked, granted, role] = FAULTS.find(([name]) => name === write)!;
  await owner(`REVOKE ${revoked} FROM ${role}`);
  try {
    return await work();
  } finally {
    await owner(`GRANT ${granted} TO ${role}`);
  }
}

const ORDER = FAULTS.map(([name]) => name);
/** What a unit ends with when a failed write was swallowed inside it. */
const REFUSED_WRITE = { audit: "AuditWriteFailedError", event: "OutboxWriteFailedError" } as const;

describe("G1-14: a partial tenant never exists", () => {
  it.each(ORDER)("leaves nothing when the %s insert fails", async (write) => {
    const id = randomUUID();
    const { sent, error } = await withFault(write, () => record(() => provision(id)));

    expect(error).toMatchObject({ code: "42501" });
    // Every earlier write ran, then the failing one, on one connection, then the rollback.
    expect(writesOf(sent)).toEqual(ORDER.slice(0, ORDER.indexOf(write) + 1));
    expect(WRITES[write].test(insideUnit(sent).at(-1)!.text)).toBe(true);
    expect(new Set(sent.map(({ connection }) => connection)).size).toBe(1);
    expect(sent.at(-1)?.text).toMatch(/^ROLLBACK/);
    expect(await everything(id)).toEqual(NOTHING);

    const control = randomUUID();
    await provision(control);
    expect(await everything(control)).toEqual(PROVISIONED);
  });

  it.each(["audit", "event"] as const)("still rolls back when a caller swallows the failed %s insert", async (write) => {
    const id = randomUUID();
    const work = inUnit(scriptContext(id), async (uow) => {
      await admin.provisionTenant(uow, input()).catch(() => undefined);
      return "carried on";
    });
    await expect(withFault(write, () => work)).rejects.toMatchObject({ name: REFUSED_WRITE[write] });
    expect(await everything(id)).toEqual(NOTHING);
  });
});

// A type the unit's catalogue lacks is refused before any SQL, so no statement fails and only the
// poisoned unit stands between the three rows and a commit.
describe("a refused audit entry or event cannot be swallowed", () => {
  const audit = () => buildTypeCatalogue("audit entry type", [{ module: "tenant", types: tenantModule.auditEntryTypes! }]);
  const events = () => buildTypeCatalogue("event type", [{ module: "tenant", types: tenantModule.producesEvents! }]);

  it.each([
    ["audit entry", () => ({ eventCatalogue: events() })],
    ["event", () => ({ auditCatalogue: audit() })],
  ])("%s", async (_case, catalogues) => {
    const id = randomUUID();
    const runner = createUnitOfWorkRunner({ pool: pools.app, ...catalogues() });
    const work = runner.run("tenant", scriptContext(id), async (uow) => {
      await admin.provisionTenant(uow, input()).catch(() => undefined);
      return "carried on";
    });
    await expect(work).rejects.toMatchObject({
      name: _case === "event" ? REFUSED_WRITE.event : REFUSED_WRITE.audit,
    });
    expect(await everything(id)).toEqual(NOTHING);
  });
});

describe("G1-23: only the platform administrator provisions", () => {
  const user = (role: "ceo" | "pm" | "worker") => ({ kind: "user" as const, role, userId: randomUUID() });
  const portal = { kind: "portal_user" as const, role: "client" as const, portalAccountId: randomUUID(), clientId: randomUUID() };
  const system = (component: string) => ({ kind: "system" as const, component });
  const made = (id: string, actor: Parameters<typeof createExecutionContext>[0]["actor"], caused = false) =>
    createExecutionContext({
      companyId: toCompanyId(id),
      actor,
      ...(caused ? { causation: { eventId: randomUUID(), humanActorId: null } } : {}),
    });

  it.each([
    ["a CEO", "user", (id: string) => made(id, user("ceo"))],
    ["a PM", "user", (id: string) => made(id, user("pm"))],
    ["a worker", "user", (id: string) => made(id, user("worker"))],
    ["a portal user", "portal_user", (id: string) => made(id, portal)],
    ["another system actor", "identity.createInitialCeo", (id: string) => made(id, system("identity.createInitialCeo"))],
    ["the status port", "platform.tenantStatus", (id: string) => made(id, system("platform.tenantStatus"))],
    ["a subscriber", "identity.revokeSessions", (id: string) => made(id, system("identity.revokeSessions"), true)],
    // What createSystemContext builds: the right actor, but no brand.
    ["tenant-cli with no brand", "tenant-cli", (id: string) => made(id, system("tenant-cli"))],
    ["a branded context of another component", "other-cli", (id: string) => runtime.createContext(id, "other-cli")],
  ])("refuses %s before any SQL, with one WARN line", async (_case, component, context) => {
    const id = randomUUID();
    const { sent, error } = await record(() => inUnit(context(id), (uow) => admin.provisionTenant(uow, input())));
    expect(error).toBeInstanceOf(NotAuthorisedError);
    expect(insideUnit(sent)).toEqual([]);
    expect(sent.at(-1)?.text).toMatch(/^ROLLBACK/);
    expect(await everything(id)).toEqual(NOTHING);
    expect(logged.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({ level: "WARN", component, command: "provision", companyId: id }),
    ]);
    expect(logged.join()).not.toContain("Acme");
  });

  it("leaves a copied context to the platform, and logs nothing itself", async () => {
    const id = randomUUID();
    const work = vi.fn();
    await expect(inUnit({ ...scriptContext(id) }, work)).rejects.toMatchObject({ name: "ForgedContextError" });
    expect(work).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });
});
