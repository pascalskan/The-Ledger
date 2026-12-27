import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../../../platform/testing/index";
import { BillingAddress, ClientName, PaymentTermsDays } from "../domain/client";
import { EmailAddress, PhoneNumber } from "../domain/contact-details";
import { parseClientId, parseContactId, parseSiteId, parseUserId, type UserId } from "../domain/ids";
import { baseRateInForce, Rate } from "../domain/rate";
import { AccessNotes, Address, ContactName, ContactRole, Coordinates, SiteName } from "../domain/site";
import { ProfileLabel } from "../domain/worker";
import { clientRepository as clients } from "./client-repository";
import { pmProfileRepository as pmProfiles, workerProfileRepository as workerProfiles } from "./profile-repository";
import { rateRepository as rates } from "./rate-repository";
import { siteContactRepository as contacts, siteRepository as sites } from "./site-repository";

// The operational repositories inside real units of work, as ledger_app (§3, §4.10, §4.11).

let pools: TestPools;
let runner: UnitOfWorkRunner;

beforeAll(() => {
  pools = createTestPools();
  runner = createUnitOfWorkRunner({ pool: pools.app });
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

function inUnit<T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T> {
  return runner.run("operational", createSystemContext(companyId, "operational-test"), work);
}

async function user(companyId: string): Promise<UserId> {
  const id = randomUUID();
  await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, id]);
  return parseUserId("userId", id);
}

async function company() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  return { companyId, userId: await user(companyId) };
}

const newClient = (createdBy: UserId, clientId = parseClientId(randomUUID())) => ({
  clientId,
  name: new ClientName("Acme"),
  email: new EmailAddress("Ann@Example.test"),
  phone: new PhoneNumber("0113 1"),
  billingAddress: new BillingAddress("1 High Street"),
  paymentTermsDays: new PaymentTermsDays(0),
  createdBy,
});

const newSite = (createdBy: UserId, clientId: ReturnType<typeof parseClientId>, siteId = parseSiteId(randomUUID())) => ({
  siteId,
  clientId,
  name: new SiteName("Depot"),
  address: new Address({ street: "S", city: "C", postcode: "P", country: "GB" }),
  siteType: "office" as const,
  assignedPmId: createdBy,
  accessNotes: new AccessNotes("gate\ncode"),
  coordinates: Coordinates.of(53.8, -1.55),
  createdBy,
});

const newContact = (createdBy: UserId, siteId: ReturnType<typeof parseSiteId>, contactId = parseContactId(randomUUID())) => ({
  contactId,
  siteId,
  kind: "emergency" as const,
  name: new ContactName("Sam"),
  role: new ContactRole("Porter"),
  phone: new PhoneNumber("999"),
  email: new EmailAddress("s@example.test"),
  createdBy,
});

const profileOf = (userId: UserId, createdBy = userId) => ({
  userId,
  classification: "contractor" as const,
  profileLabel: new ProfileLabel("Driver"),
  createdBy,
});

/** A company with a client, a site and a worker profile. */
async function world() {
  const base = await company();
  const client = newClient(base.userId);
  const site = newSite(base.userId, client.clientId);
  await inUnit(base.companyId, async (uow) => {
    await clients.insertClient(uow, client);
    await sites.insertSite(uow, site);
    await workerProfiles.insertWorkerProfile(uow, profileOf(base.userId));
    await pmProfiles.insertPmProfile(uow, { userId: base.userId, profileLabel: null, createdBy: base.userId });
  });
  return { ...base, clientId: client.clientId, siteId: site.siteId };
}

describe("inserts", () => {
  it("writes every value given, in the unit's company", async () => {
    const { companyId, userId } = await company();
    const client = newClient(userId);
    const site = newSite(userId, client.clientId);
    const contact = newContact(userId, site.siteId);
    await inUnit(companyId, async (uow) => {
      expect(await clients.insertClient(uow, client)).toBe(true);
      expect(await sites.insertSite(uow, site)).toBe(true);
      expect(await contacts.insertContact(uow, contact)).toBe(true);
      expect(await workerProfiles.insertWorkerProfile(uow, profileOf(userId))).toBe(true);
      expect(await pmProfiles.insertPmProfile(uow, { userId, profileLabel: null, createdBy: userId })).toBe(true);
    });
    const one = async (table: string) => {
      const found = await owner(`SELECT * FROM operational.${table} WHERE company_id = $1`, [companyId]);
      expect(found).toHaveLength(1);
      return found[0];
    };
    expect(await one("clients")).toMatchObject({
      client_id: client.clientId, name: "Acme", status: "active", email: "Ann@Example.test", phone: "0113 1",
      billing_address: "1 High Street", payment_terms_days: 0, created_by: userId,
    });
    expect(await one("sites")).toMatchObject({
      site_id: site.siteId, client_id: client.clientId, name: "Depot", address_street: "S", address_city: "C",
      address_postcode: "P", address_country: "GB", site_type: "office", status: "active", assigned_pm_id: userId,
      access_notes: "gate\ncode", latitude: 53.8, longitude: -1.55, archived_at: null, created_by: userId,
    });
    expect(await one("site_contacts")).toMatchObject({
      contact_id: contact.contactId, site_id: site.siteId, kind: "emergency", name: "Sam", role: "Porter",
      phone: "999", email: "s@example.test", removed_at: null, created_by: userId,
    });
    expect(await one("worker_profiles")).toMatchObject({
      user_id: userId, classification: "contractor", profile_label: "Driver", created_by: userId,
    });
    expect(await one("pm_profiles")).toMatchObject({ user_id: userId, profile_label: null, created_by: userId });
  });

  it("writes NULL for what is absent", async () => {
    const { companyId, userId } = await company();
    const clientId = parseClientId(randomUUID());
    const siteId = parseSiteId(randomUUID());
    await inUnit(companyId, async (uow) => {
      await clients.insertClient(uow, {
        ...newClient(userId, clientId), email: null, phone: null, billingAddress: null, paymentTermsDays: null,
      });
      await sites.insertSite(uow, {
        ...newSite(userId, clientId, siteId), assignedPmId: null, accessNotes: null, coordinates: null,
      });
      await contacts.insertContact(uow, { ...newContact(userId, siteId), role: null, phone: null, email: null });
    });
    expect(
      await owner(
        `SELECT c.email, c.phone, c.billing_address, c.payment_terms_days, s.assigned_pm_id, s.access_notes,
                s.latitude, s.longitude, t.role, t.phone AS contact_phone, t.email AS contact_email
           FROM operational.clients c JOIN operational.sites s USING (company_id, client_id)
           JOIN operational.site_contacts t USING (company_id, site_id) WHERE c.company_id = $1`,
        [companyId],
      ),
    ).toEqual([
      {
        email: null, phone: null, billing_address: null, payment_terms_days: null, assigned_pm_id: null,
        access_notes: null, latitude: null, longitude: null, role: null, contact_phone: null, contact_email: null,
      },
    ]);
  });

  it("answers false and writes nothing for an id already there, and leaves the unit usable (§4.11)", async () => {
    const { companyId, userId, clientId, siteId } = await world();
    const contactId = parseContactId(randomUUID());
    await inUnit(companyId, async (uow) => {
      await contacts.insertContact(uow, newContact(userId, siteId, contactId));
    });
    const other = parseClientId(randomUUID());
    await inUnit(companyId, async (uow) => {
      expect(await clients.insertClient(uow, { ...newClient(userId, clientId), name: new ClientName("Other") })).toBe(false);
      expect(await clients.insertClient(uow, newClient(userId, other))).toBe(true);
      // The same site id under another client is the same id.
      expect(await sites.insertSite(uow, newSite(userId, other, siteId))).toBe(false);
      expect(await sites.insertSite(uow, newSite(userId, clientId, siteId))).toBe(false);
      expect(await contacts.insertContact(uow, newContact(userId, siteId, contactId))).toBe(false);
      expect(await workerProfiles.insertWorkerProfile(uow, profileOf(userId))).toBe(false);
      expect(await pmProfiles.insertPmProfile(uow, { userId, profileLabel: null, createdBy: userId })).toBe(false);
    });
    expect(await owner("SELECT name FROM operational.clients WHERE company_id = $1 AND client_id = $2", [companyId, clientId]))
      .toEqual([{ name: "Acme" }]);
    expect(await owner("SELECT client_id FROM operational.sites WHERE company_id = $1", [companyId]))
      .toEqual([{ client_id: clientId }]);
  });

  it("lets two companies hold the same caller-made ids", async () => {
    const clientId = parseClientId(randomUUID());
    const siteId = parseSiteId(randomUUID());
    for (const { companyId, userId } of [await company(), await company()]) {
      await inUnit(companyId, async (uow) => {
        expect(await clients.insertClient(uow, newClient(userId, clientId))).toBe(true);
        expect(await sites.insertSite(uow, newSite(userId, clientId, siteId))).toBe(true);
      });
    }
  });

  it("cannot put a row under another company's parent", async () => {
    const a = await world();
    const b = await company();
    await expect(
      inUnit(b.companyId, (uow) => sites.insertSite(uow, newSite(b.userId, a.clientId))),
    ).rejects.toMatchObject({ code: "23503", constraint: "sites_client_id_fkey" });
  });
});

describe("row locks (§4.10)", () => {
  type World = Awaited<ReturnType<typeof world>>;
  const locks: [string, string, (uow: UnitOfWork, w: World, mode: "share" | "no_key_update") => Promise<boolean>][] = [
    ["clients", "client_id", (uow, w, mode) => clients.lockClient(uow, w.clientId, mode)],
    ["sites", "site_id", (uow, w, mode) => sites.lockSite(uow, w.siteId, mode)],
    ["worker_profiles", "user_id", (uow, w, mode) => workerProfiles.lockWorkerProfile(uow, w.userId, mode)],
  ];

  /** Whether another connection can take the lock at once. */
  async function free(table: string, companyId: string, mode: "SHARE" | "NO KEY UPDATE" | "KEY SHARE") {
    try {
      await owner(`SELECT 1 FROM operational.${table} WHERE company_id = $1 FOR ${mode} NOWAIT`, [companyId]);
      return true;
    } catch (error) {
      expect((error as { code: string }).code).toBe("55P03");
      return false;
    }
  }

  it.each(locks)("%s: share lets another share in, not a writer", async (table, _column, lock) => {
    const w = await world();
    await inUnit(w.companyId, async (uow) => {
      await lock(uow, w, "share");
      expect(await free(table, w.companyId, "SHARE")).toBe(true);
      expect(await free(table, w.companyId, "NO KEY UPDATE")).toBe(false);
    });
    expect(await free(table, w.companyId, "NO KEY UPDATE")).toBe(true);
  });

  it.each(locks)("%s: no key update shuts out share, and lets a child's foreign key in", async (table, _column, lock) => {
    const w = await world();
    await inUnit(w.companyId, async (uow) => {
      await lock(uow, w, "no_key_update");
      expect(await free(table, w.companyId, "SHARE")).toBe(false);
      expect(await free(table, w.companyId, "KEY SHARE")).toBe(true);
    });
  });

  it.each(locks)("%s: says whether it locked a row, and locks none of another company's", async (_table, _column, lock) => {
    const [mine, theirs] = [await world(), await world()];
    await inUnit(mine.companyId, async (uow) => {
      expect(await lock(uow, mine, "share")).toBe(true);
      expect(await lock(uow, theirs, "share")).toBe(false);
    });
  });

  it("locks the PM profile for no key update", async () => {
    const w = await world();
    await inUnit(w.companyId, async (uow) => {
      expect(await pmProfiles.lockPmProfile(uow, w.userId)).toBe(true);
      expect(await pmProfiles.lockPmProfile(uow, parseUserId("userId", randomUUID()))).toBe(false);
      expect(await free("pm_profiles", w.companyId, "SHARE")).toBe(false);
    });
  });

  it("locks only the unit's company's row, even when another holds the same id", async () => {
    const a = await world();
    const b = await company();
    await inUnit(b.companyId, async (uow) => {
      await clients.insertClient(uow, newClient(b.userId, a.clientId));
    });
    await inUnit(b.companyId, async (uow) => {
      await clients.lockClient(uow, a.clientId, "no_key_update");
      expect(await free("clients", a.companyId, "NO KEY UPDATE")).toBe(true);
      expect(await free("clients", b.companyId, "NO KEY UPDATE")).toBe(false);
    });
  });
});

describe("base rates (§3.5)", () => {
  const add = (companyId: string, workerId: UserId, setBy: UserId, amount: string) =>
    inUnit(companyId, (uow) => rates.insertBaseRate(uow, { workerId, rate: new Rate(amount), setBy }));
  const list = (companyId: string, workerIds: UserId[]) =>
    inUnit(companyId, (uow) => rates.listBaseRates(uow, workerIds));

  it("reads the one row in force of each worker, the newest by set_at and then seq", async () => {
    const [a, b] = [await world(), await world()];
    await add(a.companyId, a.userId, a.userId, "1.00");
    await add(a.companyId, a.userId, a.userId, "2.00");
    // Two rows of one moment: the later `seq` is in force.
    const at = "2020-01-01T00:00:00Z";
    for (const amount of [3, 4]) {
      await owner(
        "INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by, set_at) VALUES ($1, gen_random_uuid(), $2, $3, 'GBP', $2, $4)",
        [b.companyId, b.userId, amount, at],
      );
    }
    const current = (companyId: string, workerIds: UserId[]) =>
      inUnit(companyId, (uow) => rates.listCurrentBaseRates(uow, workerIds));
    expect((await current(a.companyId, [a.userId, b.userId])).map((row) => row.rate.value)).toEqual(["2.00"]);
    expect((await current(b.companyId, [b.userId])).map((row) => row.rate.value)).toEqual(["4.00"]);
    expect(await current(a.companyId, [])).toEqual([]);
  });

  it("reads back what was added, oldest first, with set_at to the microsecond", async () => {
    const { companyId, userId } = await world();
    const made = [await add(companyId, userId, userId, "12.5"), await add(companyId, userId, userId, "99999999.99")];
    const found = await list(companyId, [userId]);
    expect(found.map((row) => row.rateId)).toEqual(made);
    expect(found.map((row) => [row.workerId, row.rate.value, row.currency, row.setBy])).toEqual([
      [userId, "12.50", "GBP", userId],
      [userId, "99999999.99", "GBP", userId],
    ]);
    expect(found[0]!.seq < found[1]!.seq).toBe(true);
    const stored = await owner<{ at: string; rate_id: string }>(
      `SELECT to_char(set_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS at, rate_id
         FROM operational.worker_rates WHERE company_id = $1 ORDER BY seq`,
      [companyId],
    );
    for (const [i, row] of found.entries()) {
      expect(row.rateId).toBe(stored[i]!.rate_id);
      const [seconds, fraction] = stored[i]!.at.split(".");
      expect(row.setAtMicros).toBe(BigInt(Date.parse(`${seconds}Z`)) * 1000n + BigInt(fraction!));
    }
  });

  it("keeps the last three digits of a time written with them", async () => {
    const { companyId, userId } = await world();
    await owner(
      `INSERT INTO operational.worker_rates (company_id, worker_id, rate, rate_currency, set_by, set_at)
       VALUES ($1, $2, 10, 'GBP', $2, '2026-03-01T12:00:00.123456Z')`,
      [companyId, userId],
    );
    const [row] = await list(companyId, [userId]);
    const second = BigInt(Date.parse("2026-03-01T12:00:00Z")) * 1000n;
    expect(row!.setAtMicros).toBe(second + 123456n);
  });

  it("reads several workers in one call, each worker's rows together, and only the unit's company's", async () => {
    const a = await world();
    const second = await user(a.companyId);
    const none = await user(a.companyId);
    await inUnit(a.companyId, (uow) => workerProfiles.insertWorkerProfile(uow, profileOf(second, a.userId)));
    await add(a.companyId, a.userId, a.userId, "10");
    await add(a.companyId, second, a.userId, "20");
    await add(a.companyId, a.userId, a.userId, "11");
    const b = await world();
    await add(b.companyId, b.userId, b.userId, "30");

    const found = await list(a.companyId, [second, a.userId, none, b.userId]);
    const byWorker = (id: UserId) => found.filter((row) => row.workerId === id);
    expect(found).toHaveLength(3);
    expect(byWorker(a.userId).map((row) => row.rate.value)).toEqual(["10.00", "11.00"]);
    expect(byWorker(second).map((row) => row.rate.value)).toEqual(["20.00"]);
    expect(found.map((row) => row.workerId)).toEqual([...found.map((row) => row.workerId)].sort());
    expect(baseRateInForce(byWorker(a.userId), byWorker(a.userId)[1]!.setAtMicros)?.rate.value).toBe("11.00");
    expect(() => baseRateInForce(found, 0n)).toThrow("more than one worker");
  });

  it("takes at most 200 ids, and none without a query", async () => {
    const { companyId, userId } = await world();
    await add(companyId, userId, userId, "10");
    const others = Array.from({ length: 199 }, () => parseUserId("userId", randomUUID()));
    expect(await list(companyId, [userId, ...others])).toHaveLength(1);
    expect(await list(companyId, [])).toEqual([]);
    await expect(list(companyId, [userId, userId, ...others])).rejects.toThrow("at most 200");
  });
});
