import { describe, expect, it } from "vitest";
import { marker, operationalHarness, refusal, uuid, type Person } from "../use-case-harness.test";
import { createClient, getClient, listClients, setClientStatus, updateClient } from "./client-service";
import { addContact, removeContact, updateContact } from "./contact-service";
import { listClientAddresses, listSiteAddresses } from "./previous-address-service";
import { changeSitePm, createSite, getSite, listSites, setSiteStatus, updateSite } from "./site-service";

// UC3-01 to 07 and 09 to 11, Q3-01 to 04, 19 and 20, against the real database.

const h = operationalHarness();
type Company = Awaited<ReturnType<typeof h.company>>;

const newClient = (who: Person, fields: Record<string, unknown> = {}) =>
  createClient(h.deps(), h.as(who), { clientId: uuid(), name: "Acme", ...fields });
const editClient = (who: Person, clientId: string, fields: Record<string, unknown>) =>
  updateClient(h.deps(), h.as(who), clientId, fields);
const clientStatus = (who: Person, clientId: string, status: string) =>
  setClientStatus(h.deps(), h.as(who), clientId, { status });
const address = { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" };
const newSite = (who: Person, clientId: string, fields: Record<string, unknown> = {}) =>
  createSite(h.deps(), h.as(who), { siteId: uuid(), clientId, name: "Depot", address, siteType: "office", ...fields });
const editSite = (who: Person, siteId: string, fields: Record<string, unknown>) =>
  updateSite(h.deps(), h.as(who), siteId, fields);
const sitePm = (who: Person, siteId: string, assignedPmId: string | null) =>
  changeSitePm(h.deps(), h.as(who), siteId, { assignedPmId });
const newContact = (who: Person, siteId: string, fields: Record<string, unknown> = {}) =>
  addContact(h.deps(), h.as(who), siteId, { contactId: uuid(), kind: "site", name: "Sam", ...fields });

const archive = (c: Company, siteId: string) =>
  h.owner(
    "UPDATE operational.sites SET status = 'archived', archived_at = clock_timestamp(), archived_by = $2 WHERE site_id = $1",
    [siteId, c.ceo.userId],
  );

/** Everything written for the company, to show that a refused or repeated command wrote nothing. */
async function state(c: Company) {
  const rows = [];
  for (const table of ["clients", "sites", "site_contacts", "previous_addresses"]) {
    rows.push(await h.owner(`SELECT * FROM operational.${table} WHERE company_id = $1 ORDER BY 1, 2`, [c.companyId]));
  }
  return { rows, audit: h.audit(c.companyId).length, events: h.events(c.companyId).length };
}

async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await state(c)).toEqual(before);
}

describe("creating a client", () => {
  it("writes the row, one audit entry and one event, and answers a repeat with the row as it is", async () => {
    const c = await h.company();
    const clientId = uuid();
    const { client, created } = await newClient(c.pm, { clientId, billingAddress: "Old road", paymentTermsDays: 30 });
    expect(created).toBe(true);
    expect(client).toMatchObject({
      clientId, name: "Acme", status: "active", email: null, phone: null, billingAddress: "Old road",
      paymentTermsDays: 30, mayChange: true,
    });
    expect(h.audit(c.companyId)).toEqual([
      expect.objectContaining({
        entryType: "client_created", sourceObjectType: "Client", sourceObjectId: clientId, clientId,
        newValue: { status: "active", paymentTermsDays: 30 }, actorId: c.pm.userId,
      }),
    ]);
    expect(h.events(c.companyId)).toEqual([{ eventType: "ClientCreated", payload: { clientId } }]);

    await editClient(c.ceo, clientId, { name: "Renamed" });
    const before = await state(c);
    const repeat = await newClient(c.pm, { clientId, name: "Acme" });
    expect([repeat.created, repeat.client.name]).toEqual([false, "Renamed"]);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "ID_IN_USE", () => newClient(c.otherPm, { clientId }));
  });

  it("is for a CEO or PM, and an id is a company's own", async () => {
    const [a, b] = [await h.company(), await h.company()];
    await unchanged(a, "FORBIDDEN", () => newClient(a.worker));
    const clientId = uuid();
    expect((await newClient(a.ceo, { clientId })).created).toBe(true);
    expect((await newClient(b.ceo, { clientId })).created).toBe(true);
  });

  it("refuses a user who is no longer what the token says", async () => {
    const c = await h.company();
    const gone = await h.user(c.companyId, "pm", "deactivated");
    await unchanged(c, "FORBIDDEN", () => newClient(gone));
    await unchanged(c, "FORBIDDEN", () => newClient({ ...c.worker, role: "pm" }));
  });

  it("refuses an unknown field and a bad value, naming the field", async () => {
    const c = await h.company();
    await unchanged(c, "VALIDATION_ERROR", () => newClient(c.ceo, { status: "inactive" }));
    await unchanged(c, "InvalidValueError email format", () => newClient(c.ceo, { email: "no" }));
    await unchanged(c, "InvalidValueError paymentTermsDays out_of_range", () => newClient(c.ceo, { paymentTermsDays: 366 }));
  });

  it("changes nothing if the audit or the event cannot be written", async () => {
    const c = await h.company();
    for (const failing of ["audit", "events"] as const) {
      h.state.failing = failing;
      try {
        await unchanged(c, "Error", () => newClient(c.ceo));
      } finally {
        h.state.failing = undefined;
      }
    }
  });
});

describe("changing a client", () => {
  it("writes what differs, keeps the old billing address, and records names and payment terms only", async () => {
    const c = await h.company();
    const [old, next, email] = [marker("road"), marker("lane"), `${marker("mail")}@b.co`];
    const { client } = await newClient(c.pm, { billingAddress: old, paymentTermsDays: 30 });
    const id = client.clientId;
    const start = h.audit(c.companyId).length;

    const updated = await editClient(c.pm, id, { name: "Acme", billingAddress: next, email, paymentTermsDays: 14 });
    expect(updated).toMatchObject({ name: "Acme", billingAddress: next, email, paymentTermsDays: 14 });
    const [entry] = h.audit(c.companyId).slice(start);
    expect(entry).toMatchObject({
      entryType: "client_updated",
      previousValue: { paymentTermsDays: 30 },
      newValue: { changedFields: ["email", "billingAddress", "paymentTermsDays"], paymentTermsDays: 14 },
    });
    for (const secret of [old, next, email]) expect(JSON.stringify(h.audit(c.companyId))).not.toContain(secret);

    const before = await state(c);
    await editClient(c.pm, id, { billingAddress: ` ${next} `, name: "Acme" });
    await editClient(c.pm, id, {});
    expect(await state(c)).toEqual(before);

    await editClient(c.ceo, id, { billingAddress: null });
    await editClient(c.ceo, id, { billingAddress: old });
    const history = await listClientAddresses(h.deps(), h.as(c.otherPm), id, {});
    expect(history.data.map((row) => ("billingAddress" in row ? row.billingAddress : null))).toEqual([next, old]);
    expect(history.data[0]!.replacedBy).toEqual({ userId: c.ceo.userId, displayName: "Ada", archived: false });
  });

  it("keeps nothing of a change whose audit entry fails", async () => {
    const c = await h.company();
    const { client } = await newClient(c.ceo, { billingAddress: "Here" });
    h.state.failing = "audit";
    try {
      await unchanged(c, "Error", () => editClient(c.ceo, client.clientId, { billingAddress: "There" }));
    } finally {
      h.state.failing = undefined;
    }
  });

  it("switches it off and on, once each", async () => {
    const c = await h.company();
    const { client } = await newClient(c.pm);
    expect((await clientStatus(c.pm, client.clientId, "inactive")).status).toBe("inactive");
    const before = await state(c);
    await clientStatus(c.pm, client.clientId, "inactive");
    expect(await state(c)).toEqual(before);
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "client_status_changed", previousValue: { status: "active" }, newValue: { status: "inactive" },
    });
    // An inactive client can still be edited, and takes no new site.
    await editClient(c.pm, client.clientId, { name: "Off" });
    await unchanged(c, "NOT_ELIGIBLE", () => newSite(c.pm, client.clientId));
  });

  it("counts each switch off in switch_offs, and nothing else moves it (Phase 6a section 4.3)", async () => {
    const c = await h.company();
    const { client } = await newClient(c.pm);
    const count = async () => {
      const [row] = await h.owner("SELECT switch_offs FROM operational.clients WHERE client_id = $1", [client.clientId]);
      return (row as { switch_offs: number }).switch_offs;
    };
    const seen: number[] = [await count()];
    for (const status of ["active", "inactive", "inactive", "active", "inactive"]) {
      expect(await clientStatus(c.pm, client.clientId, status)).not.toHaveProperty("switchOffs");
      seen.push(await count());
    }
    await editClient(c.pm, client.clientId, { name: "Off" });
    seen.push(await count());
    expect(seen).toEqual([0, 0, 1, 1, 1, 2, 2]);
  });

  it("is refused to a PM with no right, and 404 to another company", async () => {
    const [c, b] = [await h.company(), await h.company()];
    const { client } = await newClient(c.ceo);
    await unchanged(c, "FORBIDDEN", () => editClient(c.pm, client.clientId, { name: "Theirs" }));
    await unchanged(c, "FORBIDDEN", () => clientStatus(c.pm, client.clientId, "active"));
    await unchanged(c, "NOT_FOUND", () => editClient(b.ceo, client.clientId, { name: "Theirs" }));
    await unchanged(c, "NOT_FOUND", () => editClient(c.ceo, uuid(), { name: "Theirs" }));
    await unchanged(c, "FORBIDDEN", () => editClient(c.worker, client.clientId, { name: "Theirs" }));
    await unchanged(c, "VALIDATION_ERROR", () => editClient(c.ceo, client.clientId, { name: null }));
  });

  it("is open to the PM of a current site, and shown so by mayChange", async () => {
    const c = await h.company();
    const { client } = await newClient(c.ceo);
    const id = client.clientId;
    const may = async (who: Person) => {
      const one = await getClient(h.deps(), h.as(who), id);
      const list = await listClients(h.deps(), h.as(who), {});
      expect(list.data.find((row) => row.clientId === id)).toEqual(one);
      return one.mayChange;
    };
    expect([await may(c.ceo), await may(c.pm)]).toEqual([true, false]);
    const { site } = await newSite(c.ceo, id, { assignedPmId: c.pm.userId });
    expect([await may(c.pm), await may(c.otherPm)]).toEqual([true, false]);
    await editClient(c.pm, id, { name: "Mine now" });
    await archive(c, site.siteId);
    expect(await may(c.pm)).toBe(false);
    await unchanged(c, "FORBIDDEN", () => clientStatus(c.pm, id, "inactive"));
  });

  it("lists by id in pages, by status, and refuses a worker", async () => {
    const c = await h.company();
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push((await newClient(c.ceo)).client.clientId);
    ids.sort();
    const first = await listClients(h.deps(), h.as(c.pm), { limit: "2" });
    expect(first.data.map((row) => row.clientId)).toEqual(ids.slice(0, 2));
    const second = await listClients(h.deps(), h.as(c.pm), { limit: "2", cursor: first.pagination.nextCursor! });
    expect([second.data.map((row) => row.clientId), second.pagination.hasMore]).toEqual([ids.slice(2), false]);
    await clientStatus(c.ceo, ids[0]!, "inactive");
    expect((await listClients(h.deps(), h.as(c.ceo), { status: "inactive" })).data).toHaveLength(1);
    expect(await refusal(listClients(h.deps(), h.as(c.worker), {}))).toBe("FORBIDDEN");
    expect(await refusal(getClient(h.deps(), h.as(c.worker), ids[0]))).toBe("FORBIDDEN");
    expect(await refusal(listClients(h.deps(), h.as(c.ceo), { name: "x" }))).toBe("VALIDATION_ERROR");
  });
});

describe("creating a site", () => {
  async function world() {
    const c = await h.company();
    const clientId = (await newClient(c.pm)).client.clientId;
    return { c, clientId };
  }

  it("is the PM's own, whether they name themselves or nobody", async () => {
    const { c, clientId } = await world();
    for (const fields of [{}, { assignedPmId: c.pm.userId }]) {
      const { site, created } = await newSite(c.pm, clientId, fields);
      expect(created).toBe(true);
      expect(site.assignedPm).toEqual({ userId: c.pm.userId, displayName: "Ada", archived: false });
    }
    await unchanged(c, "FORBIDDEN", () => newSite(c.pm, clientId, { assignedPmId: null }));
    await unchanged(c, "FORBIDDEN", () => newSite(c.pm, clientId, { assignedPmId: c.otherPm.userId }));
    await unchanged(c, "FORBIDDEN", () => newSite(c.otherPm, clientId));
  });

  it("writes the row, the audit entry and the event, once", async () => {
    const { c, clientId } = await world();
    const siteId = uuid();
    const notes = marker("code");
    const start = h.audit(c.companyId).length;
    const { site } = await newSite(c.ceo, clientId, { siteId, accessNotes: notes, latitude: 1.5, longitude: -2 });
    expect(site).toMatchObject({
      siteId, clientId, name: "Depot", address, siteType: "office", status: "active", assignedPm: null,
      accessNotes: notes, latitude: 1.5, longitude: -2, archivedAt: null,
    });
    expect(h.audit(c.companyId).slice(start)).toEqual([
      expect.objectContaining({
        entryType: "site_created", siteId, clientId, newValue: { status: "active", siteType: "office", assignedPmId: null },
      }),
    ]);
    expect(JSON.stringify(h.audit(c.companyId))).not.toContain(notes);
    expect(h.events(c.companyId).at(-1)).toEqual({ eventType: "SiteCreated", payload: { siteId, clientId } });

    const before = await state(c);
    expect((await newSite(c.ceo, clientId, { siteId })).created).toBe(false);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "ID_IN_USE", () => newSite(c.pm, clientId, { siteId }));
    const other = (await newClient(c.ceo)).client.clientId;
    await unchanged(c, "ID_IN_USE", () => newSite(c.ceo, other, { siteId }));
  });

  it("refuses an unknown client, a user who cannot manage, and latitude alone", async () => {
    const { c, clientId } = await world();
    const b = await h.company();
    await unchanged(c, "NOT_FOUND", () => newSite(c.ceo, uuid()));
    await unchanged(b, "NOT_FOUND", () => newSite(b.ceo, clientId));
    await unchanged(c, "NOT_FOUND", () => newSite(c.ceo, clientId, { assignedPmId: b.pm.userId }));
    const gone = await h.user(c.companyId, "pm", "deactivated");
    await unchanged(c, "NOT_ELIGIBLE", () => newSite(c.ceo, clientId, { assignedPmId: gone.userId }));
    await unchanged(c, "NOT_ELIGIBLE", () => newSite(c.ceo, clientId, { assignedPmId: c.worker.userId }));
    await unchanged(c, "InvalidValueError longitude required", () => newSite(c.ceo, clientId, { latitude: 1 }));
    const invited = await h.user(c.companyId, "pm", "invited");
    expect((await newSite(c.ceo, clientId, { assignedPmId: invited.userId })).created).toBe(true);
    expect((await newSite(c.ceo, clientId, { assignedPmId: c.ceo.userId })).created).toBe(true);
  });
});

describe("a row that appears between the lock and the read", () => {
  /** The dependencies, where the row is committed by another connection just after a lock found none. */
  const appearing = (make: () => Promise<unknown>) => {
    const real = h.deps();
    const then = async (locked: Promise<boolean>) => {
      const held = await locked;
      if (!held) await make();
      return held;
    };
    return {
      ...real,
      clients: { ...real.clients, lockClient: (...args: Parameters<typeof real.clients.lockClient>) => then(real.clients.lockClient(...args)) },
      sites: { ...real.sites, lockSite: (...args: Parameters<typeof real.sites.lockSite>) => then(real.sites.lockSite(...args)) },
      workers: {
        ...real.workers,
        lockWorkerProfile: (...args: Parameters<typeof real.workers.lockWorkerProfile>) =>
          then(real.workers.lockWorkerProfile(...args)),
      },
    };
  };
  const late = (c: Company, clientId: string) => addClient(c.companyId, clientId, c.ceo.userId);

  it("is 404 to an edit and to a create under it, and nothing is written", async () => {
    const c = await h.company();
    const edited = uuid();
    const deps = appearing(() => late(c, edited));
    expect(await refusal(updateClient(deps, h.as(c.ceo), edited, { name: "Taken" }))).toBe("NOT_FOUND");
    expect(await h.owner("SELECT name FROM operational.clients WHERE client_id = $1", [edited])).toEqual([{ name: "Late" }]);

    const parent = uuid();
    const later = appearing(() => late(c, parent));
    const site = { siteId: uuid(), clientId: parent, name: "Depot", address, siteType: "office" };
    expect(await refusal(createSite(later, h.as(c.ceo), site))).toBe("NOT_FOUND");
    expect(h.audit(c.companyId)).toEqual([]);
  });

  it("is 404 to an edit of a late site and to a contact on it", async () => {
    const c = await h.company();
    const clientId = uuid();
    await late(c, clientId);
    for (const change of [
      (deps: ReturnType<typeof appearing>, id: string) => updateSite(deps, h.as(c.ceo), id, { name: "Taken" }),
      (deps: ReturnType<typeof appearing>, id: string) =>
        addContact(deps, h.as(c.ceo), id, { contactId: uuid(), kind: "site", name: "Sam" }),
    ]) {
      const siteId = uuid();
      const deps = appearing(() => insertSiteAs(c, clientId, siteId, c.ceo.userId));
      expect(await refusal(change(deps, siteId))).toBe("NOT_FOUND");
      expect(await h.owner("SELECT name FROM operational.sites WHERE site_id = $1", [siteId])).toEqual([{ name: "Late" }]);
    }
    expect(await h.owner("SELECT 1 FROM operational.site_contacts WHERE company_id = $1", [c.companyId])).toEqual([]);
    expect(h.audit(c.companyId)).toEqual([]);
  });

  it("is 404 to a rate for a late worker profile", async () => {
    const c = await h.company();
    const deps = appearing(() => insertProfileAs(c, c.worker.userId, c.ceo.userId));
    expect(await refusal(h.staff(deps).setBaseRate(h.as(c.ceo), c.worker.userId, { rate: "2.00" }))).toBe("NOT_FOUND");
    expect(await h.owner("SELECT rate FROM operational.worker_rates WHERE company_id = $1", [c.companyId])).toEqual([
      { rate: "1.00" },
    ]);
    expect(h.audit(c.companyId)).toEqual([]);
  });
});

/** Rows written as the owner, as another connection that got there first would. */
const addClient = (companyId: string, clientId: string, createdBy: string) =>
  h.owner("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Late', $3)", [
    companyId,
    clientId,
    createdBy,
  ]);

const insertSiteAs = (c: Company, clientId: string, siteId: string, createdBy: string) =>
  h.owner(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by)
     VALUES ($1, $2, $3, 'Late', 'S', 'C', 'P', 'GB', 'other', $4)`,
    [c.companyId, siteId, clientId, createdBy],
  );

async function insertProfileAs(c: Company, userId: string, createdBy: string) {
  await h.owner(
    "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)",
    [c.companyId, userId, createdBy],
  );
  await h.owner(
    "INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by) VALUES ($1, gen_random_uuid(), $2, 1, 'GBP', $3)",
    [c.companyId, userId, createdBy],
  );
}

describe("an insert lost to another user's", () => {
  it("is ID_IN_USE or PROFILE_EXISTS, with no audit entry and no event", async () => {
    const c = await h.company();
    const other = await h.user(c.companyId, "ceo");
    const clientId = uuid();
    await addClient(c.companyId, clientId, c.ceo.userId);
    const siteId = uuid();
    await insertSiteAs(c, clientId, siteId, c.ceo.userId);
    const real = h.deps();
    /** `insert` finds the id taken: the other's row is committed just before it. */
    const lost = <A extends unknown[], R>(insert: (...args: A) => Promise<R>, first: () => Promise<unknown>) =>
      async (...args: A) => {
        await first();
        return insert(...args);
      };
    const [newClientId, newSiteId, contactId] = [uuid(), uuid(), uuid()];
    const deps = {
      ...real,
      clients: {
        ...real.clients,
        insertClient: lost(real.clients.insertClient, () => addClient(c.companyId, newClientId, other.userId)),
      },
      sites: { ...real.sites, insertSite: lost(real.sites.insertSite, () => insertSiteAs(c, clientId, newSiteId, other.userId)) },
      contacts: {
        ...real.contacts,
        insertContact: lost(real.contacts.insertContact, () =>
          h.owner(
            "INSERT INTO operational.site_contacts (company_id, contact_id, site_id, kind, name, created_by) VALUES ($1, $2, $3, 'site', 'Late', $4)",
            [c.companyId, contactId, siteId, other.userId],
          ),
        ),
      },
      workers: {
        ...real.workers,
        insertWorkerProfile: lost(real.workers.insertWorkerProfile, () => insertProfileAs(c, c.worker.userId, other.userId)),
      },
    };
    const site = { siteId: newSiteId, clientId, name: "Depot", address, siteType: "office" };
    const profile = { userId: c.worker.userId, classification: "employee", rate: "1.00" };
    expect(await refusal(createClient(deps, h.as(c.ceo), { clientId: newClientId, name: "Acme" }))).toBe("ID_IN_USE");
    expect(await refusal(createSite(deps, h.as(c.ceo), site))).toBe("ID_IN_USE");
    expect(await refusal(addContact(deps, h.as(c.ceo), siteId, { contactId, kind: "site", name: "Sam" }))).toBe("ID_IN_USE");
    expect(await refusal(h.staff(deps).createWorkerProfile(h.as(c.ceo), profile))).toBe("PROFILE_EXISTS");
    expect(h.audit(c.companyId)).toEqual([]);
    expect(h.events(c.companyId)).toEqual([]);
  });
});

describe("a role changed while a command waits", () => {
  it("refuses the CEO made a PM before the user row is theirs, and writes nothing (G3-22)", async () => {
    const c = await h.company();
    const { client } = await newClient(c.ceo);
    // A company keeps an active CEO, so another one stays.
    await h.user(c.companyId, "ceo");
    const before = await state(c);
    // Another unit of the CEO's holds their user row, so the edit has to wait for it. The edit is
    // started outside that unit: one unit does not open inside another.
    let locked!: (pid: number) => void;
    let release!: () => void;
    const taken = new Promise<number>((resolve) => (locked = resolve));
    const until = new Promise<void>((resolve) => (release = resolve));
    const holder = h.deps().run(h.as(c.ceo), async (uow) => {
      await h.deps().authority.lockAndConfirm(uow, ["ceo"]);
      const { rows } = await uow.tx.execute<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      locked(rows[0]!.pid);
      await until;
    });
    const holderPid = await taken;
    const edit = refusal(editClient(c.ceo, client.clientId, { name: "Taken" }));
    try {
      // The role changes only once the edit is seen waiting for this holder. The wait is shorter than
      // the lock timeout, after which the edit would give up.
      await expect
        .poll(
          async () => {
            const [{ waiting }] = await h.owner<{ waiting: number }>(
              "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))",
              [holderPid],
            );
            return waiting;
          },
          { timeout: 3000 },
        )
        .toBe(1);
      await h.owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [c.ceo.userId]);
    } finally {
      release();
      await holder;
    }
    expect(await edit).toBe("FORBIDDEN");
    expect(await state(c)).toEqual(before);
  });
});

describe("changing a site", () => {
  async function world() {
    const c = await h.company();
    const clientId = (await newClient(c.ceo)).client.clientId;
    const siteId = (await newSite(c.ceo, clientId, { assignedPmId: c.pm.userId })).site.siteId;
    return { c, clientId, siteId };
  }

  it("writes what differs, keeps the old address and records field names", async () => {
    const { c, siteId } = await world();
    const moved = { ...address, street: marker("street") };
    const start = h.audit(c.companyId).length;
    const site = await editSite(c.pm, siteId, { address: moved, siteType: "retail", name: "Depot" });
    expect([site.address, site.siteType]).toEqual([moved, "retail"]);
    expect(h.audit(c.companyId).slice(start)).toEqual([
      expect.objectContaining({
        entryType: "site_updated",
        previousValue: { siteType: "office" },
        newValue: { changedFields: ["address", "siteType"], siteType: "retail" },
      }),
    ]);
    const log = JSON.stringify(h.audit(c.companyId));
    expect(log).not.toContain(moved.street);
    expect(log).not.toContain(address.street);

    const before = await state(c);
    await editSite(c.pm, siteId, { address: moved, accessNotes: null, latitude: null, longitude: null });
    expect(await state(c)).toEqual(before);

    const history = await listSiteAddresses(h.deps(), h.as(c.otherPm), siteId, {});
    expect(history.data).toEqual([expect.objectContaining({ address })]);
    expect(await refusal(listSiteAddresses(h.deps(), h.as(c.worker), siteId, {}))).toBe("FORBIDDEN");
    expect(await refusal(listSiteAddresses(h.deps(), h.as(c.ceo), uuid(), {}))).toBe("NOT_FOUND");
  });

  it("is refused to a PM who is not its PM, and 404 to another company", async () => {
    const { c, siteId } = await world();
    const b = await h.company();
    await unchanged(c, "FORBIDDEN", () => editSite(c.otherPm, siteId, { name: "Theirs" }));
    await unchanged(c, "FORBIDDEN", () => setSiteStatus(h.deps(), h.as(c.otherPm), siteId, { status: "active" }));
    await unchanged(c, "NOT_FOUND", () => editSite(b.ceo, siteId, { name: "Theirs" }));
    await unchanged(c, "VALIDATION_ERROR", () => editSite(c.pm, siteId, { assignedPmId: c.otherPm.userId }));
    await unchanged(c, "VALIDATION_ERROR", () => editSite(c.pm, siteId, { latitude: 1 }));
    await unchanged(c, "InvalidValueError status format", () =>
      setSiteStatus(h.deps(), h.as(c.ceo), siteId, { status: "archived" }),
    );
  });

  it("switches it off and on with an event", async () => {
    const { c, clientId, siteId } = await world();
    const set = (status: string) => setSiteStatus(h.deps(), h.as(c.pm), siteId, { status });
    expect((await set("inactive")).status).toBe("inactive");
    expect(h.events(c.companyId).at(-1)).toEqual({
      eventType: "SiteStatusChanged",
      payload: { siteId, clientId, previousStatus: "active", newStatus: "inactive" },
    });
    const before = await state(c);
    await set("inactive");
    expect(await state(c)).toEqual(before);
  });

  it("records a position as latitude and longitude", async () => {
    const { c, siteId } = await world();
    const fields = async (change: Record<string, unknown>) => {
      await editSite(c.pm, siteId, change);
      return (h.audit(c.companyId).at(-1)!.newValue as { changedFields: string[] }).changedFields;
    };
    expect(await fields({ latitude: 1, longitude: 2 })).toEqual(["latitude", "longitude"]);
    expect(await fields({ latitude: 1, longitude: 3 })).toEqual(["longitude"]);
    expect(await fields({ latitude: null, longitude: null })).toEqual(["latitude", "longitude"]);
  });

  it("gives it another PM or none, by the CEO only", async () => {
    const { c, siteId } = await world();
    await unchanged(c, "FORBIDDEN", () => sitePm(c.pm, siteId, c.otherPm.userId));
    await unchanged(c, "NOT_ELIGIBLE", () => sitePm(c.ceo, siteId, c.worker.userId));
    expect((await sitePm(c.ceo, siteId, c.otherPm.userId)).assignedPm?.userId).toBe(c.otherPm.userId);
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "site_pm_reassigned",
      previousValue: { assignedPmId: c.pm.userId },
      newValue: { assignedPmId: c.otherPm.userId },
    });
    await unchanged(c, "FORBIDDEN", () => editSite(c.pm, siteId, { name: "Gone" }));
    expect((await sitePm(c.ceo, siteId, null)).assignedPm).toBeNull();
  });

  it("refuses every change of an archived site, and answers the state it holds", async () => {
    const { c, siteId } = await world();
    const contactId = (await newContact(c.pm, siteId)).contact.contactId;
    await archive(c, siteId);
    for (const who of [c.ceo, c.pm]) {
      await unchanged(c, "SiteArchivedError", () => editSite(who, siteId, { name: "New" }));
      await unchanged(c, "SiteArchivedError", () => setSiteStatus(h.deps(), h.as(who), siteId, { status: "active" }));
      await unchanged(c, "SiteArchivedError", () => newContact(who, siteId));
      await unchanged(c, "SiteArchivedError", () => updateContact(h.deps(), h.as(who), siteId, contactId, { name: "N" }));
      await unchanged(c, "SiteArchivedError", () => removeContact(h.deps(), h.as(who), siteId, contactId));
    }
    await unchanged(c, "SiteArchivedError", () => sitePm(c.ceo, siteId, c.otherPm.userId));
    expect((await editSite(c.pm, siteId, { name: "Depot" })).status).toBe("archived");
    expect((await sitePm(c.ceo, siteId, c.pm.userId)).status).toBe("archived");
  });

  it("answers a contact already removed, on an archived site too", async () => {
    const { c, siteId } = await world();
    const contactId = (await newContact(c.pm, siteId)).contact.contactId;
    const removed = await removeContact(h.deps(), h.as(c.pm), siteId, contactId);
    await archive(c, siteId);
    const before = await state(c);
    expect(await removeContact(h.deps(), h.as(c.pm), siteId, contactId)).toEqual(removed);
    expect(await state(c)).toEqual(before);
  });
});

describe("contacts", () => {
  async function world() {
    const c = await h.company();
    const clientId = (await newClient(c.ceo)).client.clientId;
    const siteId = (await newSite(c.ceo, clientId, { assignedPmId: c.pm.userId })).site.siteId;
    const otherSite = (await newSite(c.ceo, clientId, { assignedPmId: c.pm.userId })).site.siteId;
    return { c, siteId, otherSite };
  }

  it("are added once, edited and removed, with the site's entry naming the contact and no value", async () => {
    const { c, siteId, otherSite } = await world();
    const contactId = uuid();
    const [name, phone] = [marker("person"), "0113 496 0000"];
    const start = h.audit(c.companyId).length;
    const added = await newContact(c.pm, siteId, { contactId, name, phone, kind: "emergency" });
    expect(added).toEqual({
      created: true,
      contact: { contactId, kind: "emergency", name, role: null, phone, email: null, removedAt: null },
    });
    expect((await newContact(c.pm, siteId, { contactId })).created).toBe(false);
    await unchanged(c, "ID_IN_USE", () => newContact(c.ceo, siteId, { contactId }));
    await unchanged(c, "ID_IN_USE", () => newContact(c.pm, otherSite, { contactId }));

    const edited = await updateContact(h.deps(), h.as(c.pm), siteId, contactId, { role: "Porter", phone: null });
    expect(edited).toMatchObject({ role: "Porter", phone: null, name });
    const removed = await removeContact(h.deps(), h.as(c.pm), siteId, contactId);
    expect(removed.removedAt).toBeInstanceOf(Date);

    const before = await state(c);
    expect(await removeContact(h.deps(), h.as(c.ceo), siteId, contactId)).toEqual(removed);
    await updateContact(h.deps(), h.as(c.pm), siteId, contactId, { role: "Porter" });
    expect(await state(c)).toEqual(before);
    await unchanged(c, "INVALID_TRANSITION", () => updateContact(h.deps(), h.as(c.pm), siteId, contactId, { name: "N" }));

    const entries = h.audit(c.companyId).slice(start);
    expect(entries.map((entry) => [entry.entryType, entry.newValue])).toEqual([
      ["site_updated", { contactId, changedFields: ["kind", "name", "phone"] }],
      ["site_updated", { contactId, changedFields: ["role", "phone"] }],
      ["site_updated", { contactId, changedFields: ["removed"] }],
    ]);
    expect(JSON.stringify(entries)).not.toContain(name);
    // The single site read lists removed contacts too; the list of sites carries none.
    expect((await getSite(h.deps(), h.as(c.otherPm), siteId)).contacts).toEqual([removed]);
    expect((await listSites(h.deps(), h.as(c.ceo), {})).data[0]).not.toHaveProperty("contacts");
  });

  it("answer 404 under another site, 403 to a PM without the right", async () => {
    const { c, siteId, otherSite } = await world();
    const contactId = (await newContact(c.pm, siteId)).contact.contactId;
    await unchanged(c, "NOT_FOUND", () => updateContact(h.deps(), h.as(c.pm), otherSite, contactId, { name: "N" }));
    await unchanged(c, "NOT_FOUND", () => removeContact(h.deps(), h.as(c.pm), siteId, uuid()));
    await unchanged(c, "NOT_FOUND", () => newContact(c.ceo, uuid()));
    await unchanged(c, "FORBIDDEN", () => newContact(c.otherPm, siteId));
    await unchanged(c, "FORBIDDEN", () => removeContact(h.deps(), h.as(c.otherPm), siteId, contactId));
  });
});

describe("listing sites", () => {
  it("filters, pages, and shows the CEO the sites whose PM is not at work", async () => {
    const c = await h.company();
    const clientId = (await newClient(c.ceo)).client.clientId;
    const gone = await h.user(c.companyId, "pm");
    const made = async (assignedPmId?: string) =>
      (await newSite(c.ceo, clientId, assignedPmId ? { assignedPmId } : {})).site.siteId;
    const [mine, theirs, none] = [await made(c.pm.userId), await made(gone.userId), await made()];
    const invited = await made((await h.user(c.companyId, "pm", "invited")).userId);
    const moved = await h.user(c.companyId, "pm");
    const demoted = await made(moved.userId);
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [gone.userId]);
    await h.owner("UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1", [moved.userId]);
    const list = async (query: Record<string, string>) =>
      (await listSites(h.deps(), h.as(c.ceo), query)).data.map((row) => row.siteId).sort();

    const all = [mine, theirs, none, invited, demoted].sort();
    expect(await list({})).toEqual(all);
    expect(await list({ managerUnavailable: "true" })).toEqual([theirs, invited, demoted].sort());
    expect(await list({ managerUnavailable: "true", assignedPmId: c.pm.userId })).toEqual([]);
    expect(await list({ assignedPmId: c.pm.userId, clientId })).toEqual([mine]);
    const unavailable = (await listSites(h.deps(), h.as(c.ceo), { managerUnavailable: "true" })).data;
    expect(unavailable.find((row) => row.siteId === theirs)!.assignedPm).toMatchObject({ archived: true });
    const first = await listSites(h.deps(), h.as(c.pm), { limit: "2" });
    const second = await listSites(h.deps(), h.as(c.pm), { limit: "2", cursor: first.pagination.nextCursor! });
    expect([...first.data, ...second.data].map((row) => row.siteId)).toEqual(all.slice(0, 4));
    expect(await refusal(listSites(h.deps(), h.as(c.pm), { managerUnavailable: "false" }))).toBe("FORBIDDEN");
    expect(await refusal(listSites(h.deps(), h.as(c.worker), {}))).toBe("FORBIDDEN");
  });

  it("refuses a cursor that is not a real time", async () => {
    const c = await h.company();
    const clientId = (await newClient(c.ceo)).client.clientId;
    const cursor = Buffer.from(
      JSON.stringify({ replacedAt: "2026-02-30T12:00:00.000000Z", addressId: uuid() }),
    ).toString("base64url");
    expect(await refusal(listClientAddresses(h.deps(), h.as(c.ceo), clientId, { cursor }))).toBe("VALIDATION_ERROR");
  });
});
