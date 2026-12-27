import { and, asc, eq, gt, ne, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { ClientStatus } from "../domain/client";
import type { ClientId, UserId } from "../domain/ids";
import type { ClientRecord } from "../domain/records";
import type { ClientRepository } from "../domain/repositories";
import { LOCK_STRENGTH } from "./locks";
import { clients, sites } from "./schema";
import { accountsIn, onlyRow } from "./scoped";

// Inserts are SQL templates because the grants are column by column: Drizzle's insert names every
// column.

/**
 * Clients with, in the same query, whether the scope's person is the PM of a site of theirs that is
 * not archived (§4.3).
 */
function selectClients(uow: UnitOfWork, scope: Scope) {
  const mine = uow.tx
    .selectDistinct({ clientId: sites.clientId })
    .from(sites)
    .where(
      tenantWhere(
        sites,
        uow.context,
        // Only a PM's right rests on a site (D-28): for anyone else the condition is false, and nothing is read.
        scope.role === "pm" && scope.userId !== null ? eq(sites.assignedPmId, scope.userId) : sql`false`,
        ne(sites.status, "archived"),
      ),
    )
    .as("mine");
  return uow.tx
    .select({
      clientId: clients.clientId,
      name: clients.name,
      status: clients.status,
      email: clients.email,
      phone: clients.phone,
      billingAddress: clients.billingAddress,
      paymentTermsDays: clients.paymentTermsDays,
      createdBy: clients.createdBy,
      createdAt: clients.createdAt,
      updatedAt: clients.updatedAt,
      currentSiteClientId: mine.clientId,
    })
    .from(clients)
    .leftJoin(mine, eq(mine.clientId, clients.clientId));
}

type Selected = Awaited<ReturnType<typeof selectClients>>[number];

const toClient = ({ currentSiteClientId, ...row }: Selected): ClientRecord => ({
  ...row,
  clientId: row.clientId as ClientId,
  status: row.status as ClientStatus,
  createdBy: row.createdBy as UserId,
  hasCurrentSiteOfActor: currentSiteClientId !== null,
});

const theClient = (uow: UnitOfWork, scope: Scope, clientId: ClientId) =>
  tenantWhere(clients, uow.context, accountsIn(uow, scope), eq(clients.clientId, clientId));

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
    const locked = await uow.tx
      .select({ clientId: clients.clientId })
      .from(clients)
      .where(tenantWhere(clients, uow.context, eq(clients.clientId, clientId)))
      .for(LOCK_STRENGTH[lock]);
    return locked.length === 1;
  },

  async findClient(uow, scope, clientId) {
    const [row] = await selectClients(uow, scope).where(theClient(uow, scope, clientId));
    return row === undefined ? null : toClient(row);
  },

  async listClients(uow, scope, { status }, after, limit) {
    const rows = await selectClients(uow, scope)
      .where(
        tenantWhere(
          clients,
          uow.context,
          accountsIn(uow, scope),
          and(
            status === undefined ? undefined : eq(clients.status, status),
            after === null ? undefined : gt(clients.clientId, after),
          ),
        ),
      )
      .orderBy(asc(clients.clientId))
      .limit(limit);
    return rows.map(toClient);
  },

  async updateClient(uow, scope, clientId, change) {
    onlyRow(
      await uow.tx
        .update(clients)
        // Drizzle leaves out a column whose value is undefined.
        .set({
          name: change.name?.value,
          status: change.status,
          email: change.email === undefined ? undefined : (change.email?.value ?? null),
          phone: change.phone === undefined ? undefined : (change.phone?.value ?? null),
          billingAddress: change.billingAddress === undefined ? undefined : (change.billingAddress?.value ?? null),
          paymentTermsDays:
            change.paymentTermsDays === undefined ? undefined : (change.paymentTermsDays?.value ?? null),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(theClient(uow, scope, clientId))
        .returning({ clientId: clients.clientId }),
    );
  },
};
