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
import { mayChangeClient, scopeForPublicFunction, scopeOf, type Scope } from "../domain/access-policy";
import { BillingAddress, ClientName, PaymentTermsDays } from "../domain/client";
import { EmailAddress, PhoneNumber } from "../domain/contact-details";
import { parseClientId, parseContactId, parseSiteId, parseUserId, type ClientId, type SiteId, type UserId } from "../domain/ids";
import type { AddressPosition } from "../domain/repositories";
import { AccessNotes, Address, ContactName, ContactRole, Coordinates, SiteName } from "../domain/site";
import { ProfileLabel } from "../domain/worker";
import { clientRepository as clients } from "./client-repository";
import { previousAddressRepository as addresses } from "./previous-address-repository";
import { pmProfileRepository as pms, workerProfileRepository as workers } from "./profile-repository";
import { siteContactRepository as contacts, siteRepository as sites } from "./site-repository";

// The reads, lists and updates of the operational repositories under each scope of §4.3, as
// ledger_app (G3 scope and isolation).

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

const uuid = () => randomUUID();
const inOrder = <T extends string>(...ids: T[]) => [...ids].sort();

async function user(companyId: string): Promise<UserId> {
  const id = uuid();
  await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, id]);
  return parseUserId("userId", id);
}

/** A company with a CEO, two PMs and a worker, and the scope of each. */
async function company() {
  const companyId = uuid();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, otherPm, worker] = [
    await user(companyId), await user(companyId), await user(companyId), await user(companyId),
  ];
  const as = (role: string, userId: UserId) => scopeOf({ role, userId, companyId });
  return {
    companyId, ceo, pm, otherPm, worker,
    scopes: { ceo: as("ceo", ceo), pm: as("pm", pm), otherPm: as("pm", otherPm), worker: as("worker", worker) },
  };
}
type Company = Awaited<ReturnType<typeof company>>;

async function addClient(c: Company, createdBy: UserId, name = "Acme"): Promise<ClientId> {
  const clientId = parseClientId(uuid());
  await inUnit(c.companyId, (uow) =>
    clients.insertClient(uow, {
      clientId, name: new ClientName(name), email: new EmailAddress("a@b.co"), phone: new PhoneNumber("1"),
      billingAddress: new BillingAddress("Here"), paymentTermsDays: new PaymentTermsDays(30), createdBy,
    }),
  );
  return clientId;
}

async function addSite(c: Company, clientId: ClientId, assignedPmId: UserId | null): Promise<SiteId> {
  const siteId = parseSiteId(uuid());
  await inUnit(c.companyId, (uow) =>
    sites.insertSite(uow, {
      siteId, clientId, name: new SiteName("Depot"),
      address: new Address({ street: "S", city: "C", postcode: "P", country: "GB" }), siteType: "office",
      assignedPmId, accessNotes: new AccessNotes("code"), coordinates: Coordinates.of(1, 2), createdBy: c.ceo,
    }),
  );
  return siteId;
}

const archive = (c: Company, siteId: SiteId) =>
  owner(
    "UPDATE operational.sites SET status = 'archived', archived_at = clock_timestamp(), archived_by = $2 WHERE site_id = $1 AND company_id = $3",
    [siteId, c.ceo, c.companyId],
  );

async function addContact(c: Company, siteId: SiteId) {
  const contactId = parseContactId(uuid());
  await inUnit(c.companyId, (uow) =>
    contacts.insertContact(uow, {
      contactId, siteId, kind: "site", name: new ContactName("Sam"), role: new ContactRole("Porter"),
      phone: new PhoneNumber("2"), email: null, createdBy: c.ceo,
    }),
  );
  return contactId;
}

describe("the scope is of the unit's company", () => {
  it("refuses a scope made for another company", async () => {
    const [a, b] = [await company(), await company()];
    await expect(inUnit(a.companyId, (uow) => clients.listClients(uow, b.scopes.ceo, {}, null, 10))).rejects.toThrow(
      "another company",
    );
    await expect(inUnit(a.companyId, (uow) => workers.listWorkerProfiles(uow, b.scopes.ceo, null, 10))).rejects.toThrow(
      "another company",
    );
  });
});

describe("clients", () => {
  it("are read by the CEO and every PM, by no worker and no other company", async () => {
    const a = await company();
    const b = await company();
    const id = await addClient(a, a.pm);
    for (const scope of [a.scopes.ceo, a.scopes.pm, a.scopes.otherPm]) {
      const found = await inUnit(a.companyId, (uow) => clients.findClient(uow, scope, id));
      expect(found).toMatchObject({
        clientId: id, name: "Acme", status: "active", email: "a@b.co", phone: "1", billingAddress: "Here",
        paymentTermsDays: 30, createdBy: a.pm, hasCurrentSiteOfActor: false,
      });
      expect(found!.createdAt).toBeInstanceOf(Date);
      expect(await inUnit(a.companyId, (uow) => clients.listClients(uow, scope, {}, null, 10))).toHaveLength(1);
    }
    for (const [companyId, scope] of [[a.companyId, a.scopes.worker], [b.companyId, b.scopes.ceo]] as const) {
      expect(await inUnit(companyId, (uow) => clients.findClient(uow, scope, id))).toBeNull();
      expect(await inUnit(companyId, (uow) => clients.listClients(uow, scope, {}, null, 10))).toEqual([]);
    }
  });

  it("carry whether the reader manages a current site of theirs, which gives the right to change", async () => {
    const a = await company();
    const read = async (scope: Scope, id: ClientId) => {
      const [one, many] = await inUnit(a.companyId, async (uow) => [
        await clients.findClient(uow, scope, id),
        (await clients.listClients(uow, scope, {}, null, 100)).filter((row) => row.clientId === id),
      ] as const);
      expect(many).toEqual([one]);
      return [one!.hasCurrentSiteOfActor, mayChangeClient(scope, one!)];
    };
    const [active, inactive, archived, reassigned] = [
      await addClient(a, a.ceo), await addClient(a, a.ceo), await addClient(a, a.ceo), await addClient(a, a.ceo),
    ];
    await addSite(a, active, a.pm);
    // Two current sites still make one row.
    await addSite(a, active, a.pm);
    const stopped = await addSite(a, inactive, a.pm);
    await owner("UPDATE operational.sites SET status = 'inactive' WHERE site_id = $1", [stopped]);
    await archive(a, await addSite(a, archived, a.pm));
    const moved = await addSite(a, reassigned, a.pm);
    await inUnit(a.companyId, (uow) => sites.updateSite(uow, a.scopes.ceo, moved, { assignedPmId: a.otherPm }));

    expect(await read(a.scopes.pm, active)).toEqual([true, true]);
    expect(await read(a.scopes.pm, inactive)).toEqual([true, true]);
    expect(await read(a.scopes.pm, archived)).toEqual([false, false]);
    expect(await read(a.scopes.pm, reassigned)).toEqual([false, false]);
    expect(await read(a.scopes.otherPm, reassigned)).toEqual([true, true]);
    expect(await read(a.scopes.ceo, archived)).toEqual([false, true]);
  });

  it("are listed by id, by status, after a place and up to a limit", async () => {
    const a = await company();
    const ids = inOrder(await addClient(a, a.pm), await addClient(a, a.pm), await addClient(a, a.pm));
    await inUnit(a.companyId, (uow) => clients.updateClient(uow, a.scopes.pm, ids[1]!, { status: "inactive" }));
    const list = async (status: "active" | "inactive" | undefined, after: ClientId | null, limit = 10) =>
      (await inUnit(a.companyId, (uow) => clients.listClients(uow, a.scopes.ceo, { status }, after, limit))).map(
        (row) => row.clientId,
      );
    expect(await list(undefined, null)).toEqual(ids);
    expect(await list(undefined, null, 2)).toEqual(ids.slice(0, 2));
    expect(await list(undefined, ids[0]!)).toEqual(ids.slice(1));
    expect(await list("active", null)).toEqual([ids[0], ids[2]]);
    expect(await list("inactive", null)).toEqual([ids[1]]);
  });

  it("are updated field by field: left out is kept, null clears, and only within the scope", async () => {
    const a = await company();
    const b = await company();
    const id = await addClient(a, a.pm);
    const stored = async () =>
      (await owner("SELECT name, status, email, phone, billing_address, payment_terms_days FROM operational.clients WHERE client_id = $1", [id]))[0];
    const update = (companyId: string, scope: Scope, change: Parameters<typeof clients.updateClient>[3]) =>
      inUnit(companyId, (uow) => clients.updateClient(uow, scope, id, change));

    await update(a.companyId, a.scopes.pm, { name: new ClientName("New") });
    expect(await stored()).toEqual({
      name: "New", status: "active", email: "a@b.co", phone: "1", billing_address: "Here", payment_terms_days: 30,
    });
    await update(a.companyId, a.scopes.ceo, { email: null, phone: null, billingAddress: null, paymentTermsDays: null });
    expect(await stored()).toEqual({
      name: "New", status: "active", email: null, phone: null, billing_address: null, payment_terms_days: null,
    });
    // The see scope reaches the other PM: refusing them is the caller's work, from the row read.
    await update(a.companyId, a.scopes.otherPm, { phone: new PhoneNumber("9") });

    const change = { name: new ClientName("Theirs") };
    await expect(update(a.companyId, a.scopes.worker, change)).rejects.toThrow("wrote 0");
    await expect(update(b.companyId, b.scopes.ceo, change)).rejects.toThrow("wrote 0");
    expect(await stored()).toMatchObject({ name: "New", phone: "9" });
  });
});

describe("sites and contacts", () => {
  async function world() {
    const a = await company();
    const b = await company();
    const clientId = await addClient(a, a.ceo);
    const siteId = await addSite(a, clientId, a.pm);
    const contactId = await addContact(a, siteId);
    const outside = [[a.companyId, a.scopes.worker], [b.companyId, b.scopes.ceo]] as const;
    return { a, b, clientId, siteId, contactId, outside };
  }

  it("are read by the CEO and every PM, by no worker and no other company", async () => {
    const { a, siteId, contactId, clientId, outside } = await world();
    for (const scope of [a.scopes.ceo, a.scopes.pm, a.scopes.otherPm]) {
      await inUnit(a.companyId, async (uow) => {
        expect(await sites.findSite(uow, scope, siteId)).toMatchObject({
          siteId, clientId, name: "Depot", address: { street: "S", city: "C", postcode: "P", country: "GB" },
          siteType: "office", status: "active", assignedPmId: a.pm, accessNotes: "code",
          coordinates: { latitude: 1, longitude: 2 }, archivedAt: null, archivedBy: null, createdBy: a.ceo,
        });
        expect(await sites.listSites(uow, scope, {}, null, 10)).toHaveLength(1);
        expect(await sites.listSitePmIds(uow, scope)).toEqual([a.pm]);
        const contact = await contacts.findContact(uow, scope, contactId);
        expect(contact).toMatchObject({
          contactId, siteId, kind: "site", name: "Sam", role: "Porter", phone: "2", email: null, removedAt: null,
        });
        expect(await contacts.listContacts(uow, scope, siteId)).toEqual([contact]);
      });
    }
    for (const [companyId, scope] of outside) {
      await inUnit(companyId, async (uow) => {
        expect(await sites.findSite(uow, scope, siteId)).toBeNull();
        expect(await sites.listSites(uow, scope, {}, null, 10)).toEqual([]);
        expect(await sites.listSitePmIds(uow, scope)).toEqual([]);
        expect(await contacts.findContact(uow, scope, contactId)).toBeNull();
        expect(await contacts.listContacts(uow, scope, siteId)).toEqual([]);
      });
    }
  });

  it("are listed by id and by client, status and PM, the unavailable ones without archived sites", async () => {
    const { a, clientId, siteId } = await world();
    const secondClient = await addClient(a, a.ceo);
    const second = await addSite(a, secondClient, a.otherPm);
    const unmanaged = await addSite(a, secondClient, null);
    const old = await addSite(a, secondClient, a.otherPm);
    await archive(a, old);
    const list = async (filter: Parameters<typeof sites.listSites>[2], after: SiteId | null = null, limit = 10) =>
      (await inUnit(a.companyId, (uow) => sites.listSites(uow, a.scopes.ceo, filter, after, limit))).map((s) => s.siteId);

    const all = inOrder(siteId, second, unmanaged, old);
    expect(await list({})).toEqual(all);
    expect(await list({}, all[0]!, 2)).toEqual(all.slice(1, 3));
    expect(await list({ clientId })).toEqual([siteId]);
    expect(await list({ status: "archived" })).toEqual([old]);
    expect(await list({ assignedPmId: a.otherPm })).toEqual(inOrder(second, old));
    expect(await list({ assignedPmId: a.otherPm, status: "active" })).toEqual([second]);
    expect(await list({ unavailablePmIds: [a.otherPm] })).toEqual([second]);
    expect(await list({ unavailablePmIds: [] })).toEqual([]);
    const pmIds = await inUnit(a.companyId, (uow) => sites.listSitePmIds(uow, a.scopes.ceo));
    expect([...pmIds].sort()).toEqual(inOrder(a.pm, a.otherPm));
  });

  it("updates a site field by field, only within the scope", async () => {
    const { a, siteId, outside } = await world();
    const stored = async () => (await owner("SELECT * FROM operational.sites WHERE site_id = $1", [siteId]))[0];
    const before = await stored();
    for (const [companyId, scope] of outside) {
      await expect(
        inUnit(companyId, (uow) => sites.updateSite(uow, scope, siteId, { name: new SiteName("Theirs") })),
      ).rejects.toThrow("wrote 0");
    }
    expect(await stored()).toEqual(before);

    await inUnit(a.companyId, (uow) => sites.updateSite(uow, a.scopes.pm, siteId, { name: new SiteName("New") }));
    expect(await stored()).toMatchObject({ name: "New", access_notes: "code", latitude: 1, assigned_pm_id: a.pm });
    await inUnit(a.companyId, (uow) =>
      sites.updateSite(uow, a.scopes.ceo, siteId, {
        address: new Address({ street: "T", city: "D", postcode: "Q", country: "IE" }), siteType: "retail",
        status: "inactive", assignedPmId: null, accessNotes: null, coordinates: null,
      }),
    );
    expect(await stored()).toMatchObject({
      name: "New", address_street: "T", address_city: "D", address_postcode: "Q", address_country: "IE",
      site_type: "retail", status: "inactive", assigned_pm_id: null, access_notes: null, latitude: null, longitude: null,
    });
  });

  it("updates and removes a contact, only within the scope", async () => {
    const { a, siteId, contactId, outside } = await world();
    for (const [companyId, scope] of outside) {
      await expect(
        inUnit(companyId, (uow) => contacts.updateContact(uow, scope, contactId, { kind: "emergency" })),
      ).rejects.toThrow("wrote 0");
      await expect(
        inUnit(companyId, (uow) => contacts.removeContact(uow, scope, contactId, scope.userId!)),
      ).rejects.toThrow("wrote 0");
    }
    const read = () => inUnit(a.companyId, (uow) => contacts.findContact(uow, a.scopes.pm, contactId));
    await inUnit(a.companyId, (uow) =>
      contacts.updateContact(uow, a.scopes.pm, contactId, { kind: "emergency", role: null, email: new EmailAddress("s@b.co") }),
    );
    expect(await read()).toMatchObject({
      kind: "emergency", name: "Sam", role: null, phone: "2", email: "s@b.co", removedAt: null,
    });
    await inUnit(a.companyId, (uow) => contacts.removeContact(uow, a.scopes.pm, contactId, a.pm));
    const removed = await read();
    expect(removed).toMatchObject({ removedBy: a.pm });
    expect(removed!.removedAt).toBeInstanceOf(Date);
    // A removed contact stays on the list.
    expect(await inUnit(a.companyId, (uow) => contacts.listContacts(uow, a.scopes.ceo, siteId))).toHaveLength(1);
  });

  it("answers a public function for the company's sites, unknown ids absent", async () => {
    const { a, b, siteId } = await world();
    const contexts = (companyId: string, ids: SiteId[]) =>
      inUnit(companyId, (uow) => sites.readSiteContexts(uow, scopeForPublicFunction(companyId), ids));
    expect(await contexts(a.companyId, [siteId, parseSiteId(uuid())])).toEqual([
      { siteId, status: "active", assignedPmId: a.pm },
    ]);
    expect(await contexts(b.companyId, [siteId])).toEqual([]);
    expect(await contexts(a.companyId, [])).toEqual([]);
  });
});

describe("previous addresses", () => {
  const where = (position: string, addressId: string): AddressPosition => ({ replacedAt: position, addressId });

  async function world() {
    const a = await company();
    const b = await company();
    const clientId = await addClient(a, a.pm);
    const siteId = await addSite(a, clientId, a.pm);
    return { a, b, clientId, siteId };
  }

  it("are written for a client and for a site, and read by the CEO and every PM only", async () => {
    const { a, b, clientId, siteId } = await world();
    const address = { street: "S", city: "C", postcode: "P", country: "GB" };
    await inUnit(a.companyId, async (uow) => {
      await addresses.insertPreviousAddress(uow, { clientId, billingAddress: "Old road", replacedBy: a.pm });
      await addresses.insertPreviousAddress(uow, { siteId, address, replacedBy: a.ceo });
    });
    for (const scope of [a.scopes.ceo, a.scopes.pm, a.scopes.otherPm]) {
      await inUnit(a.companyId, async (uow) => {
        const [client] = await addresses.listPreviousAddresses(uow, scope, { clientId }, null, 10);
        expect(client).toMatchObject({ billingAddress: "Old road", replacedBy: a.pm });
        expect(client).not.toHaveProperty("address");
        const [site] = await addresses.listPreviousAddresses(uow, scope, { siteId }, null, 10);
        expect(site).toMatchObject({ address, replacedBy: a.ceo });
        expect(site).not.toHaveProperty("billingAddress");
      });
    }
    for (const [companyId, scope] of [[a.companyId, a.scopes.worker], [b.companyId, b.scopes.ceo]] as const) {
      await inUnit(companyId, async (uow) => {
        expect(await addresses.listPreviousAddresses(uow, scope, { clientId }, null, 10)).toEqual([]);
        expect(await addresses.listPreviousAddresses(uow, scope, { siteId }, null, 10)).toEqual([]);
      });
    }
  });

  it("page newest first without losing or repeating rows a microsecond or nothing apart", async () => {
    const { a, clientId } = await world();
    const times = ["000001", "000002", "000002", "000002", "000003"];
    for (const [i, micros] of times.entries()) {
      await owner(
        `INSERT INTO operational.previous_addresses (company_id, client_id, billing_address, replaced_by, replaced_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [a.companyId, clientId, `road ${i}`, a.ceo, `2026-03-01T12:00:00.${micros}Z`],
      );
    }
    const list = (after: AddressPosition | null, limit: number) =>
      inUnit(a.companyId, (uow) => addresses.listPreviousAddresses(uow, a.scopes.ceo, { clientId }, after, limit));
    const whole = await list(null, 10);
    expect(whole.map((row) => row.position)).toEqual(
      ["000003", "000002", "000002", "000002", "000001"].map((m) => `2026-03-01T12:00:00.${m}Z`),
    );
    const paged = [];
    let after: AddressPosition | null = null;
    for (;;) {
      const page = await list(after, 2);
      paged.push(...page);
      if (page.length < 2) break;
      after = where(page[1]!.position, page[1]!.addressId);
    }
    expect(paged.map((row) => row.addressId)).toEqual(whole.map((row) => row.addressId));
  });
});

describe("worker and PM profiles", () => {
  async function world() {
    const a = await company();
    const b = await company();
    const second = await user(a.companyId);
    await inUnit(a.companyId, async (uow) => {
      for (const userId of [a.worker, second]) {
        await workers.insertWorkerProfile(uow, { userId, classification: "employee", profileLabel: null, createdBy: a.ceo });
      }
      await pms.insertPmProfile(uow, { userId: a.pm, profileLabel: new ProfileLabel("Lead"), createdBy: a.ceo });
    });
    return { a, b, second };
  }

  it("are all read by the CEO and every PM, one's own by a worker, none by another company", async () => {
    const { a, b, second } = await world();
    const all = inOrder(a.worker, second);
    const seen = (companyId: string, scope: Scope) =>
      inUnit(companyId, async (uow) => ({
        one: (await workers.findWorkerProfile(uow, scope, second))?.userId ?? null,
        list: (await workers.listWorkerProfiles(uow, scope, null, 10)).map((row) => row.userId),
        batch: (await workers.findWorkerProfiles(uow, scope, [a.worker, second])).map((row) => row.userId).sort(),
        pm: (await pms.findPmProfile(uow, scope, a.pm))?.profileLabel ?? null,
        pmBatch: (await pms.findPmProfiles(uow, scope, [a.pm, a.otherPm])).length,
      }));
    for (const scope of [a.scopes.ceo, a.scopes.pm, a.scopes.otherPm]) {
      expect(await seen(a.companyId, scope)).toEqual({ one: second, list: all, batch: all, pm: "Lead", pmBatch: 1 });
    }
    expect(await seen(a.companyId, a.scopes.worker)).toEqual({
      one: null, list: [a.worker], batch: [a.worker], pm: null, pmBatch: 0,
    });
    expect(await seen(b.companyId, b.scopes.ceo)).toEqual({ one: null, list: [], batch: [], pm: null, pmBatch: 0 });
    await inUnit(a.companyId, async (uow) => {
      expect((await workers.listWorkerProfiles(uow, a.scopes.ceo, all[0]!, 10)).map((r) => r.userId)).toEqual([all[1]]);
      expect(await workers.listWorkerProfiles(uow, a.scopes.ceo, null, 1)).toHaveLength(1);
      expect(await workers.findWorkerProfiles(uow, a.scopes.ceo, [])).toEqual([]);
      expect(await pms.findPmProfiles(uow, a.scopes.ceo, [])).toEqual([]);
    });
  });

  it("are updated only within the scope", async () => {
    const { a, b } = await world();
    const stored = async () =>
      (await owner(
        `SELECT w.classification, w.profile_label, p.profile_label AS pm_label FROM operational.worker_profiles w,
                operational.pm_profiles p WHERE w.user_id = $1 AND p.user_id = $2`,
        [a.worker, a.pm],
      ))[0];
    await inUnit(a.companyId, async (uow) => {
      await workers.updateWorkerProfile(uow, a.scopes.ceo, a.worker, { classification: "contractor" });
      await workers.updateWorkerProfile(uow, a.scopes.ceo, a.worker, { profileLabel: new ProfileLabel("Van") });
      await pms.updatePmProfile(uow, a.scopes.ceo, a.pm, null);
    });
    expect(await stored()).toEqual({ classification: "contractor", profile_label: "Van", pm_label: null });
    await expect(
      inUnit(b.companyId, (uow) => workers.updateWorkerProfile(uow, b.scopes.ceo, a.worker, { profileLabel: null })),
    ).rejects.toThrow("wrote 0");
    await expect(
      inUnit(b.companyId, (uow) => pms.updatePmProfile(uow, b.scopes.ceo, a.pm, new ProfileLabel("x"))),
    ).rejects.toThrow("wrote 0");
    await expect(
      inUnit(a.companyId, (uow) => pms.updatePmProfile(uow, a.scopes.worker, a.pm, new ProfileLabel("x"))),
    ).rejects.toThrow("wrote 0");
    expect(await stored()).toEqual({ classification: "contractor", profile_label: "Van", pm_label: null });
  });
});
