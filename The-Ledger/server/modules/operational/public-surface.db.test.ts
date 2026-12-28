import { describe, expect, it } from "vitest";
import type { UnitOfWork } from "../../platform/testing/index";
import { createClient } from "./application/client-service";
import { createSite } from "./application/site-service";
import { getLimitLiftedAt, getSiteContexts, getWorkerClassification, lockSiteForUse } from "./index";
import { operationalHarness, uuid, type Person } from "./use-case-harness.test";

// The functions of §4.9 that other modules call, inside a unit, as ledger_app.

const h = operationalHarness();

const inUnit = <T>(who: Person, work: (uow: UnitOfWork) => Promise<T>) => h.deps().run(h.as(who), work);

async function withSite() {
  const c = await h.company();
  const clientId = uuid();
  const siteId = uuid();
  await createClient(h.deps(), h.as(c.ceo), { clientId, name: "Acme" });
  await createSite(h.deps(), h.as(c.ceo), {
    siteId,
    clientId,
    name: "Depot",
    siteType: "office",
    assignedPmId: c.pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  return { c, siteId };
}

describe("the site functions", () => {
  it("answer three fields for the company's own sites and nothing for any other", async () => {
    const [a, b] = [await withSite(), await withSite()];
    const expected = { siteId: a.siteId, status: "active", assignedPmId: a.c.pm.userId };
    await inUnit(a.c.worker, async (uow) => {
      expect(await lockSiteForUse(uow, a.siteId)).toEqual(expected);
      expect(await lockSiteForUse(uow, b.siteId)).toBeNull();
      expect(await lockSiteForUse(uow, uuid())).toBeNull();
      expect(await getSiteContexts(uow, [a.siteId, b.siteId, uuid()])).toEqual([expected]);
      expect(await getSiteContexts(uow, [])).toEqual([]);
      expect(await lockSiteForUse(uow, "nonsense")).toBeNull();
      expect(await getSiteContexts(uow, ["nonsense", a.siteId])).toEqual([expected]);
      expect(await getSiteContexts(uow, ["nonsense"])).toEqual([]);
      expect(await getWorkerClassification(uow, "nonsense")).toBeNull();
      await expect(getSiteContexts(uow, Array.from({ length: 201 }, uuid))).rejects.toThrow("at most 200");
    });
  });

  it("hold the site against a change until the unit ends", async () => {
    const { c, siteId } = await withSite();
    await inUnit(c.ceo, async (uow) => {
      await lockSiteForUse(uow, siteId);
      await expect(
        h.owner("SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE NOWAIT", [siteId]),
      ).rejects.toMatchObject({ code: "55P03" });
      // A second reader is not kept waiting.
      await h.owner("SELECT 1 FROM operational.sites WHERE site_id = $1 FOR SHARE NOWAIT", [siteId]);
    });
  });
});

describe("the classification function", () => {
  it("answers from the profile whatever the person is now, and null without one", async () => {
    const [c, b] = [await h.company(), await h.company()];
    const id = c.worker.userId;
    await h.owner(
      "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'contractor', $3)",
      [c.companyId, id, c.ceo.userId],
    );
    const read = (who: Person, userId: string) => inUnit(who, (uow) => getWorkerClassification(uow, userId));
    expect(await read(c.ceo, id)).toBe("contractor");
    await h.owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [id]);
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [id]);
    expect(await read(c.ceo, id)).toBe("contractor");
    expect(await read(c.ceo, c.pm.userId)).toBeNull();
    expect(await read(b.ceo, id)).toBeNull();
  });
});

describe("the latest limit lift (D-41)", () => {
  it("is the company's own account's latest, and null for none and for an id that is no user's", async () => {
    const [a, b] = [await h.company(), await h.company()];
    for (const at of ["2026-01-02T03:04:05.006Z", "2026-02-02T03:04:05.006Z"]) {
      await h.owner(
        "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by, lifted_at) VALUES ($1, $2, $3, $4, $5)",
        [a.companyId, uuid(), a.worker.userId, a.ceo.userId, at],
      );
    }
    await inUnit(a.pm, async (uow) => {
      expect(await getLimitLiftedAt(uow, a.worker.userId)).toEqual(new Date("2026-02-02T03:04:05.006Z"));
      for (const id of [a.pm.userId, uuid(), "nonsense"]) expect(await getLimitLiftedAt(uow, id)).toBeNull();
    });
    await inUnit(b.ceo, async (uow) => expect(await getLimitLiftedAt(uow, a.worker.userId)).toBeNull());
  });
});
