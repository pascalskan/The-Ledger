import { desc, eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { UserId } from "../domain/ids";
import type { PreviousAddressRecord } from "../domain/records";
import type { PreviousAddressRepository } from "../domain/repositories";
import { previousAddresses } from "./schema";
import { accountsIn } from "./scoped";

// T3-13. The insert is a SQL template because the grants are column by column.

export const previousAddressRepository: PreviousAddressRepository<UnitOfWork> = {
  async insertPreviousAddress(uow, replaced) {
    const address = "address" in replaced ? replaced.address : null;
    const row = tenantValues(previousAddresses, uow.context, {
      clientId: "clientId" in replaced ? replaced.clientId : null,
      siteId: "siteId" in replaced ? replaced.siteId : null,
      billingAddress: "billingAddress" in replaced ? replaced.billingAddress : null,
      addressStreet: address?.street ?? null,
      addressCity: address?.city ?? null,
      addressPostcode: address?.postcode ?? null,
      addressCountry: address?.country ?? null,
      replacedBy: replaced.replacedBy,
    });
    await uow.tx.execute(
      sql`INSERT INTO ${previousAddresses}
            (company_id, address_id, client_id, site_id, billing_address, address_street, address_city,
             address_postcode, address_country, replaced_by)
          VALUES (${row.companyId}, gen_random_uuid(), ${row.clientId}, ${row.siteId}, ${row.billingAddress},
                  ${row.addressStreet}, ${row.addressCity}, ${row.addressPostcode}, ${row.addressCountry},
                  ${row.replacedBy})`,
    );
  },

  async listPreviousAddresses(uow, scope, of, after, limit) {
    const rows = await uow.tx
      .select({
        addressId: previousAddresses.addressId,
        clientId: previousAddresses.clientId,
        billingAddress: previousAddresses.billingAddress,
        street: previousAddresses.addressStreet,
        city: previousAddresses.addressCity,
        postcode: previousAddresses.addressPostcode,
        country: previousAddresses.addressCountry,
        replacedBy: previousAddresses.replacedBy,
        replacedAt: previousAddresses.replacedAt,
        position: sql<string>`to_char(${previousAddresses.replacedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(previousAddresses)
      .where(
        tenantWhere(
          previousAddresses,
          uow.context,
          accountsIn(uow, scope),
          "clientId" in of
            ? eq(previousAddresses.clientId, of.clientId)
            : eq(previousAddresses.siteId, of.siteId),
          after === null
            ? undefined
            : sql`(${previousAddresses.replacedAt}, ${previousAddresses.addressId}) < (${after.replacedAt}::timestamptz, ${after.addressId}::uuid)`,
        ),
      )
      .orderBy(desc(previousAddresses.replacedAt), desc(previousAddresses.addressId))
      .limit(limit);
    return rows.map((row): PreviousAddressRecord => {
      const { addressId, replacedAt, position } = row;
      const base = { addressId, replacedAt, position, replacedBy: row.replacedBy as UserId };
      // The table's checks give a client's row its billing address and a site's row all four parts.
      return row.clientId !== null
        ? { ...base, billingAddress: row.billingAddress! }
        : {
            ...base,
            address: { street: row.street!, city: row.city!, postcode: row.postcode!, country: row.country! },
          };
    });
  },
};
