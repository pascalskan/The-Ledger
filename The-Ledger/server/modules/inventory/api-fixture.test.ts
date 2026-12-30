import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { Router } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  toCompanyId,
  type AuthKeys,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { userAuthorityPort, type ModuleDeps, type ModuleRegistration } from "../../platform";
import { createIdentityModule } from "../identity";
import { jobClosurePort, operationalModule, type JobClosure } from "../operational";
import { createReviewCentreModule, unfinishedAssetsPort, type UnfinishedAssets } from "../review_centre";
import { tenantModule } from "../tenant";
import { createInventoryModule } from "./index";
import { seedUsageRecord } from "./seeded-records.test";

// What the module's HTTP tests share: the module as the platform builds it, beside the real Identity
// and Tenant, and a company seeded as the owner.

export type Role = "ceo" | "pm" | "worker";
export type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
export type Method = "get" | "post" | "patch";
export type Answer = { status: number; body: any; headers: Record<string, string> }; // eslint-disable-line
type Statement = readonly [sql: string, values?: readonly unknown[]];

export const uuid = () => randomUUID();

/** `beside` provides the Review Centre's approval port, which is then required of it. */
export function inventoryFixture(beside: readonly ModuleRegistration[] = []) {
  let pools: TestPools;
  let app: ReturnType<typeof createApiApp>;
  let auth: AuthKeys;
  const written = {
    audit: [] as (Parameters<UnitOfWork["audit"]["append"]>[0] & { companyId: string })[],
    events: [] as (Parameters<UnitOfWork["events"]["record"]>[0] & { companyId: string })[],
  };
  let opened = 0;
  const module = createInventoryModule();
  const watched: ModuleRegistration = {
    ...module,
    apiRouters: Object.fromEntries(
      Object.entries(module.apiRouters!).map(([path, build]) => [path, (given: ModuleDeps) => build(observing(given))]),
    ),
  };
  /** What each closing of a job gave Operational to record. */
  const closings: { jobId: string; items: readonly { kind: string; id: string }[] }[] = [];
  const operational: ModuleRegistration = {
    ...operationalModule,
    providesPorts: operationalModule.providesPorts!.map((binding) =>
      binding.token !== jobClosurePort
        ? binding
        : {
            ...binding,
            create: (deps: ModuleDeps) => {
              const real = binding.create(deps) as JobClosure;
              const close: JobClosure["close"] = async (uow, jobId, notes, items) => {
                await real.close(uow, jobId, notes, items);
                closings.push({ jobId, items });
              };
              return { ...real, close };
            },
          },
    ),
  };

  // Another module of the app, to call the port as the Review Centre does.
  let outside: { run: ModuleDeps["runInTransaction"]; equipment: UnfinishedAssets };
  const probe: ModuleRegistration = {
    name: "probe",
    optionalPorts: [unfinishedAssetsPort],
    apiRouters: {
      "/probe": (deps) => {
        outside = { run: deps.runInTransaction, equipment: deps.ports.find(unfinishedAssetsPort)! };
        return Router();
      },
    },
  };

  beforeAll(async () => {
    pools = createTestPools();
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const config = loadApiConfig(
      {
        NODE_ENV: "test",
        LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
        JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
        JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
        PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
        APP_ORIGIN: "http://localhost:5000",
        TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
      },
      { appDir: os.tmpdir() },
    );
    if (config.mode !== "full") throw new Error("the API tests need full mode");
    auth = await importAuthKeys(config);
    const logger = createLogger({ service: "api", level: "fatal" });
    const registries = buildRegistries({
      modules: [
        createIdentityModule({ requireArchivedEquipment: true, provideCeoReentry: true }),
        tenantModule,
        operational,
        createReviewCentreModule({ requireUnfinishedAssets: true, requireApprovalEffects: beside.length > 0 }),
        watched,
        probe,
        ...beside,
      ],
      process: "api",
      pool: pools.app,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: auth.platform,
      twoFactorKeys: config.twoFactorKeys,
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    });
    app = createApiApp({ config, logger, db: pools.app, auth, registries });
  });
  afterAll(async () => {
    await pools.end();
  });

  async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
    return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
  }

  async function user(companyId: string, role: Role, status: "active" | "deactivated" = "active"): Promise<Person> {
    const userId = uuid();
    await owner(
      `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at, deactivated_at)
       VALUES ($1, $2, $3, $4, now(), CASE WHEN $4 = 'deactivated' THEN now() END)`,
      [companyId, userId, `${role} person`, status],
    );
    await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
    return { companyId, userId, role };
  }

  async function company() {
    const companyId = uuid();
    await seedCompanies(pools.owner, companyId);
    return {
      companyId,
      ceo: await user(companyId, "ceo"),
      pm: await user(companyId, "pm"),
      otherPm: await user(companyId, "pm"),
      worker: await user(companyId, "worker"),
    };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  async function call(who: Person, method: Method, path: string, body?: object): Promise<Answer> {
    // The API asks Identity whether the token's session is still live.
    const sid = uuid();
    await owner(
      `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
       SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
      [sid, who.companyId, who.userId],
    );
    const token = await signPlatformToken(
      { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
      auth.platform,
    );
    // A path is under `/stock` unless it names equipment, Identity or the Review Centre.
    const full = /^\/(assets|auth|review-centre)(\/|\?|$)/.test(path) ? `/api/v1${path}` : `/api/v1/stock${path}`;
    const request = supertest(app)[method](full).set("Authorization", `Bearer ${token}`);
    return (await (body === undefined ? request : request.send(body))) as unknown as Answer;
  }

  /** Work in a unit of another module of the API, as `ledger_app`. */
  function inApiUnit<T>(who: Person, work: (uow: UnitOfWork) => Promise<T>): Promise<T> {
    const context = createExecutionContext({
      companyId: toCompanyId(who.companyId),
      actor: { kind: "user", userId: who.userId, role: who.role },
    });
    return outside.run(context, work);
  }

  function equipmentOnJob(who: Person, jobId: string) {
    const context = createExecutionContext({
      companyId: toCompanyId(who.companyId),
      actor: { kind: "user", userId: who.userId, role: who.role },
    });
    return outside.run(context, (uow) => outside.equipment.listForJob(uow, jobId));
  }

  /** `201 created`, `409 ID_IN_USE`, `200`. */
  const said = (answer: Answer) =>
    answer.body?.error?.code === undefined ? `${answer.status}` : `${answer.status} ${answer.body.error.code}`;

  async function ok(who: Person, method: Method, path: string, body?: object) {
    const answer = await call(who, method, path, body);
    expect([200, 201], `${method} ${path}: ${JSON.stringify(answer.body)}`).toContain(answer.status);
    return answer.body.data;
  }

  async function site(c: Company, pm: Person | null) {
    const clientId = uuid();
    const siteId = uuid();
    await owner("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'A', $3)", [
      c.companyId, clientId, c.ceo.userId,
    ]);
    await owner(
      `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
         address_postcode, address_country, site_type, created_by, assigned_pm_id)
       VALUES ($1,$2,$3,'D','S','C','P','GB','other',$4,$5)`,
      [c.companyId, siteId, clientId, c.ceo.userId, pm?.userId ?? null],
    );
    return { siteId, clientId };
  }

  const archiveSite = (c: Company, siteId: string) =>
    owner(
      `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $3
        WHERE company_id = $1 AND site_id = $2`,
      [c.companyId, siteId, c.ceo.userId],
    );

  async function job(c: Company, pm: Person) {
    const { siteId, clientId } = await site(c, pm);
    const jobId = uuid();
    await owner(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
       VALUES ($1,$2,$3,$4,'Clean',$5,'2026-03-01',$5)`,
      [c.companyId, jobId, clientId, siteId, pm.userId],
    );
    return jobId;
  }

  /** An approved usage, as the subscriber writes it. */
  async function usage(c: Company, itemId: string, locationId: string, quantity: string, jobId: string) {
    const movementId = uuid();
    const made = await seedUsageRecord(
      pools.owner,
      { companyId: c.companyId, jobId },
      { itemId, locationId, quantity },
    );
    await owner(
      `INSERT INTO inventory.stock_movements (company_id, movement_id, kind, stock_item_id, location_id, quantity,
         job_id, worker_id, submission_id, source_mutation_id)
       VALUES ($1,$2,'usage',$3,$4,$5,$6,$7,$8,$9)`,
      [c.companyId, movementId, itemId, locationId, `-${quantity}`, jobId, c.worker.userId, made.submissionId, made.recordId],
    );
    return movementId;
  }

  /** The approved record behind a row of an asset's history. */
  const usedAsset = (c: Company, assetId: string, jobId: string, durationMinutes: number) =>
    seedUsageRecord(pools.owner, { companyId: c.companyId, jobId }, { assetId, durationMinutes });

  async function depot(c: Company, name = "Depot") {
    return (await ok(c.ceo, "post", "/locations", { locationId: uuid(), type: "depot", name })).locationId as string;
  }

  async function item(c: Company, over: object = {}) {
    const body = { itemId: uuid(), name: "Bleach", category: "cleaning_chemicals", unit: "l", unitCost: "2.50", ...over };
    return (await ok(c.ceo, "post", "/items", body)).itemId as string;
  }

  const receive = (who: Person, itemId: string, locationId: string, quantity: string, over: object = {}) =>
    call(who, "post", "/replenishments", { movementId: uuid(), itemId, locationId, quantity, unitCost: "2.50", ...over });

  const level = async (c: Company, itemId: string, locationId: string) => {
    const [row] = await owner<{ q: string }>(
      `SELECT quantity_available AS q FROM inventory.stock_levels
        WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3`,
      [c.companyId, itemId, locationId],
    );
    return row?.q;
  };

  /** Levels that are not the sum of their movements: always none. */
  const wrongLevels = (c: Company) =>
    owner(
      `SELECT l.stock_item_id FROM inventory.stock_levels l
        WHERE l.company_id = $1 AND l.quantity_available IS DISTINCT FROM
          (SELECT coalesce(sum(m.quantity), 0) FROM inventory.stock_movements m
            WHERE m.company_id = l.company_id AND m.stock_item_id = l.stock_item_id AND m.location_id = l.location_id)`,
      [c.companyId],
    );

  /** The entries of committed units, in order. */
  const audit = async (c: Company, type?: string) =>
    written.audit
      .filter((entry) => entry.companyId === c.companyId && (type === undefined || entry.entryType === type))
      .map((entry) => ({
        source_object_id: entry.sourceObjectId,
        job_id: entry.jobId,
        external_reference: entry.externalReference,
        previous_value: entry.previousValue as any, // eslint-disable-line
        new_value: entry.newValue as any, // eslint-disable-line
        metadata: entry.metadata as any, // eslint-disable-line
      }));

  const events = async (c: Company) =>
    written.events
      .filter((event) => event.companyId === c.companyId)
      .map(({ eventType, payload }) => ({ event_type: eventType, payload }));

  /** What the module is given, noting what each committed unit appended and recorded. */
  function observing(real: ModuleDeps): ModuleDeps {
    // The authority port refuses any unit object but the platform's own.
    const originals = new WeakMap<UnitOfWork, UnitOfWork>();
    const authority = real.ports.get(userAuthorityPort);
    const wrapped: typeof authority = {
      check: (uow, userId, sessionId) => authority.check(originals.get(uow) ?? uow, userId, sessionId),
      lockAndConfirm: (uow, roles) => authority.lockAndConfirm(originals.get(uow) ?? uow, roles),
    };
    return {
      ...real,
      ports: {
        get: (token) => (token === (userAuthorityPort as unknown) ? wrapped : real.ports.get(token)) as never,
        find: (token) => real.ports.find(token),
      },
      async runInTransaction(context, work) {
        const unit: typeof written = { audit: [], events: [] };
        const { companyId } = context;
        opened += 1;
        const result = await real.runInTransaction(context, (uow) => {
          const seen: UnitOfWork = {
            ...uow,
            audit: {
              async append(entry) {
                const id = await uow.audit.append(entry);
                unit.audit.push({ ...entry, companyId });
                return id;
              },
            },
            events: {
              async record(event) {
                const id = await uow.events.record(event);
                unit.events.push({ ...event, companyId });
                return id;
              },
            },
          };
          originals.set(seen, uow);
          return work(seen);
        });
        written.audit.push(...unit.audit);
        written.events.push(...unit.events);
        return result;
      },
    };
  }

  /**
   * Holds `hold` as the owner and starts each work behind it, each seen to wait before the next, so
   * that they go on in that order. `meanwhile` is written by the holder while they wait.
   */
  async function behind(
    hold: Statement,
    works: readonly (() => Promise<Answer>)[],
    meanwhile: readonly Statement[] = [],
  ): Promise<string[]> {
    const waiting = async (holder: number, count: number) => {
      for (let tries = 0; tries < 300; tries += 1) {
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
    await pools.owner.inTransaction(async (client) => {
      const holder = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0] as { pid: number };
      await client.query(hold[0], hold[1] as unknown[]);
      for (const work of works) {
        outcomes.push(work().then(said));
        await waiting(holder.pid, outcomes.length);
      }
      for (const [sql, values] of meanwhile) await client.query(sql, values as unknown[]);
    });
    return Promise.all(outcomes);
  }

  return {
    owner, user, company, call, ok, said, site, archiveSite, job, usage, usedAsset, depot, item, receive, level,
    wrongLevels, audit, events, behind, equipmentOnJob, inApiUnit,
    closed: (jobId: string) => closings.filter((closing) => closing.jobId === jobId).map((closing) => closing.items),
    /** How many units the module has opened. */
    opened: () => opened,
  };
}

describe("the inventory test fixture", () => {
  it("gives a new id each time", () => {
    expect(uuid()).not.toBe(uuid());
  });
});
