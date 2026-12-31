import { describe, expect, it } from "vitest";
import { createOwnProfileUseCases } from "./own-profile-service";
import { marker, operationalHarness, refusal, uuid, type Person } from "../use-case-harness.test";

// UC3-12 to 16 and Q3-05 to 08 and 18, against the real database.

const h = operationalHarness();
type Company = Awaited<ReturnType<typeof h.company>>;

const own = () => createOwnProfileUseCases(h.deps());
const profile = (who: Person, userId: string, fields: Record<string, unknown> = {}) =>
  h.staff().createWorkerProfile(h.as(who), { userId, classification: "employee", rate: "7391.17", ...fields });
const rate = (who: Person, userId: string, value: string) => h.staff().setBaseRate(h.as(who), userId, { rate: value });
const classify = (who: Person, userId: string, classification: string) =>
  h.staff().changeClassification(h.as(who), userId, { classification });
const label = (who: Person, userId: string, profileLabel: string | null) =>
  h.staff().setWorkerLabel(h.as(who), userId, { profileLabel });
const pmLabel = (who: Person, userId: string, profileLabel: string | null) =>
  h.staff().setPmLabel(h.as(who), userId, { profileLabel });

async function state(c: Company) {
  const rows = [];
  for (const table of ["worker_profiles", "pm_profiles", "worker_rates"]) {
    rows.push(await h.owner(`SELECT * FROM operational.${table} WHERE company_id = $1 ORDER BY 1, 2`, [c.companyId]));
  }
  return { rows, audit: h.audit(c.companyId).length, events: h.events(c.companyId).length };
}

async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await state(c)).toEqual(before);
}

describe("a worker profile", () => {
  it("is created with its classification and first rate, and two audit entries", async () => {
    const c = await h.company();
    const id = c.worker.userId;
    const { worker, created } = await profile(c.ceo, id, { profileLabel: "Van 2" });
    expect([created, worker]).toEqual([
      true,
      {
        userId: id, displayName: "Ada", archived: false, profileLabel: "Van 2", classification: "employee",
        baseRate: "7391.17", rateCurrency: "GBP",
      },
    ]);
    expect(h.audit(c.companyId).map((entry) => [entry.entryType, entry.previousValue, entry.newValue])).toEqual([
      ["worker_created", undefined, { classification: "employee" }],
      ["worker_rate_changed", undefined, { rate: "7391.17", currency: "GBP" }],
    ]);
    expect(h.events(c.companyId)).toEqual([]);

    const before = await state(c);
    expect((await profile(c.ceo, id, { rate: "7391.17" })).created).toBe(false);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "PROFILE_EXISTS", () => profile(c.ceo, id, { rate: "1.00" }));
    await unchanged(c, "PROFILE_EXISTS", () => profile(c.ceo, id, { classification: "contractor" }));
    const second = await h.user(c.companyId, "ceo");
    await unchanged(c, "PROFILE_EXISTS", () => profile(second, id));
  });

  it("is for an existing worker who is not archived, and for the CEO to make", async () => {
    const [c, b] = [await h.company(), await h.company()];
    await unchanged(c, "FORBIDDEN", () => profile(c.pm, c.worker.userId));
    await unchanged(c, "NOT_ELIGIBLE", () => profile(c.ceo, c.pm.userId));
    const gone = await h.user(c.companyId, "worker", "deactivated");
    await unchanged(c, "NOT_ELIGIBLE", () => profile(c.ceo, gone.userId));
    await unchanged(c, "NOT_FOUND", () => profile(c.ceo, b.worker.userId));
    await unchanged(c, "InvalidValueError classification format", () =>
      profile(c.ceo, c.worker.userId, { classification: "subcontractor" }),
    );
    await unchanged(c, "InvalidValueError rate format", () => profile(c.ceo, c.worker.userId, { rate: "1.005" }));
    await unchanged(c, "VALIDATION_ERROR", () => profile(c.ceo, c.worker.userId, { rate: 12 }));
    const invited = await h.user(c.companyId, "worker", "invited");
    expect((await profile(c.ceo, invited.userId)).created).toBe(true);
  });

  it("is not half made", async () => {
    const c = await h.company();
    h.state.failing = "audit";
    try {
      await unchanged(c, "Error", () => profile(c.ceo, c.worker.userId));
    } finally {
      h.state.failing = undefined;
    }
  });
});

describe("changing a worker", () => {
  async function world() {
    const c = await h.company();
    await profile(c.ceo, c.worker.userId);
    return { c, id: c.worker.userId };
  }

  it("adds a rate only when it differs from the one in force", async () => {
    const { c, id } = await world();
    const start = h.audit(c.companyId).length;
    expect((await rate(c.ceo, id, "20")).baseRate).toBe("20.00");
    expect(h.audit(c.companyId).slice(start)).toEqual([
      expect.objectContaining({
        entryType: "worker_rate_changed",
        previousValue: { rate: "7391.17", currency: "GBP" },
        newValue: { rate: "20.00", currency: "GBP" },
      }),
    ]);
    const before = await state(c);
    expect((await rate(c.ceo, id, "20.0")).baseRate).toBe("20.00");
    expect(await state(c)).toEqual(before);
    expect((await rate(c.ceo, id, "7391.17")).baseRate).toBe("7391.17");
    expect(await h.owner("SELECT 1 FROM operational.worker_rates WHERE company_id = $1", [c.companyId])).toHaveLength(3);
  });

  it("changes the classification and the label, once each", async () => {
    const { c, id } = await world();
    expect((await classify(c.ceo, id, "contractor")).classification).toBe("contractor");
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "worker_classification_changed",
      previousValue: { classification: "employee" },
      newValue: { classification: "contractor" },
    });
    const text = marker("label").slice(0, 40);
    expect((await label(c.ceo, id, text)).profileLabel).toBe(text);
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "worker_profile_updated", newValue: { changedFields: ["profileLabel"] },
    });
    expect(JSON.stringify(h.audit(c.companyId))).not.toContain(text);
    const before = await state(c);
    await classify(c.ceo, id, "contractor");
    await label(c.ceo, id, text);
    await h.staff().setWorkerLabel(h.as(c.ceo), id, {});
    expect(await state(c)).toEqual(before);
    expect((await label(c.ceo, id, null)).profileLabel).toBeNull();
  });

  it("is the CEO's alone, and never on their own pay", async () => {
    const { c, id } = await world();
    const b = await h.company();
    await unchanged(c, "FORBIDDEN", () => rate(c.pm, id, "1"));
    await unchanged(c, "FORBIDDEN", () => classify(c.pm, id, "contractor"));
    await unchanged(c, "FORBIDDEN", () => label(c.pm, id, "x"));
    await unchanged(c, "NOT_FOUND", () => rate(b.ceo, id, "1"));
    await unchanged(c, "NOT_FOUND", () => classify(c.ceo, uuid(), "contractor"));
    // A worker made CEO keeps the profile (§4.2).
    await h.owner("UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1", [id]);
    const self: Person = { ...c.worker, role: "ceo" };
    await unchanged(c, "OWN_PAY", () => rate(self, id, "1"));
    await unchanged(c, "OWN_PAY", () => rate(self, id, "7391.17"));
    await unchanged(c, "OWN_PAY", () => classify(self, id, "employee"));
  });
});

describe("a project manager's label", () => {
  it("creates the profile the first time and changes it after", async () => {
    const c = await h.company();
    expect(await pmLabel(c.ceo, c.pm.userId, "North")).toEqual({
      userId: c.pm.userId, displayName: "Ada", profileLabel: "North",
    });
    await pmLabel(c.ceo, c.pm.userId, "South");
    const before = await state(c);
    await pmLabel(c.ceo, c.pm.userId, "South");
    expect(await state(c)).toEqual(before);
    expect(h.audit(c.companyId).map((entry) => entry.entryType)).toEqual(["pm_profile_updated", "pm_profile_updated"]);
    // No label for someone with no profile changes nothing.
    const still = await state(c);
    expect((await pmLabel(c.ceo, c.ceo.userId, null)).profileLabel).toBeNull();
    expect(await state(c)).toEqual(still);
    expect((await pmLabel(c.ceo, c.pm.userId, null)).profileLabel).toBeNull();
    expect(h.audit(c.companyId)).toHaveLength(3);
    await unchanged(c, "NOT_ELIGIBLE", () => pmLabel(c.ceo, c.worker.userId, "x"));
    await unchanged(c, "NOT_FOUND", () => pmLabel(c.ceo, uuid(), "x"));
    await unchanged(c, "FORBIDDEN", () => pmLabel(c.pm, c.pm.userId, "x"));
  });

  it("makes one profile of two first labels sent at once, holding one of them", async () => {
    const c = await h.company();
    await Promise.all([pmLabel(c.ceo, c.pm.userId, "A"), pmLabel(c.ceo, c.pm.userId, "B")]);
    const held = await h.owner("SELECT profile_label FROM operational.pm_profiles WHERE company_id = $1", [c.companyId]);
    expect(held).toHaveLength(1);
    expect(["A", "B"]).toContain(held[0]!.profile_label);
  });
});

describe("reading workers", () => {
  it("shows a PM no rate and no key for one", async () => {
    const c = await h.company();
    await profile(c.ceo, c.worker.userId);
    const one = await h.staff().getWorker(h.as(c.pm), c.worker.userId);
    const list = await h.staff().listWorkers(h.as(c.pm), {});
    expect(Object.keys(one).sort()).toEqual(["archived", "classification", "displayName", "profileLabel", "userId"]);
    expect(list.data).toEqual([one]);
    expect(JSON.stringify([one, list])).not.toMatch(/rate|(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/i);
    expect((await h.staff().listWorkers(h.as(c.ceo), {})).data[0]).toMatchObject({ baseRate: "7391.17" });
    expect(await refusal(h.staff().listWorkers(h.as(c.worker), {}))).toBe("FORBIDDEN");
    expect(await refusal(h.staff().getWorker(h.as(c.ceo), c.pm.userId))).toBe("NOT_FOUND");
  });

  it("pages profiles by user id, each with its own rate", async () => {
    const c = await h.company();
    const rates = new Map<string, string>();
    for (const [i, person] of [c.worker, await h.user(c.companyId, "worker"), await h.user(c.companyId, "worker")].entries()) {
      await profile(c.ceo, person.userId, { rate: `${i + 1}.00` });
      rates.set(person.userId, `${i + 1}.00`);
    }
    const first = await h.staff().listWorkers(h.as(c.ceo), { limit: "2" });
    const rest = await h.staff().listWorkers(h.as(c.ceo), { limit: "2", cursor: first.pagination.nextCursor! });
    const all = [...first.data, ...rest.data];
    expect(all.map((row) => row.userId)).toEqual([...rates.keys()].sort());
    for (const row of all) expect(row.baseRate).toBe(rates.get(row.userId));
  });

  it("offers each active profiled worker once, whatever the page size (Q3-07)", async () => {
    const c = await h.company();
    const profiled = [c.worker];
    for (let i = 0; i < 2; i += 1) profiled.push(await h.user(c.companyId, "worker"));
    for (const person of profiled) await profile(c.ceo, person.userId);
    await h.user(c.companyId, "worker");
    const invited = await h.user(c.companyId, "worker", "invited");
    await profile(c.ceo, invited.userId);
    const leaver = await h.user(c.companyId, "worker");
    await profile(c.ceo, leaver.userId);
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [
      leaver.userId,
    ]);
    for (const limit of ["1", "200"]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: Record<string, string> = cursor === null ? { limit } : { limit, cursor };
        const page = await h.staff().listAssignableWorkers(h.as(c.pm), query);
        expect(page.pagination.hasMore).toBe(page.pagination.nextCursor !== null);
        seen.push(...page.data.map((row) => row.userId));
        for (const row of page.data) expect(Object.keys(row).sort()).toEqual(["displayName", "profileLabel", "userId"]);
        cursor = page.pagination.nextCursor;
      } while (cursor !== null);
      expect(seen).toEqual(profiled.map((person) => person.userId).sort());
    }
  });

  it("lists the PMs and CEOs with their labels, to a PM too (Q3-08)", async () => {
    const c = await h.company();
    await pmLabel(c.ceo, c.pm.userId, "North");
    const page = await h.staff().listProjectManagers(h.as(c.pm), {});
    expect(page.data.map((row) => [row.userId, row.profileLabel]).sort()).toEqual(
      [[c.ceo.userId, null], [c.pm.userId, "North"], [c.otherPm.userId, null]].sort(),
    );
    expect(await refusal(h.staff().listProjectManagers(h.as(c.worker), {}))).toBe("FORBIDDEN");
  });

  it("gives a worker their own label and nothing else (Q3-18)", async () => {
    const c = await h.company();
    expect(await own().getOwnProfile(h.as(c.worker))).toEqual({ profileLabel: null });
    await profile(c.ceo, c.worker.userId, { profileLabel: "Mine" });
    expect(await own().getOwnProfile(h.as(c.worker))).toEqual({ profileLabel: "Mine" });
    for (const who of [c.pm, c.ceo]) expect(await refusal(own().getOwnProfile(h.as(who)))).toBe("FORBIDDEN");
  });
});
