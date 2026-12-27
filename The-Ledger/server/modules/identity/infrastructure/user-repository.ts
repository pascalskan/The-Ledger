import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type DbTransaction, type UnitOfWork } from "../../../platform";
import type { UserRecord } from "../domain/records";
import type { UserRepository } from "../domain/repositories";
import { Sensitive } from "../domain/sensitive";
import { parseRole, type UserStatus } from "../domain/user";
import { at, onlyRow } from "./expressions";
import { addressHistory, authenticators, companyGuards, credentials, signInAddresses, userRoles, users } from "./schema";

// users, user_roles, sign_in_addresses, address_history and company_guards. Inserts are SQL
// templates because the grants are column by column: Drizzle's insert names every column.

const ADDRESS_HISTORY_LIMIT = 50;

const status = (value: string) => value as UserStatus;

const userColumns = {
  userId: users.userId,
  displayName: users.displayName,
  email: signInAddresses.email,
  releasedAt: signInAddresses.releasedAt,
  role: userRoles.role,
  status: users.status,
  createdAt: users.createdAt,
  activatedAt: users.activatedAt,
  deactivatedAt: users.deactivatedAt,
  confirmedAt: authenticators.confirmedAt,
};

type UserRow = Omit<UserRecord, "addressHeld" | "role" | "status"> & {
  releasedAt: Date | null;
  role: string;
  status: string;
};

const toUser = ({ releasedAt, role, ...row }: UserRow): UserRecord => ({
  ...row,
  status: status(row.status),
  role: parseRole(role),
  addressHeld: releasedAt === null,
});

const roleOf = (uow: UnitOfWork) =>
  and(eq(userRoles.userId, users.userId), tenantWhere(userRoles, uow.context));
const addressOf = (uow: UnitOfWork) =>
  and(eq(signInAddresses.userId, users.userId), tenantWhere(signInAddresses, uow.context));
const authenticatorOf = (uow: UnitOfWork) =>
  and(eq(authenticators.userId, users.userId), tenantWhere(authenticators, uow.context));

const selectUsers = (uow: UnitOfWork) =>
  uow.tx
    .select({ ...userColumns, position: sql<string>`${users.createdAt}::text` })
    .from(users)
    .innerJoin(userRoles, roleOf(uow))
    .innerJoin(signInAddresses, addressOf(uow))
    .leftJoin(authenticators, authenticatorOf(uow));

const theUser = (uow: UnitOfWork, userId: string) => tenantWhere(users, uow.context, eq(users.userId, userId));

async function changeUser(uow: UnitOfWork, userId: string, change: Parameters<ReturnType<typeof uow.tx.update<typeof users>>["set"]>[0]) {
  onlyRow(
    await uow.tx
      .update(users)
      .set({ ...change, updatedAt: sql`clock_timestamp()` })
      .where(theUser(uow, userId))
      .returning({ userId: users.userId }),
  );
}

/** One array parameter, so that no list is long enough to reach the limit on parameters. */
const anyOf = (userIds: readonly string[]): SQL => sql`${users.userId} = ANY(${sql.param([...userIds])}::uuid[])`;

export const userRepository: UserRepository<UnitOfWork, DbTransaction> = {
  async readNow(uow) {
    const result = await uow.tx.execute(sql`SELECT clock_timestamp()::text AS now`);
    return new Date((result.rows[0] as { now: string }).now);
  },

  async lockGuard(uow) {
    const row = tenantValues(companyGuards, uow.context, {});
    await uow.tx.execute(
      sql`INSERT INTO ${companyGuards} (company_id) VALUES (${row.companyId}) ON CONFLICT (company_id) DO NOTHING`,
    );
    await uow.tx
      .select({ companyId: companyGuards.companyId })
      .from(companyGuards)
      .where(tenantWhere(companyGuards, uow.context))
      .for("no key update");
  },

  async lockUsers(uow, userIds) {
    if (userIds.length === 0) return [];
    const rows = await uow.tx
      .select({ userId: users.userId, status: users.status, activatedAt: users.activatedAt })
      .from(users)
      .where(tenantWhere(users, uow.context, inArray(users.userId, [...userIds])))
      .orderBy(asc(users.userId))
      .for("no key update");
    return rows.map((row) => ({ ...row, status: status(row.status) }));
  },

  async findUser(uow, userId) {
    const [row] = await selectUsers(uow).where(theUser(uow, userId));
    if (row === undefined) return null;
    const { position: _position, ...user } = row;
    return toUser(user);
  },

  async listUsers(uow, after, limit) {
    const rows = await selectUsers(uow)
      .where(
        tenantWhere(
          users,
          uow.context,
          after === null
            ? undefined
            : sql`(${users.createdAt}, ${users.userId}) > (${after.position}::timestamptz, ${after.userId}::uuid)`,
        ),
      )
      .orderBy(asc(users.createdAt), asc(users.userId))
      .limit(limit);
    return rows.map(({ position, ...row }) => ({ ...toUser(row), position }));
  },

  async readSignInFacts(uow, userId) {
    const [row] = await uow.tx
      .select({
        status: users.status,
        role: userRoles.role,
        passwordHash: credentials.passwordHash,
        passwordSetAt: credentials.passwordSetAt,
        confirmedAt: authenticators.confirmedAt,
        changesHeldUntil: authenticators.changesHeldUntil,
      })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .leftJoin(credentials, and(eq(credentials.userId, users.userId), tenantWhere(credentials, uow.context)))
      .leftJoin(authenticators, authenticatorOf(uow))
      .where(theUser(uow, userId));
    if (row === undefined) return null;
    return {
      ...row,
      status: status(row.status),
      role: parseRole(row.role),
      passwordHash: row.passwordHash === null ? null : new Sensitive(row.passwordHash),
    };
  },

  async readRecipient(uow, userId) {
    const [row] = await uow.tx
      .select({ status: users.status, role: userRoles.role, email: signInAddresses.email })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .innerJoin(signInAddresses, addressOf(uow))
      .where(theUser(uow, userId));
    return row === undefined ? null : { ...row, status: status(row.status), role: parseRole(row.role) };
  },

  async readContexts(uow, userIds) {
    if (userIds.length === 0) return [];
    const rows = await uow.tx
      .select({ userId: users.userId, role: userRoles.role, status: users.status })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .where(tenantWhere(users, uow.context, anyOf(userIds)));
    return rows.map((row) => ({ userId: row.userId, role: parseRole(row.role), status: status(row.status) }));
  },

  async readNames(uow, userIds) {
    if (userIds.length === 0) return [];
    return uow.tx
      .select({ userId: users.userId, displayName: users.displayName })
      .from(users)
      .where(tenantWhere(users, uow.context, anyOf(userIds)));
  },

  async readNthNewestCreation(uow, since, nth) {
    const [row] = await uow.tx
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(tenantWhere(users, uow.context, isNotNull(users.createdBy), gt(users.createdAt, since)))
      .orderBy(desc(users.createdAt))
      .offset(nth - 1)
      .limit(1);
    return row?.createdAt ?? null;
  },

  async listActiveUsers(uow, roles, afterUserId, limit) {
    const rows = await uow.tx
      .select({ userId: users.userId, role: userRoles.role, displayName: users.displayName })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .where(
        tenantWhere(
          users,
          uow.context,
          eq(users.status, "active"),
          inArray(userRoles.role, [...roles]),
          afterUserId === null ? undefined : sql`${users.userId} > ${afterUserId}::uuid`,
        ),
      )
      .orderBy(asc(users.userId))
      .limit(limit);
    return rows.map((row) => ({ ...row, role: parseRole(row.role) }));
  },

  async listCeos(uow) {
    const rows = await uow.tx
      .select({
        userId: users.userId,
        status: users.status,
        createdAt: users.createdAt,
        activatedAt: users.activatedAt,
      })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .where(tenantWhere(users, uow.context, eq(userRoles.role, "ceo")))
      .orderBy(asc(users.createdAt), asc(users.userId));
    return rows.map((row) => ({ ...row, status: status(row.status) }));
  },

  async countOtherActiveCeos(uow, exceptUserId) {
    const [row] = await uow.tx
      .select({ others: count() })
      .from(users)
      .innerJoin(userRoles, roleOf(uow))
      .where(
        tenantWhere(users, uow.context, eq(users.status, "active"), eq(userRoles.role, "ceo"), ne(users.userId, exceptUserId)),
      );
    return row.others;
  },

  async insertUser(uow, { displayName, createdBy }) {
    const row = tenantValues(users, uow.context, { displayName: displayName.value, createdBy });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${users} (user_id, company_id, display_name, created_by)
          VALUES (DEFAULT, ${row.companyId}, ${row.displayName}, ${row.createdBy}) RETURNING user_id`,
    );
    return (result.rows[0] as { user_id: string }).user_id;
  },

  async insertRole(uow, userId, role) {
    const row = tenantValues(userRoles, uow.context, { userId, role });
    await uow.tx.execute(
      sql`INSERT INTO ${userRoles} (company_id, user_id, role) VALUES (${row.companyId}, ${row.userId}, ${row.role})`,
    );
  },

  async saveRole(uow, userId, role) {
    onlyRow(
      await uow.tx
        .update(userRoles)
        .set({ role, updatedAt: sql`clock_timestamp()` })
        .where(tenantWhere(userRoles, uow.context, eq(userRoles.userId, userId)))
        .returning({ userId: userRoles.userId }),
    );
  },

  activateUser: (uow, userId, now) =>
    changeUser(uow, userId, { status: "active", activatedAt: sql`coalesce(${users.activatedAt}, ${at(now)})` }),

  deactivateUser: (uow, userId, now) => changeUser(uow, userId, { status: "deactivated", deactivatedAt: at(now) }),

  reactivateUser: (uow, userId) => changeUser(uow, userId, { status: "invited", deactivatedAt: null }),

  async findAccountByEmail(tx, email) {
    // No tenantWhere: this is how the company is found (§3.3).
    const [row] = await tx
      .select({ companyId: signInAddresses.companyId, userId: signInAddresses.userId })
      .from(signInAddresses)
      .where(and(eq(signInAddresses.email, email.value), isNull(signInAddresses.releasedAt)));
    return row ?? null;
  },

  async findAddressHolder(uow, email) {
    const [row] = await uow.tx
      .select({ userId: users.userId, status: users.status, activatedAt: users.activatedAt })
      .from(signInAddresses)
      .innerJoin(users, and(eq(users.userId, signInAddresses.userId), tenantWhere(users, uow.context)))
      .where(
        tenantWhere(
          signInAddresses,
          uow.context,
          eq(signInAddresses.email, email.value),
          isNull(signInAddresses.releasedAt),
        ),
      );
    if (row === undefined) return null;
    return { userId: row.userId, archived: row.status === "deactivated" && row.activatedAt !== null };
  },

  async insertAddress(uow, userId, email) {
    const row = tenantValues(signInAddresses, uow.context, { userId, email: email.value });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${signInAddresses} (user_id, company_id, email)
          VALUES (${row.userId}, ${row.companyId}, ${row.email})
          ON CONFLICT (email) WHERE released_at IS NULL DO NOTHING RETURNING user_id`,
    );
    return result.rows.length === 1;
  },

  async changeAddress(uow, userId, email) {
    onlyRow(
      await uow.tx
        .update(signInAddresses)
        .set({ email: email.value })
        .where(tenantWhere(signInAddresses, uow.context, eq(signInAddresses.userId, userId)))
        .returning({ userId: signInAddresses.userId }),
    );
  },

  async releaseAddress(uow, userId, now) {
    onlyRow(
      await uow.tx
        .update(signInAddresses)
        .set({ releasedAt: at(now) })
        .where(
          tenantWhere(signInAddresses, uow.context, eq(signInAddresses.userId, userId), isNull(signInAddresses.releasedAt)),
        )
        .returning({ userId: signInAddresses.userId }),
    );
  },

  async insertAddressChange(uow, { userId, previousEmail, newEmail, changedBy }) {
    const row = tenantValues(addressHistory, uow.context, {
      userId,
      previousEmail,
      newEmail: newEmail.value,
      changedBy,
    });
    await uow.tx.execute(
      sql`INSERT INTO ${addressHistory} (company_id, user_id, previous_email, new_email, changed_by)
          VALUES (${row.companyId}, ${row.userId}, ${row.previousEmail}, ${row.newEmail}, ${row.changedBy})`,
    );
  },

  listAddressChanges: (uow, userId) =>
    uow.tx
      .select({
        previousEmail: addressHistory.previousEmail,
        newEmail: addressHistory.newEmail,
        changedBy: addressHistory.changedBy,
        changedAt: addressHistory.changedAt,
      })
      .from(addressHistory)
      .where(tenantWhere(addressHistory, uow.context, eq(addressHistory.userId, userId)))
      .orderBy(desc(addressHistory.changedAt), desc(addressHistory.changeId))
      .limit(ADDRESS_HISTORY_LIMIT),
};
