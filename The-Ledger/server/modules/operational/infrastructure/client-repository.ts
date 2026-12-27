import { eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { ClientRepository } from "../domain/repositories";
import { LOCK_STRENGTH } from "./locks";
import { clients } from "./schema";

// Inserts are SQL templates because the grants are column by column: Drizzle's insert names every
// column.

export const clientRepository: ClientRepository<UnitOfWork> = {
  async insertClient(uow, client) {
    const row = tenantValues(clients, uow.context, {
      clientId: client.clientId,
      name: client.name.value,
      email: client.email?.value ?? null,
      phone: client.phone?.value ?? null,
      billingAddress: client.billingAddress?.value ?? null,
      paymentTermsDays: client.paymentTermsDays?.value ?? null,
      createdBy: client.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${clients}
            (company_id, client_id, name, email, phone, billing_address, payment_terms_days, created_by)
          VALUES (${row.companyId}, ${row.clientId}, ${row.name}, ${row.email}, ${row.phone},
                  ${row.billingAddress}, ${row.paymentTermsDays}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING client_id`,
    );
    return result.rows.length === 1;
  },

  async lockClient(uow, clientId, lock) {
    await uow.tx
      .select({ clientId: clients.clientId })
      .from(clients)
      .where(tenantWhere(clients, uow.context, eq(clients.clientId, clientId)))
      .for(LOCK_STRENGTH[lock]);
  },
};
