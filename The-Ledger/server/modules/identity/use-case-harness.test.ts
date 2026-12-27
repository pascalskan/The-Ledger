import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { Router } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildRegistries,
  createLogger,
  createSystemContext,
  createTestPools,
  EmailRefused,
  noProviderEmailTransport,
  seedCompanies,
  type ModuleRegistration,
  type OutgoingEmail,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { tenantModule } from "../tenant";
import { createIdentityDependencies } from "./dependencies";
import { DisplayName } from "./domain/display-name";
import { EmailAddress } from "./domain/email-address";
import { Sensitive } from "./domain/sensitive";
import type { DoctrineRole } from "./domain/user";
import { createIdentityModule } from "./index";
import { boxAad, type ApiRequest, type IdentityDependencies } from "./application/context";

// What the use-case tests share: the module's real dependencies, as the platform builds them, with
// a recording e-mail transport and a password engine in place of bcrypt.

export const PASSWORD = "a long enough password";

/** A bcrypt-shaped stand-in: the database checks the shape. */
export const fakeHash = (password: string) =>
  `$2b$12$${createHash("sha512").update(password).digest("base64").replace(/[+=]/g, ".").slice(0, 53)}`;

export function fakeRequest() {
  const res = Object.assign(new EventEmitter(), { writableFinished: false, destroyed: false, closed: false });
  return {
    req: { res, headers: {} } as unknown as ApiRequest,
    close() {
      Object.assign(res, { destroyed: true, closed: true });
      res.emit("close");
    },
  };
}
export const request = () => fakeRequest().req;

export function identityHarness(
  options: {
    emailService?: boolean;
    twoFactorKeys?: readonly { id: string; key: Buffer }[];
    /** Modules that provide Identity's optional ports. */
    providers?: readonly ModuleRegistration[];
  } = {},
) {
  const state = {
    sent: [] as OutgoingEmail[],
    logs: [] as string[],
    compares: 0,
    /** Requests that joined the password queue. */
    turns: 0,
    /** What the next sends do. */
    send: "ok" as "ok" | "refused" | "unknown",
    /** Run inside a send or a comparison, with nothing else in the way. */
    duringSend: undefined as (() => Promise<void>) | undefined,
    duringCompare: undefined as (() => Promise<void>) | undefined,
    now: undefined as Date | undefined,
  };
  const transport = {
    async send(message: OutgoingEmail) {
      await state.duringSend?.();
      if (state.send === "refused") throw new EmailRefused();
      if (state.send === "unknown") throw new Error("connection reset");
      state.sent.push(message);
    },
  };
  let pools: TestPools;
  let platformPorts: ReturnType<typeof buildRegistries>["platformPorts"];
  let deps: IdentityDependencies;
  /** The platform's own runner: a port refuses the unit object the capture below rebuilds. */
  let platformRun: IdentityDependencies["run"];
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  /** What committed units appended and recorded, in order (a module's tests may not read the platform's tables). */
  const written = {
    audit: [] as (Parameters<UnitOfWork["audit"]["append"]>[0] & { companyId: string; actorRole: string })[],
    events: [] as (Parameters<UnitOfWork["events"]["record"]>[0] & { companyId: string })[],
  };

  beforeAll(async () => {
    pools = createTestPools();
    let made: IdentityDependencies | undefined;
    const registration = createIdentityModule();
    const identity: ModuleRegistration = {
      ...registration,
      capabilities: ["auth", "email"],
      publicRoutes: [],
      apiRouters: {
        "/__identity": (given) => {
          made = createIdentityDependencies(given, { clock: () => state.now ?? new Date() });
          return Router();
        },
      },
    };
    ({ platformPorts } = buildRegistries({
      modules: [identity, tenantModule, ...(options.providers ?? [])],
      process: "api",
      pool: pools.app,
      logger: createLogger({ service: "api", level: "info", destination: { write: (line) => void state.logs.push(line) } }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: { privateKey: keys.privateKey as never },
      twoFactorKeys: [...(options.twoFactorKeys ?? [{ id: "k1", key: randomBytes(32) }])],
      passwordEngine: {
        threads: 1,
        hashMs: 10,
        hash: async (password) => fakeHash(password),
        compare: async (password, hash) => {
          state.compares += 1;
          await state.duringCompare?.();
          return fakeHash(password) === hash;
        },
      },
      appOrigin: "http://localhost:5000",
      emailTransport: options.emailService === false ? noProviderEmailTransport : transport,
    }));
    const real = made!;
    const passwords: typeof real.auth.passwords = {
      withTurn(req, work) {
        state.turns += 1;
        return real.auth.passwords.withTurn(req, work);
      },
    };
    platformRun = real.run;
    deps = { ...real, run: observed(real.run), auth: { ...real.auth, passwords } };
  });
  afterAll(async () => {
    await pools.end();
  });

  function observed(run: IdentityDependencies["run"]): IdentityDependencies["run"] {
    return async (context, work) => {
      const audit: typeof written.audit = [];
      const events: typeof written.events = [];
      const { companyId, actor } = context;
      const actorRole = actor.kind === "user" ? actor.role : actor.kind;
      const result = await run(context, (uow) =>
        work({
          ...uow,
          audit: {
            async append(entry) {
              const id = await uow.audit.append(entry);
              audit.push({ ...entry, companyId, actorRole });
              return id;
            },
          },
          events: {
            async record(event) {
              const id = await uow.events.record(event);
              events.push({ ...event, companyId });
              return id;
            },
          },
        }),
      );
      written.audit.push(...audit);
      written.events.push(...events);
      return result;
    };
  }

  /** The module's subscribers as the worker builds them, each run in its own unit as ledger_worker. */
  function worker() {
    return buildRegistries({
      modules: [createIdentityModule(), tenantModule],
      process: "worker",
      pool: pools.worker,
      logger: createLogger({ service: "worker", level: "info", destination: { write: (line) => void state.logs.push(line) } }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      appOrigin: "http://localhost:5000",
      emailTransport: options.emailService === false ? noProviderEmailTransport : transport,
    });
  }
  let workerRegistries: ReturnType<typeof worker> | undefined;

  /** Delivers one event to every subscriber of its type, in units of their own. */
  async function deliver(eventType: string, companyId: string, payload: Record<string, unknown>): Promise<void> {
    const registries = (workerRegistries ??= worker());
    for (const { module, subscriber } of registries.subscribers.subscribersFor(eventType)) {
      const run = observed((context, work) => registries.runner.run(module, context, work));
      await run(createSystemContext(companyId, "outbox-worker"), (uow) =>
        subscriber.handle(
          {
            eventId: randomUUID(),
            eventType,
            eventVersion: "1",
            occurredAt: new Date().toISOString(),
            companyId: uow.context.companyId,
            actorId: null,
            sourceObjectId: companyId,
            sourceObjectType: "Company",
            jobId: null,
            payload,
          },
          uow,
        ),
      );
    }
  }

  async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
    return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
  }

  /** A connection of the owner's own, for a lock held across other work. */
  const withOwner = <T>(work: (query: (sql: string, values?: unknown[]) => Promise<unknown>) => Promise<T>) =>
    pools.owner.withClient((client) => work((sql, values) => client.query(sql, values)));

  const inUnit = <T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>) =>
    deps.run(createSystemContext(companyId, "identity-cli"), work);

  async function company(): Promise<string> {
    const id = randomUUID();
    await seedCompanies(pools.owner, id);
    await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Acme: Ltd', 'GBP')", [id]);
    await owner(
      "INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1, plan_id FROM tenant.plans WHERE code = 'standard'",
      [id],
    );
    return id;
  }

  async function user(companyId: string, role: DoctrineRole, setUp: { enrolled?: boolean; active?: boolean } = {}) {
    const { active = true, enrolled = false } = setUp;
    const email = `u${randomBytes(8).toString("hex")}@example.test`;
    const secret = randomBytes(20);
    const userId = await inUnit(companyId, async (uow) => {
      const id = await deps.users.insertUser(uow, { displayName: new DisplayName("Ada"), createdBy: null });
      await deps.users.insertRole(uow, id, role);
      await deps.users.insertAddress(uow, id, new EmailAddress(email));
      const now = await deps.users.readNow(uow);
      if (active) {
        await deps.users.activateUser(uow, id, now);
        await deps.credentials.savePassword(uow, id, new Sensitive(fakeHash(PASSWORD)), now);
      }
      if (enrolled) {
        await deps.twoFactor.savePendingSecret(uow, id, deps.auth.seal(secret, boxAad(id)), false, now);
        await deps.twoFactor.confirmSecret(uow, id, { step: 1, holdUntil: null, now });
      }
      return id;
    });
    return { companyId, userId, email, role, secret };
  }

  /** The attempts counted against an address. */
  async function counted(email: string, purpose = "sign_in"): Promise<number | undefined> {
    const [row] = await owner<{ n: number }>(
      "SELECT failure_count AS n FROM identity.sign_in_attempts WHERE address_hash = $1 AND purpose = $2",
      [createHash("sha256").update(email).digest(), purpose],
    );
    return row?.n;
  }

  const audit = (companyId: string) => written.audit.filter((entry) => entry.companyId === companyId);
  const events = (companyId: string) =>
    written.events.filter((event) => event.companyId === companyId).map(({ eventType, payload }) => ({ eventType, payload }));

  /**
   * Every statement sent on any connection while `work` runs, seen at the wire: a runtime pool's
   * clients have a `query` of their own, which a spy on the prototype would not see.
   */
  async function statementsDuring(work: () => Promise<unknown>): Promise<string[]> {
    interface Wire {
      query(text: string): void;
      parse(statement: { text: string }): void;
      bind(portal: { values?: unknown[] }): void;
    }
    const wire = await pools.owner.withClient(async (client) =>
      Object.getPrototypeOf((client as unknown as { connection: Wire }).connection) as Wire,
    );
    const { query, parse, bind } = wire;
    const sent: { text: string; values: unknown[] }[] = [];
    const spies = [
      vi.spyOn(wire, "query").mockImplementation(function (this: Wire, text) {
        sent.push({ text, values: [] });
        query.call(this, text);
      }),
      vi.spyOn(wire, "parse").mockImplementation(function (this: Wire, statement) {
        sent.push({ text: statement.text, values: [] });
        parse.call(this, statement);
      }),
      vi.spyOn(wire, "bind").mockImplementation(function (this: Wire, portal) {
        sent[sent.length - 1]!.values = portal.values ?? [];
        bind.call(this, portal);
      }),
    ];
    try {
      await work();
      return sent.map(({ text }) => text);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  /** True if nobody holds a lock on the user's row. */
  const isUnlocked = async (userId: string) =>
    owner("SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE NOWAIT", [userId]).then(
      () => true,
      () => false,
    );

  /** Connections to this database that are inside a transaction and doing nothing. */
  const idleInTransaction = async () =>
    (
      await owner(
        "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'",
      )
    ).length;

  return {
    withOwner,
    idleInTransaction,
    state,
    deps: () => deps,
    /** Without the capture of audit entries and events, for a use case that calls a port. */
    portDeps: (): IdentityDependencies => ({ ...deps, run: platformRun }),
    publicKey: keys.publicKey,
    owner,
    inUnit,
    deliver,
    /** The platform's own port, as the API gets it: wrapped, and bound to Identity. */
    authority: () => platformPorts.userAuthority()!,
    company,
    user,
    counted,
    audit,
    events,
    statementsDuring,
    isUnlocked,
    codeSent: () => {
      const last = state.sent.at(-1);
      if (last?.kind !== "sign_in_code") throw new Error("no code was sent");
      return last.code;
    },
  };
}

/** The refusal a use case answered with. */
export async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (error) {
    return (error as { code?: string }).code ?? (error as Error).name;
  }
}

// A file named as a test (only those may use the platform's testing surface) needs one.
describe("the identity test harness", () => {
  it("makes a stand-in hash of the shape the database accepts", () => {
    expect(fakeHash(PASSWORD)).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
  });
});
