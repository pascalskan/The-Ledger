import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { Router } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bind,
  buildRegistries,
  createExecutionContext,
  createLogger,
  createSystemContext,
  createTestPools,
  definePort,
  toCompanyId,
  type ExecutionContext,
  type ModuleRegistration,
  type Registries,
  type TestPools,
  type UnitOfWork,
  seedCompanies,
} from "../testing";
import { stubTenantModule } from "../testing/stub-tenant-module";

// Human-only ports at run time (spec PS-16, G0-47), and a correct wiring (G0-41): the
// wrapper checks the caller before the implementation runs, adopts the unit for the
// implementing module, and poisons the unit on refusal.

interface ApprovePort {
  approve(uow: UnitOfWork, note: string): Promise<string>;
}
interface PlainPort {
  record(uow: UnitOfWork): Promise<string>;
}

const approvePort = definePort<ApprovePort>("alpha.approve", { humanOnly: true, roles: ["ceo", "pm"] });
const plainPort = definePort<PlainPort>("alpha.plain");
const optionalApprovePort = definePort<ApprovePort>("alpha.optionalApprove", { humanOnly: true });
const calls: string[] = [];

const alpha: ModuleRegistration = {
  name: "alpha",
  auditEntryTypes: [{ type: "alpha_entry", jobRequired: false }],
  requiresPorts: [approvePort, plainPort],
  optionalPorts: [optionalApprovePort],
};
// beta implements both and owns the audit types they write: only an adopted unit may write them
const beta: ModuleRegistration = {
  name: "beta",
  auditEntryTypes: [{ type: "beta_approved", jobRequired: false }, { type: "beta_plain", jobRequired: false }],
  providesPorts: [
    bind(approvePort, () => ({
      async approve(uow: UnitOfWork, note: string) {
        calls.push(`approve:${note}`);
        await uow.tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${note})`);
        return uow.audit.append({ entryType: "beta_approved", sourceObjectType: "probe", sourceObjectId: randomUUID() });
      },
    })),
    bind(optionalApprovePort, () => ({
      async approve(uow: UnitOfWork, note: string) {
        calls.push(`optional:${note}`);
        return uow.context.companyId;
      },
    })),
    bind(plainPort, () => ({
      async record(uow: UnitOfWork) {
        return uow.audit.append({ entryType: "beta_plain", sourceObjectType: "probe", sourceObjectId: randomUUID() });
      },
    })),
  ],
};

let pools: TestPools;
let registries: Registries;
let approve!: ApprovePort;
let plain!: PlainPort;
let optionalApprove!: ApprovePort;
const company = randomUUID();

beforeAll(async () => {
  pools = createTestPools();
  await seedCompanies(pools.owner, company);
  await pools.owner.withClient(async (client) => {
    await client.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await client.query("CREATE TABLE IF NOT EXISTS uow_probe.probe_state (id uuid PRIMARY KEY, company_id uuid NOT NULL, value text)");
    await client.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await client.query("GRANT SELECT, INSERT ON uow_probe.probe_state TO ledger_runtime");
  });
  const capture: ModuleRegistration = {
    ...alpha,
    apiRouters: {
      "/__alpha": (deps) => {
        approve = deps.ports.get(approvePort);
        plain = deps.ports.get(plainPort);
        optionalApprove = deps.ports.find(optionalApprovePort)!;
        return Router();
      },
    },
  };
  registries = buildRegistries({
    modules: [capture, beta, stubTenantModule()],
    process: "api",
    pool: pools.app,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
  });
});
afterAll(async () => {
  await pools.end();
});

const alphaUnit = () => registries.runner.forModule("alpha");
const user = (role: "ceo" | "pm" | "worker") =>
  createExecutionContext({ companyId: toCompanyId(company), actor: { kind: "user", userId: randomUUID(), role } });

async function rowsFor(note: string) {
  return pools.owner.withClient(async (client) => ({
    state: (await client.query("SELECT 1 FROM uow_probe.probe_state WHERE value = $1", [note])).rowCount,
  }));
}

describe("a human-only port refuses every caller that is not a live human of a listed role", () => {
  const refusals: [string, () => ExecutionContext][] = [
    ["(a) a system context", () => createSystemContext(company, "script")],
    [
      "(b) subscriber work (a system actor with causation)",
      () =>
        createExecutionContext({
          companyId: toCompanyId(company),
          actor: { kind: "system", component: "alpha.subscriber" },
          causation: { eventId: randomUUID(), humanActorId: randomUUID() },
        }),
    ],
    [
      "(c) a portal user",
      () =>
        createExecutionContext({
          companyId: toCompanyId(company),
          actor: { kind: "portal_user", portalAccountId: randomUUID(), clientId: randomUUID(), role: "client" },
        }),
    ],
    ["(d) a platform user with the role worker", () => user("worker")],
  ];

  it.each(refusals)("%s: HumanActorRequiredError before the implementation runs, writing nothing", async (_label, make) => {
    const note = randomUUID();
    const before = calls.length;
    await expect(alphaUnit()(make(), (uow) => approve.approve(uow, note))).rejects.toMatchObject({
      name: "HumanActorRequiredError",
    });
    expect(calls.length).toBe(before);
    expect((await rowsFor(note)).state).toBe(0);
  });

  it("(e) a caller that catches the refusal still cannot commit: its own row is rolled back too", async () => {
    const note = randomUUID();
    await expect(
      alphaUnit()(createSystemContext(company, "script"), async (uow) => {
        await uow.tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${company}, ${note})`);
        await approve.approve(uow, note).catch(() => undefined);
      }),
    ).rejects.toMatchObject({ name: "HumanActorRequiredError" });
    expect((await rowsFor(note)).state).toBe(0);
  });

  it("a port provided for optionalPorts alone is wrapped too: a system actor's unit is refused", async () => {
    const note = randomUUID();
    await expect(alphaUnit()(createSystemContext(company, "script"), (uow) => optionalApprove.approve(uow, note))).rejects.toMatchObject({
      name: "HumanActorRequiredError",
    });
    expect(calls).not.toContain(`optional:${note}`);
    await expect(alphaUnit()(user("worker"), (uow) => optionalApprove.approve(uow, note))).resolves.toBe(company);
  });

  it("a unit that is not a platform unit, or is already closed, is refused", async () => {
    await expect(approve.approve({} as never, "x")).rejects.toMatchObject({ name: "HumanActorRequiredError" });
    let closed!: UnitOfWork;
    await alphaUnit()(user("ceo"), async (uow) => {
      closed = uow;
    });
    await expect(approve.approve(closed, "x")).rejects.toMatchObject({ name: "HumanActorRequiredError" });
  });

  it("an expired context is refused", async () => {
    const { expireContext } = await import("../testing");
    const ctx = user("ceo");
    await expect(
      alphaUnit()(ctx, async (uow) => {
        expireContext(ctx);
        await approve.approve(uow, "late");
      }),
    ).rejects.toMatchObject({ name: "HumanActorRequiredError" });
  });
});

describe("a human caller in a listed role", () => {
  it.each(["ceo", "pm"] as const)(
    "(f) %s: succeeds, and the audit row has the user as actor, their role and no causation",
    async (role) => {
      const ctx = user(role);
      const note = randomUUID();
      const auditId = await alphaUnit()(ctx, (uow) => approve.approve(uow, note));
      expect((await rowsFor(note)).state).toBe(1);
      const row = await pools.owner.withClient(
        async (client) => (await client.query("SELECT actor_id, actor_role, causation_event_id, causation_actor_id, entry_type FROM audit.audit_entries WHERE audit_id = $1", [auditId])).rows[0],
      );
      expect(row).toEqual({
        actor_id: (ctx.actor as { userId: string }).userId,
        actor_role: role,
        causation_event_id: null,
        causation_actor_id: null,
        entry_type: "beta_approved",
      });
    },
  );

  it("the implementation's types are checked against ITS module's catalogue (the wrapper adopted the unit)", async () => {
    // alpha's own unit cannot write beta's type directly ...
    await expect(
      alphaUnit()(user("ceo"), (uow) => uow.audit.append({ entryType: "beta_approved", sourceObjectType: "probe", sourceObjectId: randomUUID() })),
    ).rejects.toThrow();
    // ... but through the port it can, because the unit was adopted for beta
    await expect(alphaUnit()(user("ceo"), (uow) => approve.approve(uow, randomUUID()))).resolves.toEqual(expect.any(String));
  });

  it("an implementation error rolls the whole unit back", async () => {
    const note = randomUUID();
    await expect(
      alphaUnit()(user("ceo"), async (uow) => {
        await approve.approve(uow, note);
        throw new Error("the caller failed afterwards");
      }),
    ).rejects.toThrow("the caller failed afterwards");
    expect((await rowsFor(note)).state).toBe(0);
  });
});

describe("a port that is not human-only", () => {
  it("accepts a system caller, and still adopts the unit for the implementing module", async () => {
    const auditId = await alphaUnit()(createSystemContext(company, "script"), (uow) => plain.record(uow));
    const row = await pools.owner.withClient(
      async (client) => (await client.query("SELECT actor_role, actor_id, entry_type FROM audit.audit_entries WHERE audit_id = $1", [auditId])).rows[0],
    );
    expect(row).toEqual({ actor_role: "system", actor_id: null, entry_type: "beta_plain" });
  });
});

describe("the wrapped implementation", () => {
  it("exposes only the implementation's methods, frozen, all asynchronous", async () => {
    expect(Object.keys(approve)).toEqual(["approve"]);
    expect(Object.isFrozen(approve)).toBe(true);
    const pending = approve.approve({} as never, "x");
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toBeDefined();
  });
});

// Phase 4 spec §4.17: implementations that use ports, three deep, all in the caller's one unit.
describe("a chain of three ports, each implementation using the next", () => {
  interface StepPort {
    step(uow: UnitOfWork, note: string): Promise<string[]>;
  }
  const first = definePort<StepPort>("chain_one.step", { humanOnly: true });
  const second = definePort<StepPort>("chain_two.step", { humanOnly: true });
  const third = definePort<StepPort>("chain_three.step", { humanOnly: true, roles: ["ceo"] });

  const record = async (uow: UnitOfWork, entryType: string, note: string) => {
    await uow.tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${note})`);
    return uow.audit.append({ entryType, sourceObjectType: "probe", sourceObjectId: randomUUID() });
  };
  /** A link writes its module's entry, then calls the next; `swallow` hides what the next one throws. */
  const link = (name: string, provides: typeof first, next: typeof first | undefined, swallow: boolean): ModuleRegistration => ({
    name,
    auditEntryTypes: [{ type: `${name}_done`, jobRequired: false }],
    requiresPorts: next === undefined ? [] : [next],
    providesPorts: [
      bind(
        provides,
        (deps) => {
          const target = next === undefined ? undefined : deps.ports.get(next);
          return {
            async step(uow: UnitOfWork, note: string): Promise<string[]> {
              const own = await record(uow, `${name}_done`, note);
              if (target === undefined) {
                if (note.startsWith("fail")) throw new Error("the deepest implementation failed");
                return [own];
              }
              if (!swallow) return [own, ...(await target.step(uow, note))];
              return [own, ...(await target.step(uow, note).catch(() => []))];
            },
          };
        },
        next === undefined ? {} : { uses: [next] },
      ),
    ],
  });

  const chain = (process: "api" | "worker", swallow = false) => {
    let got: StepPort | undefined;
    const caller: ModuleRegistration = {
      name: "chain_caller",
      requiresPorts: [first],
      apiRouters: { "/__chain": (deps) => ((got = deps.ports.get(first)), Router()) },
    };
    const built = buildRegistries({
      modules: [
        caller,
        link("chain_one", first, second, false),
        link("chain_two", second, third, swallow),
        link("chain_three", third, undefined, false),
        stubTenantModule(),
      ],
      process,
      pool: process === "api" ? pools.app : pools.worker,
      logger: createLogger({ service: "api", level: "fatal" }),
      nodeEnv: "test",
    });
    return { run: built.runner.forModule("chain_caller"), port: () => got! };
  };

  const entries = (ids: string[]) =>
    pools.owner.withClient(
      async (client) =>
        (await client.query("SELECT actor_id, actor_role, causation_event_id, entry_type FROM audit.audit_entries WHERE audit_id = ANY($1) ORDER BY entry_type", [ids])).rows,
    );

  const chainEntries = () =>
    pools.owner.withClient(
      async (client) =>
        (await client.query("SELECT count(*)::int AS n FROM audit.audit_entries WHERE company_id = $1 AND starts_with(entry_type, 'chain_')", [company])).rows[0].n as number,
    );

  it("writes each module's entry under its own catalogue, with the actor unchanged", async () => {
    const { run, port } = chain("api");
    const ctx = user("ceo");
    const note = randomUUID();
    const ids = await run(ctx, (uow) => port().step(uow, note));
    const actor = { actor_id: (ctx.actor as { userId: string }).userId, actor_role: "ceo", causation_event_id: null };
    expect(await entries(ids)).toEqual([
      { ...actor, entry_type: "chain_one_done" },
      { ...actor, entry_type: "chain_three_done" },
      { ...actor, entry_type: "chain_two_done" },
    ]);
    expect((await rowsFor(note)).state).toBe(3);
  });

  it("an error in the deepest rolls back everything", async () => {
    const { run, port } = chain("api");
    const note = `fail ${randomUUID()}`;
    const before = await chainEntries();
    await expect(run(user("ceo"), (uow) => port().step(uow, note))).rejects.toThrow("the deepest implementation failed");
    expect((await rowsFor(note)).state).toBe(0);
    expect(await chainEntries()).toBe(before);
  });

  it("a human refusal in the deepest poisons the unit, even when the implementation above catches it", async () => {
    const { run, port } = chain("api", true);
    const note = randomUUID();
    const before = await chainEntries();
    await expect(run(user("pm"), (uow) => port().step(uow, note))).rejects.toMatchObject({
      name: "HumanActorRequiredError",
      message: expect.stringContaining("rolled back because a human-only call was refused"),
    });
    expect((await rowsFor(note)).state).toBe(0);
    expect(await chainEntries()).toBe(before);
  });

  it("starts in the worker too", () => {
    expect(() => chain("worker")).not.toThrow();
  });

  it("in the worker, a used target a module keeps still refuses subscriber work", async () => {
    let entered = false;
    let leaked: StepPort | undefined;
    const holder = definePort<StepPort>("chain_one.hold", { humanOnly: true });
    const built = buildRegistries({
      modules: [
        { name: "chain_caller", requiresPorts: [holder] },
        {
          name: "chain_one",
          requiresPorts: [third],
          providesPorts: [
            bind(holder, (deps) => ((leaked = deps.ports.get(third)), { step: async () => [] }), { uses: [third] }),
          ],
        },
        {
          name: "chain_three",
          providesPorts: [
            bind(third, () => ({
              async step(uow: UnitOfWork, note: string) {
                entered = true;
                await uow.tx.execute(sql`INSERT INTO uow_probe.probe_state (id, company_id, value) VALUES (${randomUUID()}, ${uow.context.companyId}, ${note})`);
                return [];
              },
            })),
          ],
        },
        stubTenantModule(),
      ],
      process: "worker",
      pool: pools.worker,
      logger: createLogger({ service: "api", level: "fatal" }),
      nodeEnv: "test",
    });
    const note = randomUUID();
    const subscriber = createExecutionContext({
      companyId: toCompanyId(company),
      actor: { kind: "system", component: "chain_one.subscriber" },
      causation: { eventId: randomUUID(), humanActorId: randomUUID() },
    });
    await expect(built.runner.forModule("chain_one")(subscriber, (uow) => leaked!.step(uow, note))).rejects.toMatchObject({
      name: "HumanActorRequiredError",
    });
    expect(entered).toBe(false);
    expect((await rowsFor(note)).state).toBe(0);
  });
});
