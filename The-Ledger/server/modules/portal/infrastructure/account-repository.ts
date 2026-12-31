import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type DbTransaction, type UnitOfWork } from "../../../platform";
import type { AccountRecord, AccountStatus } from "../domain/account";
import type { AccountRepository, AddressRepository } from "../domain/repositories";
import { at } from "./expressions";
import { accountSites, accounts } from "./schema";

// accounts and account_sites. The password hash is in another table and is never selected here.

const columns = {
  accountId: accounts.accountId,
  clientId: accounts.clientId,
  email: accounts.email,
  contactName: accounts.contactName,
  status: accounts.status,
  allSites: accounts.allSites,
  lastLoginAt: accounts.lastLoginAt,
  deactivatedAt: accounts.deactivatedAt,
  createdAt: accounts.createdAt,
  updatedAt: accounts.updatedAt,
};

const record = <Row extends { status: string }>(row: Row) => ({ ...row, status: row.status as AccountStatus });

const select = (uow: UnitOfWork, matching: SQL) =>
  uow.tx.select(columns).from(accounts).where(tenantWhere(accounts, uow.context, matching));

async function one(rows: Promise<(Omit<AccountRecord, "status"> & { status: string })[]>): Promise<AccountRecord | null> {
  const [row] = await rows;
  return row === undefined ? null : record(row);
}

/** The unique rule a failed statement ran into, or undefined. */
function uniqueRule(error: unknown): string | undefined {
  for (let current = error; typeof current === "object" && current !== null; current = (current as Error).cause) {
    const found = current as { code?: unknown; constraint?: unknown };
    if (found.code === "23505") return String(found.constraint);
  }
  return undefined;
}

export const accountRepository: AccountRepository<UnitOfWork> = {
  find: (uow, accountId) => one(select(uow, eq(accounts.accountId, accountId))),

  findByClient: (uow, clientId) => one(select(uow, eq(accounts.clientId, clientId))),

  lock: (uow, accountId) => one(select(uow, eq(accounts.accountId, accountId)).for("no key update")),

  async list(uow, after, limit) {
    const rows = await uow.tx
      .select({ ...columns, position: sql<string>`${accounts.createdAt}::text` })
      .from(accounts)
      .where(
        after === null
          ? tenantScope(accounts, uow.context)
          : tenantWhere(
              accounts,
              uow.context,
              sql`(${accounts.createdAt}, ${accounts.accountId}) < (${after.position}::timestamptz, ${after.accountId}::uuid)`,
            ),
      )
      .orderBy(desc(accounts.createdAt), desc(accounts.accountId))
      .limit(limit);
    return rows.map(record);
  },

  async insert(uow, account) {
    const row = tenantValues(accounts, uow.context, account);
    const result = await uow.tx.execute(
      sql`INSERT INTO ${accounts} (company_id, client_id, email, contact_name, all_sites, created_by)
          VALUES (${row.companyId}, ${row.clientId}, ${row.email}, ${row.contactName}, ${row.allSites}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING account_id`,
    );
    const made = result.rows[0] as { account_id: string } | undefined;
    if (made !== undefined) return { accountId: made.account_id };
    // Another company's account may hold the address, which is not said.
    return { taken: (await accountRepository.findByClient(uow, account.clientId)) === null ? "address" : "client" };
  },

  async update(uow, accountId, changes) {
    const { deactivation, ...rest } = changes;
    try {
      await uow.tx
        .update(accounts)
        .set({
          ...rest,
          ...(deactivation === undefined
            ? {}
            : {
                deactivatedAt: deactivation === null ? null : at(deactivation.at),
                deactivatedBy: deactivation === null ? null : deactivation.by,
              }),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(accounts, uow.context, eq(accounts.accountId, accountId)));
    } catch (error) {
      if (uniqueRule(error) === "accounts_email_key") return false;
      throw error;
    }
    return true;
  },

  async liveSites(uow, accountId) {
    const rows = await uow.tx
      .select({ siteId: accountSites.siteId })
      .from(accountSites)
      .where(
        tenantWhere(accountSites, uow.context, eq(accountSites.accountId, accountId), isNull(accountSites.removedAt)),
      )
      .orderBy(asc(accountSites.siteId));
    return rows.map((row) => row.siteId);
  },

  async addSites(uow, accountId, siteIds, addedBy) {
    for (const siteId of [...siteIds].sort()) {
      const row = tenantValues(accountSites, uow.context, { accountId, siteId, addedBy });
      await uow.tx.execute(
        sql`INSERT INTO ${accountSites} (company_id, account_id, site_id, added_by)
            VALUES (${row.companyId}, ${row.accountId}, ${row.siteId}, ${row.addedBy})`,
      );
    }
  },

  async removeSites(uow, accountId, siteIds, removedBy) {
    if (siteIds.length === 0) return;
    await uow.tx
      .update(accountSites)
      .set({ removedAt: sql`clock_timestamp()`, removedBy })
      .where(
        tenantWhere(
          accountSites,
          uow.context,
          and(eq(accountSites.accountId, accountId), inArray(accountSites.siteId, [...siteIds])),
          isNull(accountSites.removedAt),
        ),
      );
  },

  async stampLogin(uow, accountId, when) {
    await uow.tx
      .update(accounts)
      .set({ lastLoginAt: at(when) })
      .where(tenantWhere(accounts, uow.context, eq(accounts.accountId, accountId)));
  },

  async readNow(uow) {
    const result = await uow.tx.execute(sql`SELECT clock_timestamp()::text AS now`);
    return new Date((result.rows[0] as { now: string }).now);
  },
};

export const addressRepository: AddressRepository<DbTransaction> = {
  async find(tx, email) {
    // No tenantWhere: this is how the company is found (§4.2). The index makes it at most one.
    const [row] = await tx
      .select({ companyId: accounts.companyId, accountId: accounts.accountId })
      .from(accounts)
      .where(and(eq(accounts.email, email), ne(accounts.status, "deactivated")));
    return row ?? null;
  },
};
