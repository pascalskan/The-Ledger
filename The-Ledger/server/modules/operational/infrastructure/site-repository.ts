import { asc, eq, gt, isNotNull, ne, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { ClientId, ContactId, SiteId, UserId } from "../domain/ids";
import type { SiteContactRecord, SiteRecord } from "../domain/records";
import type { SiteContactRepository, SiteRepository } from "../domain/repositories";
import type { ContactKind, SiteStatus, SiteType } from "../domain/site";
import { LOCK_STRENGTH } from "./locks";
import { siteContacts, sites } from "./schema";
import { accountsIn, anyOf, onlyRow } from "./scoped";

// Sites and their contacts. Inserts are SQL templates because the grants are column by column.
// `ON CONFLICT DO NOTHING` names no target: a site has two unique keys, and both hold its id.

function toSite(row: typeof sites.$inferSelect): SiteRecord {
  const { addressStreet, addressCity, addressPostcode, addressCountry, latitude, longitude, companyId, ...rest } = row;
  void companyId;
  return {
    ...rest,
    siteId: row.siteId as SiteId,
    clientId: row.clientId as ClientId,
    siteType: row.siteType as SiteType,
    status: row.status as SiteStatus,
    assignedPmId: row.assignedPmId as UserId | null,
    archivedBy: row.archivedBy as UserId | null,
    createdBy: row.createdBy as UserId,
    address: { street: addressStreet, city: addressCity, postcode: addressPostcode, country: addressCountry },
    coordinates: latitude === null || longitude === null ? null : { latitude, longitude },
  };
}

function toContact(row: typeof siteContacts.$inferSelect): SiteContactRecord {
  const { companyId, ...rest } = row;
  void companyId;
  return {
    ...rest,
    contactId: row.contactId as ContactId,
    siteId: row.siteId as SiteId,
    kind: row.kind as ContactKind,
    removedBy: row.removedBy as UserId | null,
    createdBy: row.createdBy as UserId,
  };
}

const theSite = (uow: UnitOfWork, scope: Scope, siteId: SiteId) =>
  tenantWhere(sites, uow.context, accountsIn(uow, scope), eq(sites.siteId, siteId));

const theContact = (uow: UnitOfWork, scope: Scope, contactId: ContactId) =>
  tenantWhere(siteContacts, uow.context, accountsIn(uow, scope), eq(siteContacts.contactId, contactId));

export const siteRepository: SiteRepository<UnitOfWork> = {
  async insertSite(uow, site) {
    const row = tenantValues(sites, uow.context, {
      siteId: site.siteId,
      clientId: site.clientId,
      name: site.name.value,
      addressStreet: site.address.street,
      addressCity: site.address.city,
      addressPostcode: site.address.postcode,
      addressCountry: site.address.country,
      siteType: site.siteType,
      assignedPmId: site.assignedPmId,
      accessNotes: site.accessNotes?.value ?? null,
      latitude: site.coordinates?.latitude ?? null,
      longitude: site.coordinates?.longitude ?? null,
      createdBy: site.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${sites}
            (company_id, site_id, client_id, name, address_street, address_city, address_postcode,
             address_country, site_type, assigned_pm_id, access_notes, latitude, longitude, created_by)
          VALUES (${row.companyId}, ${row.siteId}, ${row.clientId}, ${row.name}, ${row.addressStreet},
                  ${row.addressCity}, ${row.addressPostcode}, ${row.addressCountry}, ${row.siteType},
                  ${row.assignedPmId}, ${row.accessNotes}, ${row.latitude}, ${row.longitude}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING site_id`,
    );
    return result.rows.length === 1;
  },

  async lockSite(uow, siteId, lock) {
    const locked = await uow.tx
      .select({ siteId: sites.siteId })
      .from(sites)
      .where(tenantWhere(sites, uow.context, eq(sites.siteId, siteId)))
      .for(LOCK_STRENGTH[lock]);
    return locked.length === 1;
  },

  async findSite(uow, scope, siteId) {
    const [row] = await uow.tx.select().from(sites).where(theSite(uow, scope, siteId));
    return row === undefined ? null : toSite(row);
  },

  async listSites(uow, scope, { clientId, status, assignedPmId, unavailablePmIds }, after, limit) {
    const rows = await uow.tx
      .select()
      .from(sites)
      .where(
        tenantWhere(
          sites,
          uow.context,
          accountsIn(uow, scope),
          clientId === undefined ? undefined : eq(sites.clientId, clientId),
          status === undefined ? undefined : eq(sites.status, status),
          assignedPmId === undefined ? undefined : eq(sites.assignedPmId, assignedPmId),
          unavailablePmIds === undefined ? undefined : anyOf(sites.assignedPmId, unavailablePmIds),
          unavailablePmIds === undefined ? undefined : ne(sites.status, "archived"),
          after === null ? undefined : gt(sites.siteId, after),
        ),
      )
      .orderBy(asc(sites.siteId))
      .limit(limit);
    return rows.map(toSite);
  },

  async listSitePmIds(uow, scope) {
    const rows = await uow.tx
      .selectDistinct({ userId: sites.assignedPmId })
      .from(sites)
      .where(
        tenantWhere(
          sites,
          uow.context,
          accountsIn(uow, scope),
          isNotNull(sites.assignedPmId),
          ne(sites.status, "archived"),
        ),
      );
    return rows.map((row) => row.userId as UserId);
  },

  async updateSite(uow, scope, siteId, change) {
    const { address, coordinates } = change;
    onlyRow(
      await uow.tx
        .update(sites)
        // Drizzle leaves out a column whose value is undefined.
        .set({
          name: change.name?.value,
          addressStreet: address?.street,
          addressCity: address?.city,
          addressPostcode: address?.postcode,
          addressCountry: address?.country,
          siteType: change.siteType,
          status: change.status,
          assignedPmId: change.assignedPmId,
          accessNotes: change.accessNotes === undefined ? undefined : (change.accessNotes?.value ?? null),
          latitude: coordinates === undefined ? undefined : (coordinates?.latitude ?? null),
          longitude: coordinates === undefined ? undefined : (coordinates?.longitude ?? null),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(theSite(uow, scope, siteId))
        .returning({ siteId: sites.siteId }),
    );
  },

  async archiveSite(uow, scope, siteId, archivedBy) {
    onlyRow(
      await uow.tx
        .update(sites)
        .set({ status: "archived", archivedAt: sql`clock_timestamp()`, archivedBy, updatedAt: sql`clock_timestamp()` })
        .where(theSite(uow, scope, siteId))
        .returning({ siteId: sites.siteId }),
    );
  },

  async readSiteContexts(uow, scope, siteIds) {
    if (siteIds.length === 0) return [];
    const rows = await uow.tx
      .select({ siteId: sites.siteId, status: sites.status, assignedPmId: sites.assignedPmId })
      .from(sites)
      .where(tenantWhere(sites, uow.context, accountsIn(uow, scope), anyOf(sites.siteId, siteIds)));
    return rows.map((row) => ({
      siteId: row.siteId as SiteId,
      status: row.status as SiteStatus,
      assignedPmId: row.assignedPmId as UserId | null,
    }));
  },
};

export const siteContactRepository: SiteContactRepository<UnitOfWork> = {
  async insertContact(uow, contact) {
    const row = tenantValues(siteContacts, uow.context, {
      contactId: contact.contactId,
      siteId: contact.siteId,
      kind: contact.kind,
      name: contact.name.value,
      role: contact.role?.value ?? null,
      phone: contact.phone?.value ?? null,
      email: contact.email?.value ?? null,
      createdBy: contact.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${siteContacts}
            (company_id, contact_id, site_id, kind, name, role, phone, email, created_by)
          VALUES (${row.companyId}, ${row.contactId}, ${row.siteId}, ${row.kind}, ${row.name}, ${row.role},
                  ${row.phone}, ${row.email}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING contact_id`,
    );
    return result.rows.length === 1;
  },

  async findContact(uow, scope, contactId) {
    const [row] = await uow.tx.select().from(siteContacts).where(theContact(uow, scope, contactId));
    return row === undefined ? null : toContact(row);
  },

  async listContacts(uow, scope, siteId) {
    const rows = await uow.tx
      .select()
      .from(siteContacts)
      .where(tenantWhere(siteContacts, uow.context, accountsIn(uow, scope), eq(siteContacts.siteId, siteId)))
      .orderBy(asc(siteContacts.contactId));
    return rows.map(toContact);
  },

  async updateContact(uow, scope, contactId, change) {
    onlyRow(
      await uow.tx
        .update(siteContacts)
        .set({
          kind: change.kind,
          name: change.name?.value,
          role: change.role === undefined ? undefined : (change.role?.value ?? null),
          phone: change.phone === undefined ? undefined : (change.phone?.value ?? null),
          email: change.email === undefined ? undefined : (change.email?.value ?? null),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(theContact(uow, scope, contactId))
        .returning({ contactId: siteContacts.contactId }),
    );
  },

  async removeContact(uow, scope, contactId, removedBy) {
    onlyRow(
      await uow.tx
        .update(siteContacts)
        .set({ removedAt: sql`clock_timestamp()`, removedBy, updatedAt: sql`clock_timestamp()` })
        .where(theContact(uow, scope, contactId))
        .returning({ contactId: siteContacts.contactId }),
    );
  },
};
