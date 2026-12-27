import { eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { SiteContactRepository, SiteRepository } from "../domain/repositories";
import { LOCK_STRENGTH } from "./locks";
import { siteContacts, sites } from "./schema";

// Sites and their contacts. Inserts are SQL templates because the grants are column by column.
// `ON CONFLICT DO NOTHING` names no target: a site has two unique keys, and both hold its id.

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
    await uow.tx
      .select({ siteId: sites.siteId })
      .from(sites)
      .where(tenantWhere(sites, uow.context, eq(sites.siteId, siteId)))
      .for(LOCK_STRENGTH[lock]);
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
};
