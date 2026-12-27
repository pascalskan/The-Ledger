import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTenantAdmin,
  InvalidValueError,
  NotAuthorisedError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SamePlanError,
  TenantNotActiveError,
} from "../modules/tenant/admin";
import { tenantModule } from "../modules/tenant/index";
import { openScriptRuntime, type ScriptRuntime } from "../platform/system/index";
import {
  createExecutionContext,
  createLogger,
  createTestPools,
  readTestDatabaseInputs,
  toCompanyId,
  type Actor,
  type TestPools,
  type UnitOfWork,
} from "../platform/testing/index";
import { statementsDuring } from "./tenant-statement-spy";

// UC-05 (Phase 1 spec §9.9: G1-49 and G1-52) as ledger_app; UC-06 and UC-07 are in the module's
// configuration-update.db.test.ts.
// The administrator's contexts come from the real script runtime; a CEO's is built directly.

let pools: TestPools;
let runtime: ScriptRuntime;
const logged: string[] = [];
const logger = createLogger({ service: "script", level: "warn", destination: { write: (line) => void logged.push(line) } });
const admin = createTenantAdmin({ logger, allowSecondCompany: true });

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

describe("G1-49 and G1-52: the change, its audit entry and its event are inseparable", () => {
  it.each(["audit", "event"] as const)("a plan change leaves nothing when the %s insert fails", async (write) => {
    const { table, columns, statement } = INSERTS[write];
    const id = await company();
    const planCode = await newPlan();
    const work = () => changePlan(id, planCode);
    const before = await snapshot(id);
    await owner(`REVOKE INSERT ON ${table} FROM ledger_runtime`);
    try {
      const { sent, error } = await textsDuring(work);
      expect(error).toMatchObject({ code: "42501" });
      const saved = /^update "tenant"\."subscriptions"/i;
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
    const { all, sent, error } = await textsDuring(() =>
      ceoUnit(id, (uow) =>
        admin.changeTenantPlan(uow, { planCode, reason: "x", operator: operator("change-plan") }),
      ),
    );
    expect(error).toBeInstanceOf(NotAuthorisedError);
    expect(sent).toEqual([]);
    expect(all.at(-1)).toMatch(/^ROLLBACK/);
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
