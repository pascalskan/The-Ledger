import { describe, expect, it } from "vitest";
import { inventoryFixture, uuid, type Person } from "./api-fixture.test";

// Part 4a.1 over HTTP: each use case, its refusals in their order, and the races that concern stock.

const f = inventoryFixture();
type Company = Awaited<ReturnType<typeof f.company>>;

/** A company with a depot and one item. */
async function world() {
  const c = await f.company();
  const depotId = await f.depot(c);
  const itemId = await f.item(c);
  return { ...c, depotId, itemId };
}
type World = Awaited<ReturnType<typeof world>>;

const van = (w: Company, over: object = {}) =>
  f.ok(w.ceo, "post", "/locations", { locationId: uuid(), type: "vehicle", name: "Van", ...over }).then(
    (data) => data.locationId as string,
  );
const store = (w: Company, who: Person, siteId: string, locationId = uuid()) =>
  f.call(who, "post", "/locations", { locationId, type: "site", name: "Store", siteId });
const stock = (w: World, locationId: string, quantity: string) =>
  f.receive(w.ceo, w.itemId, locationId, quantity).then((answer) => expect(f.said(answer)).toBe("201"));
const move = (w: World, who: Person, fromLocationId: string, toLocationId: string, quantity: string, over: object = {}) =>
  f.call(who, "post", "/transfers", {
    transferId: uuid(), itemId: w.itemId, fromLocationId, toLocationId, quantity, ...over,
  });
const off = (w: World, locationId: string, quantity: string, over: object = {}) =>
  f.call(w.ceo, "post", "/write-offs", {
    movementId: uuid(), itemId: w.itemId, locationId, quantity, reason: "Spilt", ...over,
  });
const ask = (w: World, who: Person, locationId: string, quantity: string, over: object = {}) =>
  f.call(who, "post", "/write-off-requests", {
    requestId: uuid(), itemId: w.itemId, locationId, quantity, reason: "Missing", ...over,
  });
const get = (who: Person, path: string) => f.call(who, "get", path);

describe("items (UC4a-01 to 04, Q4a-01, 02, 06, 11)", () => {
  it("creates an item only once a depot exists, once for its id, and hides money from a worker", async () => {
    const c = await f.company();
    const body = { itemId: uuid(), name: "Bleach", category: "other", unit: "l", unitCost: "1.5" };
    expect(f.said(await f.call(c.pm, "post", "/items", { ...body, description: "Blue" }))).toBe("409 NO_DEPOT");
    expect(f.said(await f.call(c.pm, "post", "/items", body))).toBe("400 VALIDATION_ERROR");
    await f.depot(c);
    const made = await f.call(c.pm, "post", "/items", { ...body, description: "Blue" });
    expect(f.said(made)).toBe("201");
    expect(made.body.data).toMatchObject({ unitCost: "1.5000", status: "active", costSetBy: { userId: c.pm.userId } });
    expect(f.said(await f.call(c.pm, "post", "/items", { ...body, description: "Blue" }))).toBe("200");
    expect(f.said(await f.call(c.ceo, "post", "/items", { ...body, description: "Blue" }))).toBe("409 ID_IN_USE");
    expect((await f.audit(c, "stock_item_created")).length).toBe(1);

    const listed = await get(c.worker, "/catalogue");
    expect(listed.body.data).toEqual([
      { itemId: body.itemId, name: "Bleach", sku: null, category: "other", unit: "l", active: true },
    ]);
    for (const path of ["/items", `/items/${body.itemId}`, "/locations", "/movements", "/price-changes"]) {
      expect(f.said(await get(c.worker, path))).toBe("403 FORBIDDEN");
    }
  });

  it("changes, prices and discontinues, writing nothing for what is already so", async () => {
    const w = await world();
    const path = `/items/${w.itemId}`;
    await f.ok(w.pm, "patch", path, { name: "Bleach" });
    await f.ok(w.pm, "post", `${path}/cost`, { unitCost: "2.5000" });
    expect(await f.audit(w, "stock_item_updated")).toEqual([]);
    expect(await f.audit(w, "stock_item_cost_changed")).toEqual([]);
    expect(f.said(await f.call(w.pm, "patch", path, { category: "other" }))).toBe("400 VALIDATION_ERROR");
    await f.ok(w.pm, "patch", path, { name: "Thin bleach", reorderThreshold: 4, sku: "B-1" });
    const [entry] = await f.audit(w, "stock_item_updated");
    expect(entry).toMatchObject({ previous_value: { name: "Bleach" }, new_value: { name: "Thin bleach", sku: "B-1" } });
    await f.ok(w.pm, "post", `${path}/cost`, { unitCost: "3" });

    const history = await get(w.pm, `${path}/costs?limit=1`);
    expect(history.body.data.map((row: { unitCost: string }) => row.unitCost)).toEqual(["3.0000"]);
    const older = await get(w.pm, `${path}/costs?cursor=${history.body.pagination.nextCursor}`);
    expect(older.body.data.map((row: { unitCost: string }) => row.unitCost)).toEqual(["2.5000"]);
    expect(f.said(await get(w.pm, "/price-changes"))).toBe("403 FORBIDDEN");
    const changes = await get(w.ceo, "/price-changes");
    expect(changes.body.data[0]).toMatchObject({ itemName: "Thin bleach", unitCost: "3.0000" });
    expect(changes.body.data[0].previous.unitCost).toBe("2.5000");
    expect(changes.body.data[1].previous).toBeNull();

    await f.ok(w.pm, "post", `${path}/discontinue`);
    await f.ok(w.pm, "post", `${path}/discontinue`);
    expect((await f.audit(w, "stock_item_discontinued")).length).toBe(1);
    expect(f.said(await f.call(w.pm, "patch", path, { name: "New" }))).toBe("422 ITEM_DISCONTINUED");
    expect(f.said(await f.call(w.pm, "post", `${path}/cost`, { unitCost: "9" }))).toBe("422 ITEM_DISCONTINUED");
    // Without ids, the active ones; by id, any.
    expect((await get(w.worker, "/catalogue")).body.data).toEqual([]);
    expect((await get(w.worker, `/catalogue?ids=${w.itemId}`)).body.data[0]).toMatchObject({ active: false });
    expect(f.said(await get(w.worker, `/catalogue?ids=${Array.from({ length: 51 }, uuid).join(",")}`))).toBe(
      "400 VALIDATION_ERROR",
    );
    expect((await get(w.pm, "/items?status=discontinued")).body.data).toHaveLength(1);
    expect(f.said(await get((await f.company()).ceo, path))).toBe("404 NOT_FOUND");
  });
});

describe("what is sent (§5.1)", () => {
  it("is refused before any unit opens", async () => {
    const w = await world();
    const before = f.opened();
    for (const [method, path, body] of [
      ["post", "/items", {}],
      ["patch", `/items/${w.itemId}`, { name: 5 }],
      ["post", "/items/nope/discontinue", undefined],
      ["post", "/locations", { locationId: uuid(), type: "boat", name: "B" }],
      ["post", "/replenishments", { movementId: "x" }],
      ["post", "/transfers", {}],
      ["post", "/write-offs", { quantity: "0" }],
      ["post", `/write-off-requests/${uuid()}/decline`, { note: "" }],
      ["get", "/items?cursor=rubbish", undefined],
      ["get", "/movements?limit=0", undefined],
      ["get", "/attention/negative?cursor=rubbish", undefined],
      ["get", "/catalogue?ids=nope", undefined],
    ] as const) {
      expect(f.said(await f.call(w.ceo, method, path, body)), path).toBe("400 VALIDATION_ERROR");
    }
    expect(f.opened()).toBe(before);
    expect(f.said(await get(w.ceo, "/items"))).toBe("200");
    expect(f.opened()).toBe(before + 1);
  });
});

describe("a forged cursor (§6.5)", () => {
  it("is a bad request on every list sorted by time, never a fault", async () => {
    const w = await world();
    for (const at of ["2026-99-99T99:99:99.000000Z", "2026-02-30T12:00:00.000000Z", "0000-01-01T00:00:00.000000Z"]) {
      const cursor = Buffer.from(JSON.stringify({ at, id: uuid() })).toString("base64url");
      for (const path of [
        "/items",
        `/items/${w.itemId}/costs`,
        "/locations",
        "/movements",
        "/price-changes",
        "/write-off-requests",
        "/catalogue",
      ]) {
        expect(f.said(await get(w.ceo, `${path}?cursor=${cursor}`)), `${path} ${at}`).toBe("400 VALIDATION_ERROR");
      }
    }
  });
});

describe("the four events (§7)", () => {
  it("carry ids and quantities, and nothing else", async () => {
    const w = await world();
    await f.ok(w.pm, "patch", `/items/${w.itemId}`, { reorderThreshold: 5 });
    const receiptId = uuid();
    await f.ok(w.pm, "post", "/replenishments", {
      movementId: receiptId, itemId: w.itemId, locationId: w.depotId, quantity: "6", unitCost: "9",
    });
    const writeOffId = uuid();
    await off(w, w.depotId, "2", { movementId: writeOffId });
    const at = (movementId: string) => ({ movementId, stockItemId: w.itemId, locationId: w.depotId });
    const sent = await f.events(w);
    const payloads = (type: string) => sent.filter((event) => event.event_type === type).map((event) => event.payload);
    expect(payloads("StockLevelUpdated")).toEqual([
      { ...at(receiptId), kind: "replenishment", quantity: "6.000", level: "6.000" },
      { ...at(writeOffId), kind: "writeoff", quantity: "-2.000", level: "4.000" },
    ]);
    expect(payloads("StockReplenishmentRecorded")).toEqual([{ ...at(receiptId), quantity: "6.000" }]);
    expect(payloads("StockWriteOffApproved")).toEqual([{ ...at(writeOffId), quantity: "2.000" }]);
    expect(payloads("StockLowAlertTriggered")).toEqual([
      { ...at(writeOffId), reason: "below_threshold", level: "4.000", threshold: 5 },
    ]);
    expect(sent).toHaveLength(5);
  });
});

describe("lists read in batches (§4.10)", () => {
  it("gives each van whose holder is not a live worker once, however far down they are", async () => {
    const c = await f.company();
    await f.depot(c);
    await f.owner(
      `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
       SELECT $1, gen_random_uuid(), 'Bulk', 'active', now() FROM generate_series(1, 205)`,
      [c.companyId],
    );
    await f.owner(
      `INSERT INTO identity.user_roles (company_id, user_id, role)
       SELECT company_id, user_id, 'worker' FROM identity.users WHERE company_id = $1 AND display_name = 'Bulk'`,
      [c.companyId],
    );
    await f.owner(
      `INSERT INTO inventory.stock_locations (company_id, location_id, location_type, name, holder_worker_id,
         is_default, created_by)
       SELECT company_id, gen_random_uuid(), 'vehicle', 'Van', user_id, false, $2
         FROM identity.users WHERE company_id = $1 AND display_name = 'Bulk'`,
      [c.companyId, c.ceo.userId],
    );
    // The first, and two past the first batch of 200.
    const gone = await f.owner<{ user_id: string }>(
      `UPDATE identity.users SET status = 'deactivated', deactivated_at = now()
        WHERE company_id = $1 AND user_id IN (
          (SELECT user_id FROM identity.users WHERE company_id = $1 AND display_name = 'Bulk' ORDER BY user_id LIMIT 1)
          UNION ALL
          (SELECT user_id FROM identity.users WHERE company_id = $1 AND display_name = 'Bulk'
            ORDER BY user_id DESC LIMIT 2))
        RETURNING user_id`,
      [c.companyId],
    );
    const seen: string[] = [];
    let cursor = "";
    for (let pages = 0; pages < 5; pages += 1) {
      const page = (await get(c.pm, `/attention/holder-inactive-vans?limit=1${cursor}`)).body;
      seen.push(...page.data.map((row: { holder: { userId: string } }) => row.holder.userId));
      if (!page.pagination.hasMore) break;
      cursor = `&cursor=${page.pagination.nextCursor}`;
    }
    expect(seen).toEqual(gone.map((row) => row.user_id).sort());
  });
});

describe("locations (UC4a-05 to 09, Q4a-03)", () => {
  it("keeps a site's store to its manager and the CEO, one for a site", async () => {
    const c = await f.company();
    const { siteId } = await f.site(c, c.pm);
    expect(f.said(await store(c, c.otherPm, siteId))).toBe("403 FORBIDDEN");
    expect(f.said(await store(c, c.pm, uuid()))).toBe("404 SITE_NOT_FOUND");
    const id = uuid();
    expect(f.said(await store(c, c.pm, siteId, id))).toBe("201");
    expect(f.said(await store(c, c.pm, siteId, id))).toBe("200");
    expect(f.said(await store(c, c.ceo, siteId, id))).toBe("409 ID_IN_USE");
    expect(f.said(await store(c, c.ceo, siteId))).toBe("409 SITE_HAS_STORE");
    expect(f.said(await f.call(c.otherPm, "patch", `/locations/${id}`, { name: "Mine" }))).toBe("403 FORBIDDEN");
    expect(f.said(await f.call(c.otherPm, "post", `/locations/${id}/deactivate`))).toBe("403 FORBIDDEN");
    await f.ok(c.pm, "post", `/locations/${id}/deactivate`);
    expect(f.said(await store(c, c.ceo, siteId))).toBe("201");
    expect(f.said(await f.call(c.pm, "post", `/locations/${id}/reactivate`))).toBe("409 SITE_HAS_STORE");
    await f.archiveSite(c, siteId);
    expect(f.said(await f.call(c.pm, "post", `/locations/${id}/reactivate`))).toBe("422 SITE_ARCHIVED");
    const other = await f.site(c, c.pm);
    await f.archiveSite(c, other.siteId);
    expect(f.said(await store(c, c.pm, other.siteId))).toBe("422 SITE_ARCHIVED");
  });

  it("gives one van to a live worker, and clears a dead holder on reactivation", async () => {
    const c = await f.company();
    const gone = await f.user(c.companyId, "worker", "deactivated");
    const body = { locationId: uuid(), type: "vehicle", name: "Van", holderWorkerId: c.worker.userId };
    for (const holderWorkerId of [gone.userId, c.pm.userId, uuid()]) {
      expect(f.said(await f.call(c.pm, "post", "/locations", { ...body, holderWorkerId }))).toBe("422 HOLDER_NOT_ALLOWED");
    }
    expect(f.said(await f.call(c.pm, "post", "/locations", body))).toBe("201");
    expect(f.said(await f.call(c.pm, "post", "/locations", { ...body, locationId: uuid() }))).toBe("409 HOLDER_HAS_VAN");
    const second = await van(c);
    expect(f.said(await f.call(c.pm, "patch", `/locations/${second}`, { holderWorkerId: c.worker.userId }))).toBe(
      "409 HOLDER_HAS_VAN",
    );
    expect(f.said(await f.call(c.pm, "post", "/locations", { ...body, locationId: uuid(), type: "depot" }))).toBe(
      "400 VALIDATION_ERROR",
    );
    // A new name does not judge the holder the van has.
    await f.owner(
      `UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE company_id = $1 AND user_id = $2`,
      [c.companyId, c.worker.userId],
    );
    await f.ok(c.pm, "patch", `/locations/${body.locationId}`, { name: "Old van" });
    const unheld = await get(c.pm, "/attention/holder-inactive-vans");
    expect(unheld.body.data.map((row: { locationId: string }) => row.locationId)).toEqual([body.locationId]);
    await f.ok(c.pm, "post", `/locations/${body.locationId}/deactivate`);
    const back = await f.ok(c.pm, "post", `/locations/${body.locationId}/reactivate`);
    expect(back).toMatchObject({ status: "active", holder: null });
  });

  it("moves the default depot, and keeps a place that holds stock or is the default", async () => {
    const w = await world();
    const second = await f.depot(w, "Second");
    expect(f.said(await f.call(w.ceo, "post", `/locations/${w.depotId}/deactivate`))).toBe("409 DEFAULT_LOCATION");
    expect(f.said(await f.call(w.pm, "post", `/locations/${second}/make-default`))).toBe("403 FORBIDDEN");
    const aVan = await van(w);
    expect(f.said(await f.call(w.ceo, "post", `/locations/${aVan}/make-default`))).toBe("422 NOT_A_DEPOT");
    await f.ok(w.ceo, "post", `/locations/${second}/make-default`);
    await f.ok(w.ceo, "post", `/locations/${second}/make-default`);
    const rows = (await get(w.pm, "/locations?type=depot")).body.data;
    expect(rows.map((row: { isDefault: boolean }) => row.isDefault)).toEqual([false, true]);
    expect((await f.audit(w, "stock_location_updated")).length).toBe(2);
    await stock(w, aVan, "2");
    expect(f.said(await f.call(w.pm, "post", `/locations/${aVan}/deactivate`))).toBe("409 LOCATION_HOLDS_STOCK");
  });
});

describe("movements (UC4a-10 to 12, Q4a-04, 05)", () => {
  it("receives once, asks for a note, and may set the catalogue cost", async () => {
    const w = await world();
    const body = { movementId: uuid(), itemId: w.itemId, locationId: w.depotId, quantity: "10", unitCost: "3" };
    const made = await f.call(w.pm, "post", "/replenishments", { ...body, updateCatalogueCost: true });
    expect(f.said(made)).toBe("201");
    expect(made.body.data).toMatchObject({ quantity: "10.000", unitCost: "3.0000", totalCost: "30.00" });
    expect(f.said(await f.call(w.pm, "post", "/replenishments", body))).toBe("200");
    expect(f.said(await f.call(w.pm, "post", "/replenishments", { ...body, quantity: "11" }))).toBe("409 ID_IN_USE");
    expect(f.said(await f.call(w.ceo, "post", "/replenishments", body))).toBe("409 ID_IN_USE");
    expect(await f.level(w, w.itemId, w.depotId)).toBe("10.000");
    expect((await get(w.pm, `/items/${w.itemId}`)).body.data.unitCost).toBe("3.0000");
    expect((await f.audit(w, "stock_item_cost_changed")).length).toBe(1);
    const [entry] = await f.audit(w, "stock_replenishment_recorded");
    expect(entry).toMatchObject({ previous_value: { level: "0.000" }, new_value: { level: "10.000", quantity: "10.000" } });
    const sent = (await f.events(w)).map((event) => event.event_type).sort();
    expect(sent).toEqual(["StockLevelUpdated", "StockReplenishmentRecorded"]);
    expect(JSON.stringify(await f.events(w))).not.toContain("3.0000");
    expect(f.said(await f.receive(w.pm, w.itemId, w.depotId, "1", { unitCost: "0" }))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await f.receive(w.pm, w.itemId, w.depotId, "1", { unitCost: "0", note: "Free" }))).toBe("201");
    await f.ok(w.pm, "post", `/items/${w.itemId}/discontinue`);
    expect(f.said(await f.receive(w.pm, w.itemId, w.depotId, "1", { updateCatalogueCost: true }))).toBe(
      "422 ITEM_DISCONTINUED",
    );
    expect(f.said(await f.receive(w.pm, w.itemId, w.depotId, "1"))).toBe("201");
    expect(f.said(await f.receive(w.pm, uuid(), w.depotId, "1"))).toBe("404 NOT_FOUND");
    expect(await f.wrongLevels(w)).toEqual([]);
  });

  it("takes nothing into a closed place, except to clear a level below zero", async () => {
    const w = await world();
    const aVan = await van(w);
    const jobId = await f.job(w, w.pm as Person);
    await f.ok(w.pm, "post", `/locations/${aVan}/deactivate`);
    await f.usage(w, w.itemId, aVan, "4", jobId);
    expect(f.said(await f.receive(w.pm, w.itemId, aVan, "5", { note: "Count" }))).toBe("422 LOCATION_INACTIVE");
    expect(f.said(await f.receive(w.pm, w.itemId, aVan, "3"))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await f.receive(w.pm, w.itemId, aVan, "3", { note: "Count" }))).toBe("201");
    await stock(w, w.depotId, "2");
    expect(f.said(await move(w, w.pm, w.depotId, aVan, "2"))).toBe("422 LOCATION_INACTIVE");
    // No note is asked of a transfer, even into a level below zero.
    expect(f.said(await move(w, w.pm, w.depotId, aVan, "1"))).toBe("201");
    expect(await f.level(w, w.itemId, aVan)).toBe("0.000");

    const { siteId } = await f.site(w, w.pm);
    const storeId = (await store(w, w.pm, siteId)).body.data.locationId as string;
    await stock(w, storeId, "2");
    await f.archiveSite(w, siteId);
    expect(f.said(await f.receive(w.pm, w.itemId, storeId, "1"))).toBe("422 SITE_ARCHIVED");
    const listed = await get(w.pm, "/attention/archived-site-stores");
    expect(listed.body.data).toEqual([expect.objectContaining({ locationId: storeId, siteArchived: true })]);
    expect(f.said(await move(w, w.pm, storeId, w.depotId, "2"))).toBe("201");
    expect((await get(w.pm, "/attention/archived-site-stores")).body.data).toEqual([]);
    expect(await f.wrongLevels(w)).toEqual([]);
  });

  it("opens another manager's store to nobody else for goods", async () => {
    const w = await world();
    const { siteId } = await f.site(w, w.pm);
    const storeId = (await store(w, w.pm, siteId)).body.data.locationId as string;
    const unmanaged = await f.site(w, null);
    const loose = (await store(w, w.ceo, unmanaged.siteId)).body.data.locationId as string;
    await stock(w, w.depotId, "5");
    await stock(w, storeId, "5");
    for (const locationId of [storeId, loose]) {
      expect(f.said(await f.receive(w.otherPm, w.itemId, locationId, "1"))).toBe("403 FORBIDDEN");
      expect(f.said(await move(w, w.otherPm, w.depotId, locationId, "1"))).toBe("403 FORBIDDEN");
      expect(f.said(await ask(w, w.otherPm, locationId, "1"))).toBe("403 FORBIDDEN");
    }
    expect(f.said(await move(w, w.otherPm, storeId, w.depotId, "1"))).toBe("403 FORBIDDEN");
    expect(f.said(await f.receive(w.pm, w.itemId, loose, "1"))).toBe("403 FORBIDDEN");
  });

  it("answers its sender's own repeat after the site changed manager", async () => {
    const w = await world();
    const { siteId } = await f.site(w, w.pm);
    const storeId = (await store(w, w.pm, siteId)).body.data.locationId as string;
    await stock(w, w.depotId, "5");
    const receipt = { movementId: uuid(), itemId: w.itemId, locationId: storeId, quantity: "2", unitCost: "1" };
    const moved = { transferId: uuid(), itemId: w.itemId, fromLocationId: w.depotId, toLocationId: storeId, quantity: "1" };
    const asked = { requestId: uuid(), itemId: w.itemId, locationId: storeId, quantity: "1", reason: "Gone" };
    await f.ok(w.pm, "post", "/replenishments", receipt);
    await f.ok(w.pm, "post", "/transfers", moved);
    await f.ok(w.pm, "post", "/write-off-requests", asked);
    await f.owner("UPDATE operational.sites SET assigned_pm_id = $3 WHERE company_id = $1 AND site_id = $2", [
      w.companyId, siteId, w.otherPm.userId,
    ]);
    expect(f.said(await f.call(w.pm, "post", "/replenishments", receipt))).toBe("200");
    expect(f.said(await f.call(w.pm, "post", "/transfers", moved))).toBe("200");
    expect(f.said(await f.call(w.pm, "post", "/write-off-requests", asked))).toBe("200");
    expect(f.said(await f.receive(w.pm, w.itemId, storeId, "1"))).toBe("403 FORBIDDEN");
    expect(await f.level(w, w.itemId, storeId)).toBe("3.000");
  });

  it("moves in two rows, once, never more than is there, and writes off with the cost in force", async () => {
    const w = await world();
    const aVan = await van(w);
    await stock(w, w.depotId, "10");
    expect(f.said(await move(w, w.pm, w.depotId, w.depotId, "1"))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await move(w, w.pm, w.depotId, aVan, "10.001"))).toBe("409 INSUFFICIENT_STOCK");
    expect(f.said(await move(w, w.pm, aVan, w.depotId, "1"))).toBe("409 INSUFFICIENT_STOCK");
    const transferId = uuid();
    const made = await move(w, w.pm, w.depotId, aVan, "4", { transferId });
    expect(f.said(made)).toBe("201");
    expect(made.body.data.movements.map((row: { quantity: string }) => row.quantity).sort()).toEqual(["-4.000", "4.000"]);
    expect(made.body.data.movements[0]).toMatchObject({ unitCost: null, totalCost: null });
    expect(f.said(await move(w, w.pm, w.depotId, aVan, "4", { transferId }))).toBe("200");
    expect(f.said(await move(w, w.pm, aVan, w.depotId, "4", { transferId }))).toBe("409 ID_IN_USE");
    expect((await f.audit(w, "stock_transfer_recorded")).length).toBe(1);

    expect(f.said(await f.call(w.pm, "post", "/write-offs", {}))).toBe("403 FORBIDDEN");
    expect(f.said(await off(w, aVan, "5"))).toBe("409 INSUFFICIENT_STOCK");
    const movementId = uuid();
    const written = await off(w, aVan, "1.5", { movementId });
    expect(written.body.data).toMatchObject({ quantity: "-1.500", unitCost: "2.5000", totalCost: "3.75", note: "Spilt" });
    expect(f.said(await off(w, aVan, "1.5", { movementId }))).toBe("200");
    expect(f.said(await off(w, aVan, "1.5", { movementId, reason: "Other" }))).toBe("409 ID_IN_USE");
    expect(await f.level(w, w.itemId, aVan)).toBe("2.500");
    expect((await f.audit(w, "stock_writeoff_approved"))[0]!.new_value).toMatchObject({ reason: "Spilt" });
    expect(await f.wrongLevels(w)).toEqual([]);

    const levels = (await get(w.pm, `/items/${w.itemId}/levels?limit=1`)).body;
    expect(levels.data).toHaveLength(1);
    expect((await get(w.pm, `/items/${w.itemId}/levels?cursor=${levels.pagination.nextCursor}`)).body.data).toHaveLength(1);
    expect((await get(w.pm, `/locations/${aVan}/levels`)).body.data).toEqual([
      expect.objectContaining({ quantity: "2.500", negative: false, belowThreshold: false }),
    ]);
  });

  it("alerts once when a level crosses the threshold, and lists what is short where it is open", async () => {
    const w = await world();
    await f.ok(w.pm, "patch", `/items/${w.itemId}`, { reorderThreshold: 5 });
    const aVan = await van(w);
    await stock(w, w.depotId, "8");
    expect(f.said(await move(w, w.pm, w.depotId, aVan, "4"))).toBe("201");
    expect(f.said(await off(w, w.depotId, "1"))).toBe("201");
    const alerts = await f.audit(w, "stock_low_alert_triggered");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.metadata).toMatchObject({ reason: "below_threshold", threshold: 5 });
    expect((await f.events(w)).filter((event) => event.event_type === "StockLowAlertTriggered")).toHaveLength(1);

    const short = async () =>
      (await get(w.pm, "/attention/below-threshold")).body.data.map((row: { locationId: string }) => row.locationId);
    expect((await short()).sort()).toEqual([w.depotId, aVan].sort());
    const { siteId } = await f.site(w, w.pm);
    const storeId = (await store(w, w.pm, siteId)).body.data.locationId as string;
    await stock(w, storeId, "1");
    expect(await short()).toContain(storeId);
    await f.archiveSite(w, siteId);
    expect(await short()).not.toContain(storeId);

    const jobId = await f.job(w, w.pm as Person);
    await f.usage(w, w.itemId, aVan, "9", jobId);
    expect((await get(w.pm, "/attention/negative")).body.data).toEqual([
      expect.objectContaining({ locationId: aVan, negative: true, quantity: "-5.000" }),
    ]);
    await f.owner("UPDATE inventory.stock_locations SET status = 'inactive' WHERE company_id = $1 AND location_id = $2", [
      w.companyId, aVan,
    ]);
    // Closed, not short.
    expect(await short()).not.toContain(aVan);
    expect((await get(w.pm, "/attention/inactive-locations")).body.data).toEqual([
      expect.objectContaining({ locationId: aVan }),
    ]);
  });

  it("hides another manager's job on a movement, and refuses its filter", async () => {
    const w = await world();
    const jobId = await f.job(w, w.pm as Person);
    await stock(w, w.depotId, "9");
    const used = await f.usage(w, w.itemId, w.depotId, "2", jobId);
    const seen = async (who: Person, query = "") =>
      (await get(who, `/movements?limit=50${query}`)).body.data.find((row: { movementId: string }) => row.movementId === used);
    for (const who of [w.ceo, w.pm]) {
      expect(await seen(who)).toMatchObject({
        jobId, jobTitle: "Clean", worker: { userId: w.worker.userId, displayName: "worker person", archived: false },
        recordedBy: null, unitCost: null,
      });
      expect(await seen(who, `&jobId=${jobId}`)).toBeDefined();
    }
    expect(await seen(w.otherPm)).toMatchObject({
      quantity: "-2.000", jobId: null, jobTitle: null, worker: null, submissionId: null,
    });
    expect(f.said(await get(w.otherPm, `/movements?jobId=${jobId}`))).toBe("404 NOT_FOUND");
    expect(f.said(await get(w.otherPm, `/movements?jobId=${uuid()}`))).toBe("404 NOT_FOUND");
    // The CEO is told the same of a job that is not there, or is another company's.
    const elsewhere = await f.company();
    for (const unknown of [uuid(), await f.job(elsewhere, elsewhere.pm as Person)]) {
      expect(f.said(await get(w.ceo, `/movements?jobId=${unknown}`))).toBe("404 NOT_FOUND");
    }
    expect(await seen(w.ceo, "&madeBy=people")).toBeUndefined();
    const first = (await get(w.ceo, `/movements?itemId=${w.itemId}&locationId=${w.depotId}&limit=1`)).body;
    expect(first.data[0].movementId).toBe(used);
    const next = (await get(w.ceo, `/movements?limit=1&cursor=${first.pagination.nextCursor}`)).body;
    expect(next.data[0].kind).toBe("replenishment");
    expect(next.pagination.hasMore).toBe(false);
  });
});

describe("write-off requests (UC4a-27 to 29, Q4a-15)", () => {
  it("changes nothing until the CEO approves, at the cost in force then", async () => {
    const w = await world();
    await stock(w, w.depotId, "10");
    const requestId = uuid();
    expect(f.said(await ask(w, w.ceo, w.depotId, "1"))).toBe("403 FORBIDDEN");
    expect(f.said(await ask(w, w.pm, w.depotId, "11"))).toBe("409 INSUFFICIENT_STOCK");
    expect(f.said(await ask(w, w.pm, w.depotId, "4", { requestId }))).toBe("201");
    expect(f.said(await ask(w, w.pm, w.depotId, "4", { requestId }))).toBe("200");
    expect(f.said(await ask(w, w.pm, w.depotId, "3", { requestId }))).toBe("409 ID_IN_USE");
    expect(f.said(await ask(w, w.otherPm, w.depotId, "4", { requestId }))).toBe("409 ID_IN_USE");
    expect(f.said(await ask(w, w.pm, w.depotId, "1"))).toBe("409 REQUEST_PENDING");
    const other = (await ask(w, w.otherPm, w.depotId, "2")).body.data.requestId as string;
    expect(await f.level(w, w.itemId, w.depotId)).toBe("10.000");
    expect(await f.audit(w, "stock_writeoff_approved")).toEqual([]);

    expect(f.said(await off(w, w.depotId, "1"))).toBe("201");
    await f.ok(w.ceo, "post", `/items/${w.itemId}/cost`, { unitCost: "4" });
    const read = (await get(w.ceo, `/write-off-requests/${requestId}`)).body.data;
    expect(read.current).toMatchObject({
      level: "9.000", unitCost: "4.0000", value: "16.00", currency: "GBP",
      otherWaiting: [expect.objectContaining({ requestId: other, quantity: "2.000" })],
      recentWriteOffs: [expect.objectContaining({ quantity: "1.000", requestedBy: null })],
    });
    const own = (await get(w.pm, `/write-off-requests/${requestId}`)).body.data;
    expect(own.current).toBeUndefined();
    expect(f.said(await get(w.otherPm, `/write-off-requests/${requestId}`))).toBe("404 NOT_FOUND");
    expect((await get(w.otherPm, "/write-off-requests")).body.data).toHaveLength(1);
    expect((await get(w.ceo, "/write-off-requests?status=pending")).body.data).toHaveLength(2);

    expect(f.said(await f.call(w.pm, "post", `/write-off-requests/${requestId}/approve`))).toBe("403 FORBIDDEN");
    const approved = await f.ok(w.ceo, "post", `/write-off-requests/${requestId}/approve`, { note: "Yes" });
    expect(approved).toMatchObject({ status: "approved", decidedBy: { userId: w.ceo.userId }, decisionNote: "Yes" });
    expect(approved.movementId).not.toBeNull();
    await f.ok(w.ceo, "post", `/write-off-requests/${requestId}/approve`);
    expect(f.said(await f.call(w.ceo, "post", `/write-off-requests/${requestId}/decline`, { note: "No" }))).toBe(
      "409 REQUEST_NOT_PENDING",
    );
    expect(await f.level(w, w.itemId, w.depotId)).toBe("5.000");
    const movements = (await get(w.ceo, "/movements")).body.data;
    expect(movements[0]).toMatchObject({
      movementId: approved.movementId, unitCost: "4.0000", writeOffRequestId: requestId,
      recordedBy: { userId: w.ceo.userId }, requestedBy: { userId: w.pm.userId }, note: "Missing",
    });
    const entries = await f.audit(w, "stock_writeoff_approved");
    expect(entries[1]!.metadata).toMatchObject({ writeOffRequestId: requestId, requestedBy: w.pm.userId });
    expect(await f.wrongLevels(w)).toEqual([]);
  });

  it("stays waiting when the goods are not there, is declined with a reason, or withdrawn", async () => {
    const w = await world();
    await stock(w, w.depotId, "3");
    const requestId = (await ask(w, w.pm, w.depotId, "3")).body.data.requestId as string;
    await off(w, w.depotId, "1");
    expect(f.said(await f.call(w.ceo, "post", `/write-off-requests/${requestId}/approve`))).toBe("409 INSUFFICIENT_STOCK");
    expect((await get(w.pm, `/write-off-requests/${requestId}`)).body.data.status).toBe("pending");
    expect(f.said(await f.call(w.ceo, "post", `/write-off-requests/${requestId}/decline`, {}))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await f.call(w.otherPm, "post", `/write-off-requests/${requestId}/withdraw`))).toBe("404 NOT_FOUND");
    await f.ok(w.pm, "post", `/write-off-requests/${requestId}/withdraw`);
    await f.ok(w.pm, "post", `/write-off-requests/${requestId}/withdraw`);
    expect((await f.audit(w, "stock_writeoff_withdrawn")).length).toBe(1);
    const second = (await ask(w, w.pm, w.depotId, "1")).body.data.requestId as string;
    await f.ok(w.ceo, "post", `/write-off-requests/${second}/decline`, { note: "Count again" });
    const [declined] = await f.audit(w, "stock_writeoff_declined");
    expect(declined).toMatchObject({ previous_value: { status: "pending" }, new_value: { status: "declined" } });
    expect(JSON.stringify(declined)).not.toContain("Count again");
  });

  it("refuses over a limit, with the wait, counting only since a lift", async () => {
    const w = await world();
    await stock(w, w.depotId, "3");
    await f.owner(
      `INSERT INTO inventory.write_off_requests (company_id, request_id, stock_item_id, location_id, quantity, reason,
         requested_by, status, decided_by, decided_at)
       SELECT $1, gen_random_uuid(), $2, $3, 1, 'Old', $4, 'withdrawn', $4, now() FROM generate_series(1, 50)`,
      [w.companyId, w.itemId, w.depotId, w.pm.userId],
    );
    const refused = await ask(w, w.pm, w.depotId, "1");
    expect(f.said(refused)).toBe("429 REQUEST_LIMIT");
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(60);
    await f.owner(
      `INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by) VALUES ($1, $2, $3, $4)`,
      [w.companyId, uuid(), w.pm.userId, w.ceo.userId],
    );
    expect(f.said(await ask(w, w.pm, w.depotId, "1"))).toBe("201");
  });
});

describe("two at once (§4.13)", () => {
  it("makes a depot that lost the race for first one that is not the default", async () => {
    const c = await f.company();
    const other = [
      `INSERT INTO inventory.stock_locations (company_id, location_id, location_type, name, is_default, created_by)
       VALUES ($1, gen_random_uuid(), 'depot', 'First', true, $2)`,
      [c.companyId, c.ceo.userId],
    ] as const;
    const locationId = uuid();
    const made = () => f.call(c.pm, "post", "/locations", { locationId, type: "depot", name: "Second" });
    expect(await f.behind(other, [made])).toEqual(["201"]);
    expect((await get(c.pm, `/locations/${locationId}`)).body.data.isDefault).toBe(false);
  });

  it("writes one cost row for two receipts that set the same new cost", async () => {
    const w = await world();
    const depotB = await f.depot(w, "B");
    const receive = (who: Person, locationId: string) => () =>
      f.receive(who, w.itemId, locationId, "1", { unitCost: "7", updateCatalogueCost: true });
    // Reads go on; a cost row cannot be written until this is let go.
    const costsHeld = ["LOCK TABLE inventory.stock_item_costs IN EXCLUSIVE MODE"] as const;
    expect(await f.behind(costsHeld, [receive(w.pm, w.depotId), receive(w.otherPm, depotB)])).toEqual(["201", "201"]);
    expect((await f.audit(w, "stock_item_cost_changed")).length).toBe(1);
  });

  it("decides a request once when it is approved and withdrawn together, either first", async () => {
    const w = await world();
    await stock(w, w.depotId, "2");
    const held = [
      "SELECT 1 FROM inventory.write_off_requests WHERE company_id = $1 FOR UPDATE",
      [w.companyId],
    ] as const;
    const approve = (id: string) => () => f.call(w.ceo, "post", `/write-off-requests/${id}/approve`);
    const withdraw = (id: string) => () => f.call(w.pm, "post", `/write-off-requests/${id}/withdraw`);
    const asked = async () => (await ask(w, w.pm, w.depotId, "1")).body.data.requestId as string;
    for (const [first, second, level] of [
      [approve, withdraw, "1.000"],
      [withdraw, approve, "1.000"],
    ] as const) {
      const requestId = await asked();
      expect(await f.behind(held, [first(requestId), second(requestId)])).toEqual(["200", "409 REQUEST_NOT_PENDING"]);
      expect(await f.level(w, w.itemId, w.depotId)).toBe(level);
    }
  });

  it("locks the depot a default is moved to, active or not when the move begins", async () => {
    const w = await world();
    const second = await f.depot(w, "Second");
    await f.ok(w.ceo, "post", `/locations/${second}/deactivate`);
    // Reactivated but not yet committed: the move must wait for it, then read it.
    const reactivated = [
      "UPDATE inventory.stock_locations SET status = 'active' WHERE company_id = $1 AND location_id = $2",
      [w.companyId, second],
    ] as const;
    expect(await f.behind(reactivated, [() => f.call(w.ceo, "post", `/locations/${second}/make-default`)])).toEqual([
      "200",
    ]);
  });

  const holding = (w: World) =>
    ["SELECT 1 FROM inventory.stock_items WHERE company_id = $1 AND stock_item_id = $2 FOR UPDATE",
      [w.companyId, w.itemId]] as const;

  it("lets opposite transfers run in turn, one level missing", async () => {
    const w = await world();
    const aVan = await van(w);
    await stock(w, w.depotId, "2");
    const said = await f.behind(holding(w), [
      () => move(w, w.pm, w.depotId, aVan, "2"),
      () => move(w, w.otherPm, aVan, w.depotId, "2"),
    ]);
    expect(said).toEqual(["201", "201"]);
    expect(await f.level(w, w.itemId, w.depotId)).toBe("2.000");
    expect(await f.wrongLevels(w)).toEqual([]);
  });

  it("writes off the last units once", async () => {
    const w = await world();
    // Two people: one account's two commands would run in turn on its own row.
    const second = await f.user(w.companyId, "ceo");
    await stock(w, w.depotId, "2");
    const levelHeld = [
      "SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 FOR UPDATE",
      [w.companyId],
    ] as const;
    const bySecond = () => off({ ...w, ceo: second }, w.depotId, "2");
    expect(await f.behind(levelHeld, [() => off(w, w.depotId, "2"), bySecond])).toEqual([
      "201",
      "409 INSUFFICIENT_STOCK",
    ]);
  });

  it("approves a request once, and two requests for the same last units once", async () => {
    const w = await world();
    await stock(w, w.depotId, "2");
    const first = (await ask(w, w.pm, w.depotId, "2")).body.data.requestId as string;
    const second = (await ask(w, w.otherPm, w.depotId, "2")).body.data.requestId as string;
    const otherCeo = await f.user(w.companyId, "ceo");
    const approve = (id: string, who = w.ceo) => () => f.call(who, "post", `/write-off-requests/${id}/approve`);
    const held = ["SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 FOR UPDATE", [w.companyId]] as const;
    expect(await f.behind(held, [approve(first), approve(second, otherCeo)])).toEqual(["200", "409 INSUFFICIENT_STOCK"]);
    expect((await Promise.all([approve(first)(), approve(first)()])).map(f.said)).toEqual(["200", "200"]);
    expect((await f.audit(w, "stock_writeoff_approved")).length).toBe(1);
  });

  it("refuses a deactivation or the transfer into the place, never both", async () => {
    const w = await world();
    const aVan = await van(w);
    await stock(w, w.depotId, "2");
    const held = [
      "SELECT 1 FROM inventory.stock_locations WHERE company_id = $1 AND location_id = $2 FOR UPDATE",
      [w.companyId, aVan],
    ] as const;
    const said = await f.behind(held, [
      () => move(w, w.pm, w.depotId, aVan, "1"),
      () => f.call(w.pm, "post", `/locations/${aVan}/deactivate`),
    ]);
    expect(said).toEqual(["201", "409 LOCATION_HOLDS_STOCK"]);
  });

  it("makes one default of two first depots", async () => {
    const c = await f.company();
    const depot = (who: Person) => () =>
      f.call(who, "post", "/locations", { locationId: uuid(), type: "depot", name: "D" });
    await f.depot(await f.company());
    const said = await Promise.all([depot(c.ceo)(), depot(c.pm)()]);
    expect(said.map(f.said)).toEqual(["201", "201"]);
    const rows = (await get(c.ceo, "/locations")).body.data;
    expect(rows.filter((row: { isDefault: boolean }) => row.isDefault)).toHaveLength(1);
  });

  it("gives one holder one van and one site one store", async () => {
    const c = await f.company();
    const first = await van(c);
    const second = await van(c);
    const hold = (id: string) => () => f.call(c.pm, "patch", `/locations/${id}`, { holderWorkerId: c.worker.userId });
    // Another van takes the holder, unseen until committed: the update meets the key, not the check.
    const third = await van(c);
    const taken = [
      "UPDATE inventory.stock_locations SET holder_worker_id = $3 WHERE company_id = $1 AND location_id = $2",
      [c.companyId, third, c.worker.userId],
    ] as const;
    expect(await f.behind(taken, [hold(first)])).toEqual(["409 HOLDER_HAS_VAN"]);
    expect(f.said(await hold(second)())).toBe("409 HOLDER_HAS_VAN");
    const { siteId } = await f.site(c, c.pm);
    const made = await Promise.all([store(c, c.pm, siteId), store(c, c.ceo, siteId)]);
    expect(made.map(f.said).sort()).toEqual(["201", "409 SITE_HAS_STORE"]);
  });

  it("judges a store by the manager its site has once the site's lock is had", async () => {
    const w = await world();
    const { siteId } = await f.site(w, w.pm);
    const storeId = (await store(w, w.pm, siteId)).body.data.locationId as string;
    await stock(w, w.depotId, "5");
    await stock(w, storeId, "5");
    const held = [
      "SELECT 1 FROM operational.sites WHERE company_id = $1 AND site_id = $2 FOR NO KEY UPDATE",
      [w.companyId, siteId],
    ] as const;
    for (const work of [
      (who: Person) => () => f.receive(who, w.itemId, storeId, "1"),
      (who: Person) => () => move(w, who, w.depotId, storeId, "1"),
      (who: Person) => () => ask(w, who, storeId, "1"),
    ]) {
      const changeTo = (pm: Person) =>
        [
          "UPDATE operational.sites SET assigned_pm_id = $3 WHERE company_id = $1 AND site_id = $2",
          [w.companyId, siteId, pm.userId],
        ] as const;
      expect(await f.behind(held, [work(w.pm)], [changeTo(w.otherPm)])).toEqual(["403 FORBIDDEN"]);
      expect(f.said(await work(w.otherPm)())).toBe("201");
      await f.owner(...(changeTo(w.pm) as unknown as [string, unknown[]]));
    }
  });
});
