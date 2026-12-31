import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createExecutionContext,
  createLogger,
  createTestPools,
  noProviderEmailTransport,
  seedCompanies,
  toCompanyId,
  userAuthorityPort,
  type ExecutionContext,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { AppError } from "../../platform";
import { createIdentityModule } from "../identity";
import { tenantModule } from "../tenant";
import type { OperationalDependencies } from "./application/context";
import { createProfileUseCases } from "./application/profile-service";
import { createWorkerRateUseCases } from "./application/worker-rate-service";
import { createWorkerViews } from "./application/worker-view";
import { createSharedDependencies } from "./dependencies";
import type { ShiftEnded } from "./application/ports";
import { rateRepository } from "./infrastructure/rate-repository";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// What the use-case tests share: the module's real dependencies as the platform builds them, the
// real Identity and Tenant beside it, and users seeded as the owner.

/** Both of the Review Centre's ports: nothing waits, every shift gets a timesheet, none is accepted late. */
export function portFakes() {
  return {
    pendingSubmissions: {
      countForJob: async () => ({ timesheet: 0, report: 0, expense: 0 }),
      lossesForJob: async () => [],
      unacknowledgedSeriousIssues: async () => [],
    },
    shiftEnded: {
      async onShiftEnded(_uow, shift) {
        if (shift.lateAcceptance !== null) {
          throw new AppError("APPROVAL_UNAVAILABLE", 503, "Approvals are not available.");
        }
        return randomUUID();
      },
    } satisfies ShiftEnded as ShiftEnded,
  };
}

export type Role = "ceo" | "pm" | "worker";
export type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Audit = Parameters<UnitOfWork["audit"]["append"]>[0] & { companyId: string; actorId: string };
type Event = Parameters<UnitOfWork["events"]["record"]>[0] & { companyId: string };

export function operationalHarness() {
  let pools: TestPools;
  let deps: OperationalDependencies;
  /** What committed units appended and recorded, in order. */
  const written = { audit: [] as Audit[], events: [] as Event[] };
  const state = { failing: undefined as "audit" | "events" | undefined };

  beforeAll(() => {
    pools = createTestPools();
    let made: OperationalDependencies | undefined;
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    buildRegistries({
      modules: [
        createIdentityModule(),
        tenantModule,
        {
          name: "operational",
          auditEntryTypes: Object.values(AUDIT_CATALOGUE),
          producesEvents: Object.values(EVENT_CATALOGUE),
          requiresPorts: [userAuthorityPort],
          apiRouters: {
            "/__operational": (given) => {
              made = createSharedDependencies(given, portFakes().pendingSubmissions);
              return Router();
            },
          },
        },
      ],
      process: "api",
      pool: pools.app,
      logger: createLogger({ service: "api", level: "error" }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: { privateKey: keys.privateKey as never },
      twoFactorKeys: [{ id: "k1", key: randomBytes(32) }],
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    });
    deps = observed(made!);
  });
  afterAll(async () => {
    await pools.end();
  });

  /** The same dependencies, noting what each committed unit appended and recorded. */
  function observed(real: OperationalDependencies): OperationalDependencies {
    // The authority port refuses any unit object but the platform's own.
    const originals = new WeakMap<UnitOfWork, UnitOfWork>();
    return {
      ...real,
      authority: {
        check: (uow, userId, sessionId) => real.authority.check(originals.get(uow) ?? uow, userId, sessionId),
        lockAndConfirm: (uow, roles) => real.authority.lockAndConfirm(originals.get(uow) ?? uow, roles),
      },
      async run(context, work) {
        const audit: Audit[] = [];
        const events: Event[] = [];
        const { companyId, actor } = context;
        const actorId = actor.kind === "user" ? actor.userId : actor.kind;
        const result = await real.run(context, (uow) => {
          const seen: UnitOfWork = {
            ...uow,
            audit: {
              async append(entry) {
                if (state.failing === "audit") throw new Error("planted audit failure");
                const id = await uow.audit.append(entry);
                audit.push({ ...entry, companyId, actorId });
                return id;
              },
            },
            events: {
              async record(event) {
                if (state.failing === "events") throw new Error("planted event failure");
                const id = await uow.events.record(event);
                events.push({ ...event, companyId });
                return id;
              },
            },
          };
          originals.set(seen, uow);
          return work(seen);
        });
        written.audit.push(...audit);
        written.events.push(...events);
        return result;
      },
    };
  }

  const appPool = () => pools.app;

  async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
    return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
  }

  async function user(
    companyId: string,
    role: Role,
    status: "invited" | "active" | "deactivated" = "active",
    name = "Ada",
  ): Promise<Person> {
    const userId = randomUUID();
    await owner(
      `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at, deactivated_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $4 <> 'invited' THEN now() END, CASE WHEN $4 = 'deactivated' THEN now() END)`,
      [companyId, userId, name, status],
    );
    await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
    return { companyId, userId, role };
  }

  /** A company with a CEO, two PMs and a worker. */
  async function company() {
    const companyId = randomUUID();
    await seedCompanies(pools.owner, companyId);
    return {
      companyId,
      ceo: await user(companyId, "ceo"),
      pm: await user(companyId, "pm"),
      otherPm: await user(companyId, "pm"),
      worker: await user(companyId, "worker"),
    };
  }

  type Statement = readonly [sql: string, values?: unknown[]];

  /**
   * Holds `hold` as the owner and starts each work behind it, each seen to wait before the next, so
   * that they go on in that order. `meanwhile` is written by the holder while they wait. Only what
   * the holder blocks is counted, itself or through a work it blocks.
   */
  async function behind(
    hold: Statement,
    works: readonly (() => Promise<unknown>)[],
    meanwhile: readonly Statement[] = [],
    end: "commit" | "roll back" = "commit",
  ): Promise<string[]> {
    const waiting = async (holder: number, count: number) => {
      for (let tries = 0; tries < 200; tries += 1) {
        const [row] = await owner<{ n: string }>(
          `WITH RECURSIVE blocked(pid) AS (
             SELECT pid FROM pg_stat_activity
              WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))
             UNION
             SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
              WHERE a.datname = current_database()
           ) SELECT count(*) AS n FROM blocked`,
          [holder],
        );
        if (Number(row!.n) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("Nothing came to wait");
    };
    const outcomes: Promise<string>[] = [];
    /** Thrown to give up what was held, once every work waits behind it. */
    const givenUp = new Error("the holder rolls back");
    try {
      await pools.owner.inTransaction(async (client) => {
        const holder = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0] as { pid: number };
        await client.query(hold[0], hold[1]);
        for (const work of works) {
          outcomes.push(refusal(work()));
          await waiting(holder.pid, outcomes.length);
        }
        for (const [sql, values] of meanwhile) await client.query(sql, values);
        if (end === "roll back") throw givenUp;
      });
    } catch (error) {
      if (error !== givenUp) {
        const ended = await Promise.all(outcomes);
        throw new Error(`${(error as Error).message}; the works ended: ${ended.join(", ") || "none"}`, { cause: error });
      }
    }
    return Promise.all(outcomes);
  }

  const as = (person: Person): ExecutionContext =>
    createExecutionContext({
      companyId: toCompanyId(person.companyId),
      actor: { kind: "user", userId: person.userId, role: person.role },
    });

  /** The use cases that hold the rate repository, over the same observed dependencies. */
  const staff = (over: OperationalDependencies = deps) => {
    const views = createWorkerViews(over, rateRepository);
    return { ...createWorkerRateUseCases(over, rateRepository, views), ...createProfileUseCases(over, views) };
  };

  return {
    staff,
    deps: () => deps,
    state,
    appPool,
    owner,
    user,
    company,
    behind,
    as,
    audit: (companyId: string) => written.audit.filter((entry) => entry.companyId === companyId),
    events: (companyId: string) =>
      written.events.filter((event) => event.companyId === companyId).map(({ eventType, payload }) => ({ eventType, payload })),
  };
}

/** The code and status of a refusal, the domain's (by code or name) or the platform's. */
export async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    const { code, name, rule, field } = error as { code?: string; name?: string; rule?: string; field?: string };
    if (name === "InvalidValueError") return `${name} ${field} ${rule}`;
    return code ?? name ?? "unknown";
  }
  return "accepted";
}

export const uuid = () => randomUUID();
export const marker = (kind: string) => `${kind}-${createHash("sha1").update(randomBytes(8)).digest("hex").slice(0, 12)}`;

describe("the operational test harness", () => {
  it("gives each marker its own text", () => {
    expect(marker("name")).not.toBe(marker("name"));
  });
});
