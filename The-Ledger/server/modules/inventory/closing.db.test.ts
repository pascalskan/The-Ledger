import { describe, expect, it } from "vitest";
import { inventoryFixture, uuid, type Person } from "./api-fixture.test";
import { rolesFor } from "./domain/access-policy";

// The points of the closing review of the phase: the one switch, the names and totals answered, the
// order of the histories, two sentences and two crossing transfers.

const f = inventoryFixture();

const get = (who: Person, path: string) => f.call(who, "get", path);
const post = (who: Person, path: string, body?: object) => f.call(who, "post", path, body);
const data = async (who: Person, path: string) => (await f.ok(who, "get", path)) as any; // eslint-disable-line

async function world() {
  const c = await f.company();
  const depotId = await f.depot(c);
  const place = async (body: object) => (await f.ok(c.ceo, "post", "/locations", { locationId: uuid(), ...body })).locationId as string;
  const otherStore = await place({ type: "site", name: "Theirs", siteId: (await f.site(c, c.otherPm)).siteId });
  const van = await place({ type: "vehicle", name: "Van", holderWorkerId: c.worker.userId });
  return { c, depotId, otherStore, van, itemId: await f.item(c) };
}
type World = Awaited<ReturnType<typeof world>>;

const writeOff = (who: Person, w: World, locationId: string) =>
  post(who, "/write-offs", { movementId: uuid(), itemId: w.itemId, locationId, quantity: "1", reason: "Spilt" });
const move = (w: World, itemId: string, fromLocationId: string, toLocationId: string, transferId: string) =>
  post(w.c.ceo, "/transfers", { transferId, itemId, fromLocationId, toLocationId, quantity: "1" });

describe("a manager allowed to write off by the policy", () => {
  it("is still held to the stores open to them for goods", async () => {
    const w = await world();
    await f.receive(w.c.ceo, w.itemId, w.otherStore, "5");
    await f.receive(w.c.ceo, w.itemId, w.depotId, "5");
    expect(f.said(await writeOff(w.c.pm, w, w.depotId))).toBe("403 FORBIDDEN");
    const writers = rolesFor("writeOff") as string[];
    writers.push("pm");
    try {
      expect(f.said(await writeOff(w.c.pm, w, w.otherStore))).toBe("403 FORBIDDEN");
      expect(await f.level(w.c, w.itemId, w.otherStore)).toBe("5.000");
      expect(f.said(await writeOff(w.c.pm, w, w.depotId))).toBe("201");
    } finally {
      writers.pop();
    }
  });
});

describe("what is answered beside an id", () => {
  it("is an item's total at every place, and the names of items and places", async () => {
    const w = await world();
    expect((await data(w.c.pm, `/items/${w.itemId}`)).totalQuantity).toBe("0.000");
    await f.receive(w.c.ceo, w.itemId, w.depotId, "5");
    await f.receive(w.c.ceo, w.itemId, w.otherStore, "2.5");
    const bare = await f.item(w.c, { name: "Cloths" });
    const listed = (await data(w.c.pm, "/items")) as { itemId: string; totalQuantity: string }[];
    expect(new Map(listed.map((row) => [row.itemId, row.totalQuantity]))).toEqual(
      new Map([[w.itemId, "7.500"], [bare, "0.000"]]),
    );
    expect((await data(w.c.pm, `/movements?locationId=${w.otherStore}`))[0]).toMatchObject({
      itemName: "Bleach", unit: "l", locationName: "Theirs",
    });

    const assetId = uuid();
    const made = await f.ok(w.c.ceo, "post", "/assets", {
      assetId, name: "Saw", type: "security_equipment", costModel: "per_hour", costRate: "4", locationId: w.depotId,
    });
    expect(made.locationName).toBe("Depot");
    const asked = await f.ok(w.c.pm, "post", "/assets/requests", {
      requestId: uuid(), kind: "new_asset", name: "Vac", type: "cleaning_machine", costModel: "per_use",
      costRate: "1", locationId: w.depotId,
    });
    expect(asked.locationName).toBe("Depot");
    const rate = await f.ok(w.c.pm, "post", "/assets/requests", {
      requestId: uuid(), kind: "rate", assetId, costModel: "per_hour", costRate: "5", againstRateId: made.rate.id,
    });
    expect(rate.locationName).toBeNull();
  });
});

describe("the order of a history", () => {
  it("is newest first, page after page, and a queue of waiting requests oldest first", async () => {
    const w = await world();
    const assetId = uuid();
    await f.ok(w.c.ceo, "post", "/assets", {
      assetId, name: "Saw", type: "security_equipment", costModel: "per_hour", costRate: "4",
    });
    const assignments: string[] = [];
    const repairs: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const assignmentId = uuid();
      await f.ok(w.c.ceo, "post", `/assets/${assetId}/assignments`, {
        assignmentId, targetType: "worker", workerId: w.c.worker.userId,
      });
      assignments.push(assignmentId);
      const maintenanceId = uuid();
      await f.ok(w.c.ceo, "post", `/assets/${assetId}/maintenance`, { maintenanceId });
      await f.ok(w.c.ceo, "post", `/assets/${assetId}/maintenance/${maintenanceId}/complete`);
      repairs.push(maintenanceId);
    }
    const jobId = await f.job(w.c, w.c.pm);
    const uses: string[] = [];
    for (const minutes of [10, 20]) {
      // The history names an approved record, by a key (Phase 5 §3.7).
      const { recordId, submissionId } = await f.usedAsset(w.c, assetId, jobId, minutes);
      await f.owner(
        `INSERT INTO inventory.asset_usage (company_id, equipment_record_id, asset_id, job_id, worker_id, submission_id,
           duration_minutes, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::int, now() - make_interval(mins => 100 - $7::int))`,
        [w.c.companyId, recordId, assetId, jobId, w.c.worker.userId, submissionId, minutes],
      );
      uses.push(recordId);
    }
    const asks: string[] = [];
    for (const name of ["First", "Second", "Third"]) {
      const requestId = uuid();
      await f.ok(w.c.pm, "post", "/assets/requests", {
        requestId, kind: "new_asset", name, type: "cleaning_machine", costModel: "per_use", costRate: "1",
      });
      asks.push(requestId);
    }
    await f.receive(w.c.ceo, w.itemId, w.depotId, "5");
    await f.receive(w.c.ceo, w.itemId, w.van, "5");
    const writeOffs: string[] = [];
    for (const locationId of [w.depotId, w.van]) {
      const requestId = uuid();
      await f.ok(w.c.pm, "post", "/write-off-requests", {
        requestId, itemId: w.itemId, locationId, quantity: "1", reason: "Spilt",
      });
      writeOffs.push(requestId);
    }

    /** Every id, a page of one at a time, so that each cursor is followed. */
    const walk = async (path: string, key: string) => {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const join = path.includes("?") ? "&" : "?";
        const res = await get(w.c.ceo, `${path}${join}limit=1${cursor === null ? "" : `&cursor=${cursor}`}`);
        ids.push(...res.body.data.map((row: Record<string, string>) => row[key]!));
        cursor = (res.body as any).pagination.nextCursor; // eslint-disable-line
      } while (cursor !== null);
      return ids;
    };
    const newest = (ids: string[]) => [...ids].reverse();
    expect(await walk(`/assets/${assetId}/assignments`, "assignmentId")).toEqual(newest(assignments));
    expect(await walk(`/assets/${assetId}/maintenance`, "maintenanceId")).toEqual(newest(repairs));
    expect(await walk(`/assets/${assetId}/usage`, "equipmentRecordId")).toEqual(newest(uses));
    expect(await walk("/assets/requests", "requestId")).toEqual(newest(asks));
    expect(await walk("/assets/requests?status=pending", "requestId")).toEqual(asks);
    expect(await walk("/write-off-requests", "requestId")).toEqual(newest(writeOffs));
    expect(await walk("/write-off-requests?status=pending", "requestId")).toEqual(writeOffs);
  });
});

describe("a sentence that would mislead", () => {
  it("says of a level below zero what closing the location needs", async () => {
    const w = await world();
    await f.usage(w.c, w.itemId, w.van, "1", await f.job(w.c, w.c.pm));
    const res = await post(w.c.ceo, `/locations/${w.van}/deactivate`);
    expect([f.said(res), res.body.error.message]).toEqual([
      "409 LOCATION_HOLDS_STOCK", "A level here is below zero. Bring it back to zero before closing this location.",
    ]);
  });

  it("tells the CEO to decline an outdated request, and the manager to ask again", async () => {
    const w = await world();
    const assetId = uuid();
    const made = await f.ok(w.c.ceo, "post", "/assets", {
      assetId, name: "Saw", type: "security_equipment", costModel: "per_hour", costRate: "4",
    });
    const ask = () => ({
      requestId: uuid(), kind: "rate", assetId, costModel: "per_hour", costRate: "5", againstRateId: made.rate.id,
    });
    const waiting = ask();
    await f.ok(w.c.pm, "post", "/assets/requests", waiting);
    await f.ok(w.c.ceo, "post", `/assets/${assetId}/rate`, { costModel: "per_hour", costRate: "6" });
    const approval = await post(w.c.ceo, `/assets/requests/${waiting.requestId}/approve`);
    expect([f.said(approval), approval.body.error.message]).toEqual([
      "409 RATE_CHANGED", "The figure has changed since this was asked. Decline this request.",
    ]);
    const late = await post(w.c.pm, "/assets/requests", ask());
    expect([f.said(late), late.body.error.message]).toEqual([
      "409 RATE_CHANGED", "The figure has changed since you looked. Ask again.",
    ]);
  });
});

describe("two transfers of one id that cross", () => {
  it("make one movement and tell the other that the id is in use", async () => {
    const w = await world();
    const other = await f.item(w.c, { name: "Cloths" });
    for (const itemId of [w.itemId, other]) {
      await f.receive(w.c.ceo, itemId, w.depotId, "5");
      await f.receive(w.c.ceo, itemId, w.van, "5");
    }
    // Two items, so that the item lock orders nothing between them.
    const transferId = uuid();
    const outcomes = await f.behind(
      ["SELECT 1 FROM inventory.stock_locations WHERE location_id = ANY($1::uuid[]) FOR UPDATE", [[w.depotId, w.van]]],
      [
        () => move(w, w.itemId, w.depotId, w.van, transferId),
        () => move(w, other, w.van, w.depotId, transferId),
      ],
    );
    expect(outcomes.sort()).toEqual(["201", "409 ID_IN_USE"]);
    expect(await f.wrongLevels(w.c)).toEqual([]);
  });
});
