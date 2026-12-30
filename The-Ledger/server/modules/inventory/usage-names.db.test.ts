import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createTestPools, type TestPools } from "../../platform/testing/index";
import { inventoryFixture, uuid, type Person } from "./api-fixture.test";
import { readUsageNames } from "./index";

// Phase 5 spec §4.12: the names Financial Normalization shows beside a stock or equipment record.

const f = inventoryFixture();
let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

describe("readUsageNames", () => {
  it("answers names of the caller's company, of any status, one statement for each kind asked", async () => {
    const [c, other] = [await f.company(), await f.company()];
    const locationId = await f.depot(c, "North store");
    const itemId = await f.item(c);
    const assetId = uuid();
    await f.ok(c.ceo, "post", "/assets", { assetId, name: "Saw", type: "security_equipment", costModel: "per_hour", costRate: "4.00" });
    await f.owner(
      "UPDATE inventory.stock_items SET status = 'discontinued', discontinued_at = now(), discontinued_by = $2 WHERE stock_item_id = $1",
      [itemId, c.ceo.userId],
    );

    const ask = (who: Person, asked: Parameters<typeof readUsageNames>[1]) =>
      f.inApiUnit(who, (uow) => readUsageNames(uow, asked));
    const all = { stockItemIds: [itemId, itemId.toUpperCase(), uuid()], assetIds: [assetId], locationIds: [locationId] };

    const names = await ask(c.pm, all);
    expect([...names.stockItems]).toEqual([[itemId, "Bleach"]]);
    expect([...names.assets]).toEqual([[assetId, "Saw"]]);
    expect([...names.locations]).toEqual([[locationId, "North store"]]);
    const theirs = await ask(other.pm, all);
    expect([theirs.stockItems.size, theirs.assets.size, theirs.locations.size]).toEqual([0, 0, 0]);

    const sent = async (asked: Parameters<typeof readUsageNames>[1]) =>
      (await statementsDuring(pools.app, async () => void (await ask(c.pm, asked)))).length;
    const none = await sent({ stockItemIds: [], assetIds: [], locationIds: [] });
    expect(await sent({ stockItemIds: [itemId], assetIds: [], locationIds: [] })).toBe(none + 1);
    expect(await sent(all)).toBe(none + 3);

    const many = Array.from({ length: 201 }, () => uuid());
    await expect(ask(c.pm, { stockItemIds: many, assetIds: [], locationIds: [] })).rejects.toThrow("more than 200");
  });
});
