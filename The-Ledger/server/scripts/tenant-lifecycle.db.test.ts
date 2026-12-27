import { randomUUID } from "node:crypto";
import os from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTenantAdmin,
  ConfirmationMismatchError,
  InvalidTenantTransitionError,
  InvalidValueError,
  NotAuthorisedError,
  TenantNotFoundError,
} from "../modules/tenant/admin";
import { tenantModule } from "../modules/tenant/index";
import { openScriptRuntime, type ScriptRuntime } from "../platform/system/index";
import {
  createLogger,
  createExecutionContext,
  toCompanyId,
  createTestPools,
  readTestDatabaseInputs,
  type TestPools,
  type UnitOfWork,
} from "../platform/testing/index";
import { statementsDuring } from "./tenant-statement-spy";

// G1-19 to G1-22, G1-26 and G1-27 for UC-02 to UC-04 (Phase 1 spec §9.6), through the real script
// runtime as ledger_app.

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

type Command = "suspend" | "reactivate" | "terminate";
type Status = "active" | "suspended" | "terminated";
const REASON = "ZQX-leak-7 did not pay";
const scriptRunId = randomUUID();
const operator = <C extends Command | "provision">(command: C) => ({ name: "Sam", hostAccount: "runner", scriptRunId, command });

const inUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>) =>
  runtime.runInTransactionAs("tenant", runtime.createContext(id, "tenant-cli"), work);

function command(uow: UnitOfWork, name: Command, changes: { reason?: string; confirmCompanyId?: string } = {}) {
  const input = { reason: REASON, operator: operator(name), ...changes };
  if (name === "suspend") return admin.suspendTenant(uow, input);
  if (name === "reactivate") return admin.reactivateTenant(uow, input);
  return admin.terminateTenant(uow, { confirmCompanyId: uow.context.companyId, ...input });
}
const run = (id: string, name: Command, changes?: Parameters<typeof command>[2]) =>
  inUnit(id, (uow) => command(uow, name, changes));

async function company(status: Status = "active"): Promise<string> {
  const id = randomUUID();
  await inUnit(id, (uow) =>
    admin.provisionTenant(uow, {
      name: "Acme Ltd",
      planCode: "standard",
      defaultCurrency: "GBP",
      operator: operator("provision"),
    }),
  );
  if (status === "suspended") await run(id, "suspend");
  if (status === "terminated") await run(id, "terminate");
  return id;
}

const companyRow = async (id: string) =>
  (await owner<{ status: Status; lifecycle_version: number }>("SELECT * FROM tenant.companies WHERE company_id = $1", [id]))[0];
const auditRows = (id: string) =>
  owner<Record<string, unknown>>(
    "SELECT * FROM audit.audit_entries WHERE company_id = $1 ORDER BY sequence_no",
    [id],
  );
const eventRows = (id: string) =>
  owner<{ event_type: string; payload: Record<string, unknown> } & Record<string, unknown>>(
    "SELECT * FROM intelligence.event_outbox WHERE company_id = $1 ORDER BY (payload->>'lifecycleVersion')::int",
    [id],
  );
/** Everything a command could change. */
const snapshot = async (id: string) => ({
  company: await companyRow(id),
  audit: await auditRows(id),
  events: await eventRows(id),
});
const counts = async (id: string) =>
  (
    await owner(
      `SELECT (SELECT count(*) FROM tenant.companies WHERE company_id = $1)::int AS companies,
              (SELECT count(*) FROM tenant.configurations WHERE company_id = $1)::int AS configurations,
              (SELECT count(*) FROM tenant.subscriptions WHERE company_id = $1)::int AS subscriptions`,
      [id],
    )
  )[0];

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

/** Holds the company's row lock on the owner's connection while `work` runs. */
async function withRowHeld<T>(id: string, work: () => Promise<T>): Promise<T> {
  return pools.owner.withClient(async (holder) => {
    await holder.query("BEGIN");
    try {
      await holder.query("SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR NO KEY UPDATE", [id]);
      return await work();
    } finally {
      await holder.query("ROLLBACK");
    }
  });
}

const LEGAL: Record<Command, { from: Status[]; to: Status; type: string; event: string }> = {
  suspend: { from: ["active"], to: "suspended", type: "tenant_suspended", event: "TenantSuspended" },
  reactivate: { from: ["suspended"], to: "active", type: "tenant_reactivated", event: "TenantReactivated" },
  terminate: { from: ["active", "suspended"], to: "terminated", type: "tenant_terminated", event: "TenantTerminated" },
};
const PAIRS = (["active", "suspended", "terminated"] as const).flatMap((from) =>
  (["suspend", "reactivate", "terminate"] as const).map((name) => [from, name] as const),
);

describe("G1-19: only four transitions", () => {
  it.each(PAIRS)("%s company, %s", async (from, name) => {
    const id = await company(from);
    const before = await snapshot(id);
    const { from: allowed, to, type, event } = LEGAL[name];
    if (!allowed.includes(from)) {
      await expect(run(id, name)).rejects.toThrow(InvalidTenantTransitionError);
      expect(await snapshot(id)).toEqual(before);
      return;
    }
    expect(await run(id, name)).toEqual({ companyId: id, previousStatus: from, status: to });
    const after = await snapshot(id);
    expect(after.company).toMatchObject({ status: to, lifecycle_version: before.company.lifecycle_version + 1 });
    expect(after.audit.slice(before.audit.length).map((row) => row.entry_type)).toEqual([type]);
    expect(after.events.slice(before.events.length).map((row) => row.event_type)).toEqual([event]);
  });
});

describe("G1-20: termination is final and deletes nothing", () => {
  it("refuses every later command and write, and keeps every row", async () => {
    const id = await company();
    const before = await counts(id);
    await run(id, "terminate");
    for (const name of ["suspend", "reactivate", "terminate"] as const) {
      await expect(run(id, name)).rejects.toThrow(InvalidTenantTransitionError);
    }
    expect(await counts(id)).toEqual(before);
    const updates = [
      "UPDATE tenant.configurations SET address = 'x' WHERE company_id = $1",
      "UPDATE tenant.subscriptions SET updated_at = now() WHERE company_id = $1",
    ];
    for (const update of updates) {
      await expect(owner(update, [id])).rejects.toMatchObject({ code: "42501" });
      await expect(pools.app.withClient((client) => client.query(update, [id]))).rejects.toMatchObject({ code: "42501" });
    }
  });
});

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

describe("G1-21: the change, its audit entry and its event are inseparable", () => {
  const CASES = (["suspend", "reactivate", "terminate"] as const).flatMap((name) =>
    (["audit", "event"] as const).map((write) => [name, write] as const),
  );

  it.each(CASES)("%s leaves nothing when the %s insert fails", async (name, write) => {
    const { table, columns, statement } = INSERTS[write];
    const id = await company(name === "reactivate" ? "suspended" : "active");
    const before = await snapshot(id);
    await owner(`REVOKE INSERT ON ${table} FROM ledger_runtime`);
    try {
      const { sent, error } = await textsDuring(() => run(id, name));
      expect(error).toMatchObject({ code: "42501" });
      expect(sent.some((text) => /^update "tenant"\."companies"/i.test(text))).toBe(true);
      expect(sent.at(-1)).toMatch(statement);
    } finally {
      await owner(`GRANT INSERT (${columns}) ON ${table} TO ledger_runtime`);
    }
    expect(await snapshot(id)).toEqual(before);
    await run(id, name);
    expect((await companyRow(id)).status).toBe(LEGAL[name].to);
  });
});

describe("G1-22: what is recorded, and where the reason may appear", () => {
  it.each(["suspend", "reactivate", "terminate"] as const)("%s", async (name) => {
    const start: Status = name === "reactivate" ? "suspended" : "active";
    const id = await company(start);
    const version = (await companyRow(id)).lifecycle_version;
    logged.length = 0;
    await run(id, name);

    const audit = (await auditRows(id)).at(-1)!;
    expect(audit).toMatchObject({
      entry_type: LEGAL[name].type,
      actor_id: null,
      actor_role: "system",
      source_object_type: "Company",
      source_object_id: id,
      causation_event_id: null,
      causation_actor_id: null,
      job_id: null,
    });
    expect(audit.previous_value).toStrictEqual({ status: start, lifecycleVersion: version });
    expect(audit.new_value).toStrictEqual({ status: LEGAL[name].to, lifecycleVersion: version + 1 });
    expect(audit.metadata).toStrictEqual({
      platformAdmin: { operator: "Sam", hostAccount: "runner", scriptRunId, command: name, reason: REASON },
    });

    const event = (await eventRows(id)).find((row) => row.payload.lifecycleVersion === version + 1)!;
    expect(event).toMatchObject({ source_object_type: "Company", source_object_id: id, actor_id: null });
    const [{ changed }] = await owner<{ changed: Date }>(
      "SELECT status_changed_at AS changed FROM tenant.companies WHERE company_id = $1",
      [id],
    );
    expect(event.payload).toStrictEqual({
      companyId: id,
      previousStatus: start,
      lifecycleVersion: version + 1,
      statusChangedAt: changed.toISOString(),
    });
    expect(JSON.stringify(await eventRows(id))).not.toContain("ZQX-leak-7");
    expect(logged.join()).not.toContain("ZQX-leak-7");
  });
});

describe("the checks, in the order of §5.3", () => {
  // Each refusal here comes before the company row is read, so no statement is sent at all.
  it.each([
    ["an empty reason", InvalidValueError, { reason: " " }],
    ["a wrong confirmation", ConfirmationMismatchError, { confirmCompanyId: randomUUID() }],
  ])("terminate with %s sends nothing", async (_case, expected, changes) => {
    const id = await company();
    const { all, sent, error } = await textsDuring(() => run(id, "terminate", changes));
    expect(error).toBeInstanceOf(expected);
    expect(sent).toEqual([]);
    expect(all.at(-1)).toMatch(/^ROLLBACK/);
    expect((await companyRow(id)).status).toBe("active");
  });

  it("does not wait for the row lock to refuse a wrong confirmation", async () => {
    const id = await company();
    await withRowHeld(id, async () => {
      await expect(run(id, "terminate", { confirmCompanyId: randomUUID() })).rejects.toThrow(ConfirmationMismatchError);
    });
  });

  it("refuses an operator record that names another command", async () => {
    const id = await company();
    const work = inUnit(id, (uow) => admin.suspendTenant(uow, { reason: "x", operator: operator("terminate") }));
    await expect(work).rejects.toThrow(InvalidValueError);
  });

  it.each(["suspend", "reactivate", "terminate"] as const)("%s of an unknown company is not found", async (name) => {
    const id = randomUUID();
    await expect(run(id, name)).rejects.toThrow(TenantNotFoundError);
  });

  // A bad value too: the authority check comes before the values and before any SQL.
  it.each(["suspend", "reactivate", "terminate"] as const)("%s is for the administrator only", async (name) => {
    const id = await company(name === "reactivate" ? "suspended" : "active");
    const before = await snapshot(id);
    logged.length = 0;
    // The right actor, but not a context the script runtime made.
    const unbranded = createExecutionContext({
      companyId: toCompanyId(id),
      actor: { kind: "system", component: "tenant-cli" },
    });
    const { all, sent, error } = await textsDuring(() =>
      runtime.runInTransactionAs("tenant", unbranded, (uow) =>
        command(uow, name, { reason: " " }),
      ),
    );
    expect(error).toBeInstanceOf(NotAuthorisedError);
    expect(sent).toEqual([]);
    expect(all.at(-1)).toMatch(/^ROLLBACK/);
    expect(await snapshot(id)).toEqual(before);
    expect(logged.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({ level: "WARN", command: name, companyId: id }),
    ]);
  });
});

describe("the company row lock, seen from a second connection", () => {
  it.each(["suspend", "reactivate", "terminate"] as const)("%s holds it until its unit ends", async (name) => {
    const id = await company(name === "reactivate" ? "suspended" : "active");
    const lock = (mode: string) => owner(`SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR ${mode} NOWAIT`, [id]);
    await inUnit(id, async (uow) => {
      await command(uow, name);
      await expect(lock("NO KEY UPDATE")).rejects.toMatchObject({ code: "55P03" });
      await expect(lock("SHARE")).rejects.toMatchObject({ code: "55P03" });
      // A child insert's foreign-key check takes KEY SHARE and is not held up.
      expect(await lock("KEY SHARE")).toHaveLength(1);
    });
  });

  it.each(["suspend", "reactivate", "terminate"] as const)("%s waits for a holder, then reads the row", async (name) => {
    const id = await company(name === "reactivate" ? "suspended" : "active");
    let work!: Promise<unknown>;
    await withRowHeld(id, async () => {
      work = run(id, name);
      await lockWaiters(1);
    });
    await expect(work).resolves.toMatchObject({ status: LEGAL[name].to });
  });
});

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

describe("G1-26: two commands at once", () => {
  const RUNS = 20;
  it.each([
    ["suspend", "suspend", "active"],
    ["suspend", "terminate", "active"],
    ["reactivate", "terminate", "suspended"],
    ["terminate", "terminate", "active"],
  ] as const)(
    "%s with %s on an %s company",
    async (first, second, start) => {
      const seed = Math.floor(Math.random() * 2 ** 31);
      const next = random(seed);
      for (let round = 0; round < RUNS; round++) {
        const context = `seed ${seed}, round ${round}`;
        const id = await company(start);
        const before = await snapshot(id);
        const order: Command[] = next() < 0.5 ? [first, second] : [second, first];
        const results: Promise<PromiseSettledResult<unknown>>[] = [];
        // Both queue behind a held lock, in the chosen order.
        await withRowHeld(id, async () => {
          for (const [index, name] of order.entries()) {
            results.push(Promise.allSettled([run(id, name)]).then(([settled]) => settled));
            await lockWaiters(index + 1);
            await new Promise((done) => setTimeout(done, Math.floor(next() * 5)));
          }
        });
        const settled = await Promise.all(results);
        const succeeded = order.filter((_, index) => settled[index].status === "fulfilled");
        for (const result of settled) {
          if (result.status === "rejected") expect(result.reason, context).toBeInstanceOf(InvalidTenantTransitionError);
        }

        const after = await snapshot(id);
        if (first === second) expect(succeeded, context).toHaveLength(1);
        if (second === "terminate") expect(after.company.status, context).toBe("terminated");
        expect(after.company.lifecycle_version, context).toBe(before.company.lifecycle_version + succeeded.length);
        const added = after.audit.slice(before.audit.length);
        expect(added.map((row) => (row.new_value as { lifecycleVersion: number }).lifecycleVersion), context).toEqual(
          succeeded.map((_, index) => before.company.lifecycle_version + index + 1),
        );
        expect(added.map((row) => row.entry_type), context).toEqual(succeeded.map((name) => LEGAL[name].type));
        expect(after.events.slice(before.events.length).map((row) => row.event_type), context).toEqual(
          succeeded.map((name) => LEGAL[name].event),
        );
      }
    },
    60_000,
  );

  it("waits five seconds for a held row, writes nothing, and succeeds when run again", async () => {
    const id = await company();
    const before = await snapshot(id);
    await withRowHeld(id, async () => {
      const started = Date.now();
      await expect(run(id, "suspend")).rejects.toMatchObject({ code: "55P03" });
      const waited = Date.now() - started;
      expect(waited).toBeGreaterThanOrEqual(4500);
      expect(waited).toBeLessThanOrEqual(6500);
    });
    expect(await snapshot(id)).toEqual(before);
    await expect(run(id, "suspend")).resolves.toMatchObject({ status: "suspended" });
  }, 20_000);
});

describe("G1-27: the version, not the time, orders transitions", () => {
  it("gives the command that committed later the higher version and the later time", async () => {
    const id = await company("suspended");
    const version = (await companyRow(id)).lifecycle_version;
    const begun = signal();
    const overtaken = signal();
    // L opens its transaction first, then waits until R has committed.
    const late = inUnit(id, async (uow) => {
      begun.resolve();
      await overtaken.promise;
      return command(uow, "suspend");
    });
    await begun.promise;
    let afterReactivation = "";
    try {
      await run(id, "reactivate");
      [{ moment: afterReactivation }] = await owner<{ moment: string }>("SELECT clock_timestamp()::text AS moment");
    } finally {
      overtaken.resolve();
    }
    await late;

    const [reactivated, suspended] = (await eventRows(id)).slice(-2);
    expect([reactivated.event_type, reactivated.payload.lifecycleVersion]).toEqual(["TenantReactivated", version + 1]);
    expect([suspended.event_type, suspended.payload.lifecycleVersion]).toEqual(["TenantSuspended", version + 2]);
    expect((await auditRows(id)).slice(-2).map((row) => row.entry_type)).toEqual(["tenant_reactivated", "tenant_suspended"]);
    const [{ later }] = await owner<{ later: boolean }>(
      "SELECT status_changed_at > $2::timestamptz AS later FROM tenant.companies WHERE company_id = $1",
      [id, afterReactivation],
    );
    expect(later).toBe(true);
  });
});

describe("UC-12: show", () => {
  const show = (id: string) => inUnit(id, (uow) => admin.showTenant(uow));

  it.each(["active", "suspended", "terminated"] as const)("returns seven fields of a %s company and writes nothing", async (status) => {
    const id = await company(status);
    const row = (await owner<{ status_changed_at: Date; terminated_at: Date | null }>(
      "SELECT status_changed_at, terminated_at FROM tenant.companies WHERE company_id = $1",
      [id],
    ))[0];
    const before = await snapshot(id);
    let shown: unknown;
    const { all, sent, error } = await textsDuring(async () => (shown = await show(id)));
    expect(error).toBeUndefined();
    expect(shown).toStrictEqual({
      companyId: id,
      status,
      isDemo: false,
      planCode: "standard",
      statusChangedAt: row.status_changed_at,
      terminatedAt: row.terminated_at,
      lifecycleVersion: status === "active" ? 1 : 2,
    });
    expect(sent.filter((text) => /^(insert|update)|for (share|no key update|update)/i.test(text))).toEqual([]);
    expect(all.at(-1)).toMatch(/^COMMIT/);
    expect(await snapshot(id)).toEqual(before);
  });

  it("of an unknown company is not found", async () => {
    await expect(show(randomUUID())).rejects.toThrow(TenantNotFoundError);
  });

  it("is for the administrator only, refused before any SQL with one WARN line", async () => {
    const id = await company();
    const contexts = [
      createExecutionContext({ companyId: toCompanyId(id), actor: { kind: "system", component: "tenant-cli" } }),
      createExecutionContext({ companyId: toCompanyId(id), actor: { kind: "user", role: "ceo", userId: randomUUID() } }),
    ];
    for (const context of contexts) {
      logged.length = 0;
      const { all, sent, error } = await textsDuring(() =>
        runtime.runInTransactionAs("tenant", context, (uow) => admin.showTenant(uow)),
      );
      expect(error).toBeInstanceOf(NotAuthorisedError);
      expect(sent).toEqual([]);
      expect(all.at(-1)).toMatch(/^ROLLBACK/);
      expect(logged.map((line) => JSON.parse(line) as object)).toEqual([
        expect.objectContaining({ level: "WARN", command: "show", companyId: id }),
      ]);
    }
  });
});
