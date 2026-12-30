import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError, bind, type ModuleRegistration, type UnitOfWork } from "../../platform";
import {
  createExecutionContext,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  toCompanyId,
  type TestPools,
} from "../../platform/testing/index";
import { approvalEffectsPort, ApprovalRefused, type ApprovalEffects } from "../review_centre";
import { inventoryFixture, uuid, type Person } from "./api-fixture.test";
import { createUsageCatalogueProvider } from "./dependencies";
import { priceUsage, type PricedUsage, type UsageToPrice } from "./index";

// Part 4a.3 from end to end: the Review Centre asking Inventory's own catalogue, and an approval whose
// port prices the lines with `priceUsage`, as Financial Normalization must (§1.5, §4.6).

const priced = new Map<string, PricedUsage>();
const record = (recordType: string) => ({ recordType, recordId: uuid() });

const effects = {
  async reportApproved(uow: UnitOfWork, input: Parameters<ApprovalEffects["reportApproved"]>[1]) {
    let answer: PricedUsage;
    try {
      answer = await priceUsage(uow, {
        jobId: input.jobId,
        workerId: input.workerId,
        stock: input.stockLines,
        assets: input.equipmentLines,
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "LOCATION_NOT_AVAILABLE") throw error;
      throw new ApprovalRefused("LOCATION_NOT_AVAILABLE", (error.details as { lineNos: number[] }).lineNos);
    }
    priced.set(input.submissionId, answer);
    return {
      records: [
        ...input.stockLines.map(() => record("inventory_mutation")),
        ...input.equipmentLines.map(() => record("equipment_usage_record")),
      ],
      applied: {
        stockLines: answer.stock.map(({ unit: _unit, ...line }) => line),
        equipmentLines: answer.assets,
      },
    };
  },
} as unknown as ApprovalEffects;

const finance: ModuleRegistration = {
  name: "financial_normalization",
  providesPorts: [bind(approvalEffectsPort, () => effects)],
};

const f = inventoryFixture([finance]);
let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** A depot, the worker's van, another PM's store, and W's job on the PM's own site. */
async function world() {
  const c = await f.company();
  const jobId = await f.job(c, c.pm);
  const [job] = await f.owner<{ site_id: string }>("SELECT site_id FROM operational.jobs WHERE job_id = $1", [jobId]);
  for (const status of ["scheduled", "active"]) {
    await f.owner("UPDATE operational.jobs SET status = $2, updated_at = now() WHERE job_id = $1", [jobId, status]);
  }
  const depot = await f.depot(c);
  const place = async (body: object) => (await f.ok(c.ceo, "post", "/locations", { locationId: uuid(), ...body })).locationId as string;
  const van = await place({ type: "vehicle", name: "Van", holderWorkerId: c.worker.userId });
  const ownStore = await place({ type: "site", name: "Ours", siteId: job!.site_id });
  const otherStore = await place({ type: "site", name: "Theirs", siteId: (await f.site(c, c.otherPm)).siteId });
  const item = await f.item(c, { unitCost: "2.50" });
  const assetId = uuid();
  await f.ok(c.ceo, "post", "/assets", { assetId, name: "Saw", type: "security_equipment", costModel: "per_hour", costRate: "4.00" });

  const assignmentId = uuid();
  const shiftId = uuid();
  await f.owner("INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1,$2,'employee',$3)", [
    c.companyId, c.worker.userId, c.ceo.userId,
  ]);
  await f.owner(
    `INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by, set_at)
     VALUES ($1, gen_random_uuid(), $2, 10, 'GBP', $3, now() - interval '30 days')`,
    [c.companyId, c.worker.userId, c.ceo.userId],
  );
  await f.owner(
    `INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by, assigned_at)
     VALUES ($1,$2,$3,$4,$5, now() - interval '30 days')`,
    [c.companyId, assignmentId, jobId, c.worker.userId, c.pm.userId],
  );
  await f.owner("INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1,$2)", [c.companyId, shiftId]);
  await f.owner(
    `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at,
       break_minutes, offline_queued, recorded_by, end_received_at)
     VALUES ($1,$2,$3,$4,$5,'ended', now() - interval '3 hours', now() - interval '2 hours', 0, false, $5, now())`,
    [c.companyId, shiftId, assignmentId, jobId, c.worker.userId],
  );
  return { c, jobId, depot, van, ownStore, otherStore, item, assetId, shiftId };
}
type World = Awaited<ReturnType<typeof world>>;

const report = (w: World, items: readonly string[], assets: readonly string[]) => ({
  submissionId: uuid(),
  shiftId: w.shiftId,
  workSummary: "Cleaned",
  stockLines: items.map((stockItemId) => ({ stockItemId, quantity: "1" })),
  equipmentLines: assets.map((assetId) => ({ assetId, durationMinutes: 30 })),
  observations: [],
  photos: [],
  offlineQueued: false,
});
const send = (w: World, body: object) => f.call(w.c.worker, "post", "/review-centre/me/reports", body);

async function sent(w: World, items: readonly string[], assets: readonly string[] = []) {
  const body = report(w, items, assets);
  const res = await send(w, body);
  expect([res.status, res.body.error]).toEqual([201, undefined]);
  return body.submissionId;
}
async function opened(who: Person, id: string) {
  return f.ok(who, "post", `/review-centre/reports/${id}/open`);
}
async function approve(who: Person, id: string, stockLocations?: readonly string[]) {
  const { reviewToken } = await opened(who, id);
  return f.call(who, "post", `/review-centre/reports/${id}/approve`, {
    reviewToken,
    ...(stockLocations && { stockLocations: stockLocations.map((locationId, i) => ({ lineNo: i + 1, locationId })) }),
  });
}

describe("a report against the real catalogue", () => {
  it("takes anything known, in use or not and in either case of letters, and refuses an unknown id", async () => {
    const w = await world();
    await f.ok(w.c.ceo, "post", `/items/${w.item}/discontinue`);
    await f.ok(w.c.ceo, "post", `/assets/${w.assetId}/retire`);
    const unknown = await send(w, report(w, [uuid()], []));
    expect([unknown.status, unknown.body.error.code]).toEqual([422, "USAGE_NOT_AVAILABLE"]);
    const theirs = await world();
    const foreign = await send(w, report(w, [], [theirs.assetId]));
    expect([foreign.status, foreign.body.error.code]).toEqual([422, "USAGE_NOT_AVAILABLE"]);
    const id = await sent(w, [w.item.toUpperCase()], [w.assetId.toUpperCase()]);
    const detail = await opened(w.c.ceo, id);
    expect(detail.flags.map((flag: { code: string }) => flag.code)).toEqual(
      expect.arrayContaining(["item_discontinued", "asset_retired", "asset_not_assigned"]),
    );
  });

  it("suggests the job's store, then the worker's van, then the default depot, and prices what it suggested", async () => {
    const w = await world();
    const id = await sent(w, [w.item], [w.assetId]);
    const suggested = async () => (await opened(w.c.pm, id)).stockLines[0].suggestedLocation.locationId;
    expect(await suggested()).toBe(w.depot);
    await f.receive(w.c.ceo, w.item, w.van, "5");
    expect(await suggested()).toBe(w.van);
    await f.receive(w.c.ceo, w.item, w.ownStore, "5");
    expect(await suggested()).toBe(w.ownStore);
    const res = await approve(w.c.pm, id);
    expect([res.status, res.body.data.applied]).toEqual([
      200,
      {
        stockLines: [{ lineNo: 1, locationId: w.ownStore, locationName: "Ours", unitCost: "2.5000", currency: "GBP" }],
        equipmentLines: [{ lineNo: 1, costModel: "per_hour", costRate: "4.00", currency: "GBP" }],
      },
    ]);
    expect(priced.get(id)!.stock[0]!.unit).toBe("l");
  });
});

describe("a place named by hand", () => {
  it("is refused to a PM for another manager's store and, when no such place, for everyone, naming every line", async () => {
    const w = await world();
    const id = await sent(w, [w.item, w.item, w.item]);
    const closed = await approve(w.c.pm, id, [w.otherStore, w.depot, w.otherStore]);
    expect([closed.status, closed.body.error.code, closed.body.error.details]).toEqual([
      422, "LOCATION_NOT_ALLOWED", { lineNos: [1, 3] },
    ]);
    const nowhere = await approve(w.c.pm, id, [uuid(), w.depot, (await world()).depot]);
    expect([nowhere.status, nowhere.body.error.code, nowhere.body.error.details]).toEqual([
      422, "LOCATION_NOT_AVAILABLE", { lineNos: [1, 3] },
    ]);
    const [row] = await f.owner<{ status: string }>("SELECT status FROM review.submissions WHERE submission_id = $1", [id]);
    expect(row!.status).toBe("pending_review");
    expect((await approve(w.c.ceo, id, [w.otherStore, w.van, w.depot])).status).toBe(200);
    expect(priced.get(id)!.stock.map((line) => line.locationId)).toEqual([w.otherStore, w.van, w.depot]);
  });

  it("may be the job's own site store, whoever manages the site, as may the automatic choice", async () => {
    // A shift has one report, so each approval has a company of its own.
    for (const named of [false, true]) {
      const w = await world();
      await f.owner(
        `UPDATE operational.sites SET assigned_pm_id = $2, updated_at = now()
          WHERE site_id = (SELECT site_id FROM operational.jobs WHERE job_id = $1)`,
        [w.jobId, w.c.otherPm.userId],
      );
      await f.receive(w.c.ceo, w.item, w.ownStore, "5");
      const res = await approve(w.c.pm, await sent(w, [w.item]), named ? [w.ownStore] : undefined);
      expect([res.status, res.body.data.applied.stockLines[0].locationId]).toEqual([200, w.ownStore]);
    }
  });
});

const inUnit = <T>(context: ReturnType<typeof createSystemContext>, work: (uow: UnitOfWork) => Promise<T>) =>
  createUnitOfWorkRunner({ pool: pools.app }).run("inventory", context, work);

const person = (w: World, role: "ceo" | "pm" | "worker", userId: string) =>
  createExecutionContext({ companyId: toCompanyId(w.c.companyId), actor: { kind: "user", userId, role } });

/** Everyone who is no CEO or PM in person. */
const nobody = (w: World) => [
  person(w, "worker", w.c.worker.userId),
  createSystemContext(w.c.companyId, "test"),
  createExecutionContext({
    companyId: toCompanyId(w.c.companyId),
    actor: { kind: "system", component: "test" },
    causation: { eventId: uuid(), humanActorId: w.c.ceo.userId },
  }),
];

describe("priceUsage and judgeNamedLocations", () => {
  it("are a CEO's or a PM's in person: refused to a worker, the system and a subscriber", async () => {
    const w = await world();
    const query: UsageToPrice = {
      jobId: w.jobId, workerId: w.c.worker.userId, stock: [{ lineNo: 1, stockItemId: w.item }], assets: [],
    };
    const answer = await inUnit(person(w, "ceo", w.c.ceo.userId), (uow) => priceUsage(uow, query));
    expect(answer.stock).toEqual([
      { lineNo: 1, locationId: w.depot, locationName: "Depot", unit: "l", unitCost: "2.5000", currency: "GBP" },
    ]);
    const catalogue = createUsageCatalogueProvider();
    const named = {
      jobId: w.jobId,
      actor: { userId: w.c.pm.userId, role: "pm" as const },
      lines: [{ lineNo: 1, locationId: w.otherStore }],
    };
    for (const context of nobody(w)) {
      await expect(inUnit(context, (uow) => priceUsage(uow, query))).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(inUnit(context, (uow) => catalogue.judgeNamedLocations(uow, named))).rejects.toMatchObject({
        name: "ForbiddenError",
      });
    }
  });
});

describe("an archived site's store and an inactive place", () => {
  it("are passed over by the automatic choice and refused as an override", async () => {
    const w = await world();
    await f.receive(w.c.ceo, w.item, w.ownStore, "5");
    await f.receive(w.c.ceo, w.item, w.van, "5");
    const price = (locationId?: string) =>
      inUnit(person(w, "ceo", w.c.ceo.userId), (uow) =>
        priceUsage(uow, {
          jobId: w.jobId, workerId: w.c.worker.userId,
          stock: [{ lineNo: 1, stockItemId: w.item, locationId }], assets: [],
        }),
      );
    const drawn = async () => (await price()).stock[0]!.locationId;
    const refused = { code: "LOCATION_NOT_AVAILABLE", details: { lineNos: [1] } };
    expect(await drawn()).toBe(w.ownStore);

    await f.owner(
      `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2, updated_at = now()
        WHERE site_id = (SELECT site_id FROM operational.jobs WHERE job_id = $1)`,
      [w.jobId, w.c.ceo.userId],
    );
    expect(await drawn()).toBe(w.van);
    await expect(price(w.ownStore)).rejects.toMatchObject(refused);

    await f.owner("UPDATE inventory.stock_locations SET status = 'inactive' WHERE location_id = $1", [w.van]);
    expect(await drawn()).toBe(w.depot);
    await expect(price(w.van)).rejects.toMatchObject(refused);
  });
});

describe("how equipment stood to the shift", () => {
  it("counts what is open now or overlapped it, and to another target only what is open now", async () => {
    const w = await world();
    const elsewhere = await f.job(w.c, w.c.otherPm);
    const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000);
    const asset = async (target: { job?: string; worker?: string }, endedHoursAgo: number | null, begunHoursAgo = 100) => {
      const assetId = uuid();
      await f.ok(w.c.ceo, "post", "/assets", {
        assetId, name: "Drill", type: "security_equipment", costModel: "per_use", costRate: "1.00",
      });
      await pools.owner.inTransaction(async (client) => {
        await client.query(
          `INSERT INTO inventory.asset_assignments (company_id, assignment_id, asset_id, target_type, job_id, worker_id,
             assigned_by, assigned_at, ended_at, ended_by, end_reason)
           VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8::timestamptz,
             CASE WHEN $8::timestamptz IS NOT NULL THEN $6::uuid END, CASE WHEN $8::timestamptz IS NOT NULL THEN 'returned' END)`,
          [
            w.c.companyId, assetId, target.job === undefined ? "worker" : "job", target.job ?? null,
            target.worker ?? null, w.c.ceo.userId, at(begunHoursAgo), endedHoursAgo === null ? null : at(endedHoursAgo),
          ],
        );
        if (endedHoursAgo === null) {
          await client.query("UPDATE inventory.assets SET status = 'assigned' WHERE asset_id = $1", [assetId]);
        }
      });
      return assetId;
    };
    const assetIds = [
      await asset({ worker: w.c.worker.userId }, 2.5),
      await asset({ worker: w.c.worker.userId }, 4),
      await asset({ job: elsewhere }, null),
      await asset({ job: elsewhere }, 2.5),
      // Begun after the shift and since ended.
      await asset({ worker: w.c.worker.userId }, 1, 1.5),
    ];
    const described = await inUnit(person(w, "pm", w.c.pm.userId), (uow) =>
      createUsageCatalogueProvider().describeUsage(uow, {
        jobId: w.jobId, workerId: w.c.worker.userId, from: at(3), to: at(2), stockItemIds: [], assetIds,
      }),
    );
    const standing = new Map(described.assets.map((one) => [one.id, one.assignment]));
    expect(assetIds.map((id) => standing.get(id))).toEqual(["here", "none", "elsewhere", "none", "none"]);
  });
});
