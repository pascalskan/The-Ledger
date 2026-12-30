import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createExecutionContext,
  createLogger,
  createOutboxWorker,
  createTestPools,
  noProviderEmailTransport,
  toCompanyId,
  type OutboxWorker,
  type Registries,
  type TestPools,
} from "../../platform/testing/index";
import type { EventEnvelope, ModuleRegistration, UnitOfWork } from "../../platform";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { createReviewCentreModule } from "../review_centre";
import { tenantModule } from "../tenant";
import { inventoryFixture, uuid } from "./api-fixture.test";
import { seedUsageRecord } from "./seeded-records.test";
import { createInventoryModule, findUnappliedUsage, type EquipmentRecord, type Mutation } from "./index";

// Part 4a.4: approved usage, delivered by the real outbox worker as `ledger_worker`. A test module
// stands where Financial Normalization will record the two events (§9.1).

const f = inventoryFixture();
type Company = Awaited<ReturnType<typeof f.company>>;

const USED = "InventoryMutationCreated";
const EQUIPMENT = "EquipmentUsageRecorded";
/** What Inventory told the rest of the app, as another subscriber hears it. */
const heard: EventEnvelope[] = [];
const source: ModuleRegistration = {
  name: "finance_probe",
  producesEvents: [
    { type: USED, jobRequired: false },
    { type: EQUIPMENT, jobRequired: false },
  ],
  subscribers: () => [
    {
      name: "finance_probe.listen",
      eventTypes: ["StockLevelUpdated", "StockLowAlertTriggered"],
      tenantStatusPolicy: "any",
      handle: async (event) => void heard.push(event),
    },
  ],
};

/** What the subscribers wrote to the audit log. */
const audited: (Parameters<UnitOfWork["audit"]["append"]>[0] & { companyId: string })[] = [];
const inventory = createInventoryModule({ consumeUsage: true });
const watched: ModuleRegistration = {
  ...inventory,
  subscribers: (deps) =>
    inventory.subscribers!(deps).map((subscriber) => ({
      ...subscriber,
      handle: (event, uow) =>
        subscriber.handle(event, {
          ...uow,
          audit: {
            async append(entry) {
              const id = await uow.audit.append(entry);
              audited.push({ ...entry, companyId: event.companyId });
              return id;
            },
          },
        }),
    })),
};

let pools: TestPools;
let registries: Registries;
let worker: OutboxWorker;
const logged: string[] = [];
const logger = createLogger({ service: "worker", level: "error", destination: { write: (c: string) => void logged.push(c) } });

beforeAll(() => {
  pools = createTestPools();
  registries = buildRegistries({
    modules: [
      createIdentityModule({ provideCeoReentry: true }),
      tenantModule,
      operationalModule,
      createReviewCentreModule({ requireUnfinishedAssets: true, requireApprovalEffects: false }),
      watched,
      source,
    ],
    process: "worker",
    pool: pools.worker,
    logger,
    nodeEnv: "test",
    appOrigin: "http://localhost:5000",
    emailTransport: noProviderEmailTransport,
  });
  worker = createOutboxWorker({
    pool: pools.worker,
    runner: registries.runner,
    subscribers: registries.subscribers,
    settings: { maxAttempts: 1, baseBackoffMs: 20, pollIntervalMs: 20, batchSize: 10, staleLockMs: 300000 },
    logger,
  });
});
afterAll(async () => {
  await pools.end();
});

/** What a company's events are seeded from: a job left open, and things of its own. */
const seeds = new Map<string, { jobId: string; itemId: string; depot: string; assetId: string }>();
const seeded = new Set<string>();

/** The approved record an event names, which the movement and the history have a key to (Phase 5 §3.7). */
async function behind(c: Company, payload: object): Promise<void> {
  const { mutationId, equipmentRecordId } = payload as Partial<Mutation & EquipmentRecord>;
  const id = mutationId ?? equipmentRecordId;
  const of = seeds.get(c.companyId);
  if (id === undefined || of === undefined || seeded.has(id)) return;
  seeded.add(id);
  const line =
    mutationId === undefined
      ? { assetId: of.assetId, durationMinutes: 1 }
      : { itemId: of.itemId, locationId: of.depot, quantity: "1" };
  await seedUsageRecord(pools.owner, { companyId: c.companyId, jobId: of.jobId }, line, id);
}

/** As the approval will record it, in a unit of the company's CEO. */
async function record(c: Company, type: string, payload: object): Promise<string> {
  await behind(c, payload);
  const context = createExecutionContext({
    companyId: toCompanyId(c.companyId),
    actor: { kind: "user", userId: c.ceo.userId, role: "ceo" },
  });
  return registries.runner.forModule("finance_probe")(context, (uow) =>
    uow.events.record({ eventType: type, sourceObjectType: "record", sourceObjectId: randomUUID(), payload: { ...payload } }),
  );
}

async function drain(): Promise<void> {
  for (let cycle = 0; cycle < 500; cycle += 1) {
    if ((await worker.runOnce()).claimed === 0) return;
  }
  throw new Error("The events were not all handled");
}

/** Runs the worker until nothing waits. An event given up is named in an `ERROR` line. */
async function delivered(eventIds: readonly string[]): Promise<string[]> {
  await drain();
  return eventIds.map((eventId) => (logged.some((line) => line.includes(eventId)) ? "dead_lettered" : "delivered"));
}
const run = async (c: Company, type: string, payload: object) => (await delivered([await record(c, type, payload)]))[0];

/** A company with a job, a depot and an item with `stock` received there. */
async function world(stock = "10", over: object = {}) {
  const c = await f.company();
  const jobId = await f.job(c, c.pm);
  const depot = await f.depot(c);
  const itemId = await f.item(c, over);
  expect(f.said(await f.receive(c.ceo, itemId, depot, stock))).toBe("201");
  const assetId = (await f.ok(c.ceo, "post", "/assets", {
    assetId: uuid(), name: "Scrubber", type: "cleaning_machine", costModel: "per_hour", costRate: "4.5",
  })).assetId as string;
  seeds.set(c.companyId, { jobId: await f.job(c, c.pm), itemId, depot, assetId });
  const mutation = (quantity: string, changes: Partial<Mutation> = {}): Mutation => ({
    mutationId: uuid(), jobId, workerId: c.worker.userId, submissionId: uuid(), stockItemId: itemId, locationId: depot,
    quantity, ...changes,
  });
  const equipment = (changes: Partial<EquipmentRecord> = {}): EquipmentRecord => ({
    equipmentRecordId: uuid(), jobId, workerId: c.worker.userId, submissionId: uuid(), assetId, durationMinutes: 45,
    ...changes,
  });
  return { c, jobId, depot, itemId, assetId, mutation, equipment };
}

const movements = (c: Company) =>
  f.owner<{ quantity: string; recorded_by: string | null; source_mutation_id: string }>(
    "SELECT quantity, recorded_by, source_mutation_id FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'usage' ORDER BY quantity",
    [c.companyId],
  );
const usageRows = (c: Company) =>
  f.owner("SELECT equipment_record_id, asset_id, duration_minutes FROM inventory.asset_usage WHERE company_id = $1", [
    c.companyId,
  ]);
const recorded = (c: Company, type: string) =>
  heard
    .filter((event) => event.companyId === c.companyId && event.eventType === type)
    .map((event) => ({ job_id: event.jobId, payload: event.payload }));

describe("approved usage (UC4a-22, 23)", () => {
  it("moves the level once, however often it arrives, and keeps the asset's history", async () => {
    const { c, jobId, depot, itemId, mutation, equipment } = await world("10");
    const sent = mutation("2.5");
    const used = equipment();
    expect(await run(c, USED, sent)).toBe("delivered");
    expect(await run(c, EQUIPMENT, used)).toBe("delivered");
    expect(await run(c, USED, sent)).toBe("delivered");
    expect(await run(c, EQUIPMENT, used)).toBe("delivered");

    expect(await movements(c)).toEqual([{ quantity: "-2.500", recorded_by: null, source_mutation_id: sent.mutationId }]);
    expect(await f.level(c, itemId, depot)).toBe("7.500");
    expect(await usageRows(c)).toEqual([
      { equipment_record_id: used.equipmentRecordId, asset_id: used.assetId, duration_minutes: "45" },
    ]);
    const levels = recorded(c, "StockLevelUpdated");
    expect(levels.filter((one) => one.payload.kind === "usage")).toEqual([
      { job_id: jobId, payload: expect.objectContaining({ kind: "usage", quantity: "-2.500", level: "7.500" }) },
    ]);
  });

  it("applies what a person could not: a discontinued item, closed places and a finished job, below zero", async () => {
    const { c, jobId, depot, itemId, mutation } = await world("1");
    await f.owner(
      `UPDATE inventory.stock_items SET status = 'discontinued', discontinued_at = now(), discontinued_by = $2
        WHERE company_id = $1`,
      [c.companyId, c.ceo.userId],
    );
    await f.owner(
      `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2
        WHERE company_id = $1 AND job_id = $3`,
      [c.companyId, c.ceo.userId, jobId],
    );
    const spare = await f.ok(c.ceo, "post", "/locations", { locationId: uuid(), type: "depot", name: "Spare" });
    await f.owner("UPDATE inventory.stock_locations SET status = 'inactive' WHERE location_id = $1", [spare.locationId]);
    expect(await run(c, USED, mutation("3"))).toBe("delivered");
    expect(await run(c, USED, mutation("1", { locationId: spare.locationId }))).toBe("delivered");
    expect(await f.level(c, itemId, depot)).toBe("-2.000");
    expect(await f.level(c, itemId, spare.locationId)).toBe("-1.000");
    expect(await f.wrongLevels(c)).toEqual([]);
    const alerts = recorded(c, "StockLowAlertTriggered");
    expect(alerts.map((one) => [one.job_id, one.payload.reason, one.payload.level]).sort((a, b) => (`${a[2]}` > `${b[2]}` ? -1 : 1))).toEqual([
      [jobId, "negative", "-2.000"],
      [jobId, "negative", "-1.000"],
    ]);
    const entry = (before: string, after: string) => ({
      entryType: "stock_low_alert_triggered",
      jobId,
      externalReference: jobId,
      previousValue: { level: before },
      newValue: expect.objectContaining({ level: after }),
      metadata: expect.objectContaining({ reason: "negative" }),
    });
    const alerted = audited.filter((one) => one.companyId === c.companyId);
    expect(alerted).toEqual([expect.objectContaining(entry("1.000", "-2.000")), expect.objectContaining(entry("0.000", "-1.000"))]);
  });

  it("alerts once as usage takes a level under its threshold", async () => {
    const { c, mutation } = await world("10", { reorderThreshold: 5 });
    for (const quantity of ["5", "1", "1"]) expect(await run(c, USED, mutation(quantity))).toBe("delivered");
    expect(recorded(c, "StockLowAlertTriggered").map((one) => one.payload.reason)).toEqual(["below_threshold"]);
  });

  it("applies what was approved before the company was suspended", async () => {
    const { c, depot, itemId, mutation, equipment } = await world("10");
    const ids = [await record(c, USED, mutation("1")), await record(c, EQUIPMENT, equipment())];
    await f.owner("UPDATE tenant.companies SET status = 'suspended', status_changed_at = now(), lifecycle_version = lifecycle_version + 1 WHERE company_id = $1", [c.companyId]);
    expect(await delivered(ids)).toEqual(["delivered", "delivered"]);
    expect(await f.level(c, itemId, depot)).toBe("9.000");
    expect(await usageRows(c)).toHaveLength(1);
  });

  it("dead-letters what it cannot apply, with the count unchanged", async () => {
    const { c, depot, itemId, mutation, equipment } = await world("10");
    const other = await world("10");
    const sent = mutation("2");
    const used = equipment();
    expect(await run(c, USED, sent)).toBe("delivered");
    expect(await run(c, EQUIPMENT, used)).toBe("delivered");
    const before = logged.length;
    const bad: [string, object][] = [
      // The same id with other content.
      [USED, { ...sent, quantity: "3" }],
      [USED, { ...sent, submissionId: uuid() }],
      [EQUIPMENT, { ...used, durationMinutes: 46 }],
      // Usage is somebody's: only a direct cost has no worker, and it moves no stock (D-48).
      [USED, { ...mutation("1"), workerId: null }],
      [EQUIPMENT, { ...equipment(), workerId: null }],
      // Not the payload.
      [EQUIPMENT, { ...equipment(), costRate: "4.5" }],
      [USED, mutation("0")],
      [USED, mutation("-1")],
      [USED, mutation("1.0001")],
      [USED, mutation("1000000000")],
      [USED, { ...mutation("1"), unitCost: "2.50" }],
      [EQUIPMENT, equipment({ durationMinutes: 0 })],
      [EQUIPMENT, equipment({ durationMinutes: 1.5 })],
      // Another company's, or nobody's.
      [USED, mutation("1", { stockItemId: other.itemId })],
      [USED, mutation("1", { locationId: other.depot })],
      [USED, mutation("1", { jobId: other.jobId })],
      [USED, mutation("1", { workerId: other.c.worker.userId })],
      [USED, mutation("1", { stockItemId: uuid() })],
      [EQUIPMENT, equipment({ assetId: other.assetId })],
    ];
    for (const [type, payload] of bad) {
      expect([payload, await run(c, type, payload)]).toEqual([payload, "dead_lettered"]);
    }
    expect(logged.length).toBeGreaterThan(before);
    expect(await f.level(c, itemId, depot)).toBe("8.000");
    expect(await movements(c)).toHaveLength(1);
    expect(await usageRows(c)).toHaveLength(1);
    expect(await f.wrongLevels(c)).toEqual([]);
  });
});

describe("usage never applied (F4a-5)", () => {
  it("answers exactly the records with no row or another one, in this company", async () => {
    const { c, mutation, equipment } = await world("10");
    const theirs = await world("10");
    const [applied, altered, missing] = [mutation("1"), mutation("2"), mutation("3")];
    const [kept, changed, never] = [equipment(), equipment(), equipment()];
    for (const one of [applied, altered]) expect(await run(c, USED, one)).toBe("delivered");
    for (const one of [kept, changed]) expect(await run(c, EQUIPMENT, one)).toBe("delivered");
    const elsewhere = theirs.mutation("1");
    expect(await run(theirs.c, USED, elsewhere)).toBe("delivered");

    const ask = (who: Company, mutations: Mutation[], equipmentRecords: EquipmentRecord[]) =>
      registries.runner.forModule("finance_probe")(
        createExecutionContext({
          companyId: toCompanyId(who.companyId),
          actor: { kind: "user", userId: who.ceo.userId, role: "ceo" },
        }),
        (uow) => findUnappliedUsage(uow, { mutations, equipmentRecords }),
      );
    const found = await ask(
      c,
      [{ ...applied, quantity: "1.0" }, { ...altered, quantity: "2.001" }, missing, elsewhere],
      [kept, { ...changed, durationMinutes: 46 }, never],
    );
    expect(found).toEqual({
      mutationIds: [altered.mutationId, missing.mutationId, elsewhere.mutationId],
      equipmentRecordIds: [changed.equipmentRecordId, never.equipmentRecordId],
    });
    // The same from the API's pool, where Phase 5's check runs.
    expect(
      await f.inApiUnit(c.ceo, (uow) =>
        findUnappliedUsage(uow, { mutations: [applied, missing], equipmentRecords: [kept, never] }),
      ),
    ).toEqual({ mutationIds: [missing.mutationId], equipmentRecordIds: [never.equipmentRecordId] });
    expect(await ask(c, [], [])).toEqual({ mutationIds: [], equipmentRecordIds: [] });
    const many = <T>(make: () => T) => Array.from({ length: 201 }, make);
    const tooMany = { code: "VALIDATION_ERROR", details: { ids: ["Ask about at most 200 records at once."] } };
    await expect(ask(c, many(() => missing), [])).rejects.toMatchObject(tooMany);
    await expect(ask(c, [], many(() => never))).rejects.toMatchObject(tooMany);
  });
});

describe("the wiring", () => {
  it("subscribes to nothing until it is told to", () => {
    expect(createInventoryModule().subscribers).toBeUndefined();
    expect(createInventoryModule({ consumeUsage: true }).subscribers).toBeDefined();
  });
});
