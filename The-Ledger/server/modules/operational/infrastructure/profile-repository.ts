import { asc, eq, gt, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { UserId } from "../domain/ids";
import type { PmProfileRecord, WorkerProfileRecord } from "../domain/records";
import type { PmProfileRepository, WorkerProfileRepository } from "../domain/repositories";
import type { Classification } from "../domain/worker";
import { LOCK_STRENGTH } from "./locks";
import { pmProfiles, workerProfiles } from "./schema";
import { anyOf, onlyRow, profilesIn } from "./scoped";

// Worker and project manager profiles, pay rates excepted. Inserts are SQL templates because the
// grants are column by column.

function toWorker({ companyId, ...row }: typeof workerProfiles.$inferSelect): WorkerProfileRecord {
  void companyId;
  return {
    ...row,
    userId: row.userId as UserId,
    classification: row.classification as Classification,
    createdBy: row.createdBy as UserId,
  };
}

function toPm({ companyId, ...row }: typeof pmProfiles.$inferSelect): PmProfileRecord {
  void companyId;
  return { ...row, userId: row.userId as UserId, createdBy: row.createdBy as UserId };
}

const workersIn = (uow: UnitOfWork, scope: Scope) => profilesIn(uow, scope, workerProfiles.userId);
const pmsIn = (uow: UnitOfWork, scope: Scope) => profilesIn(uow, scope, pmProfiles.userId);

export const workerProfileRepository: WorkerProfileRepository<UnitOfWork> = {
  async insertWorkerProfile(uow, profile) {
    const row = tenantValues(workerProfiles, uow.context, {
      userId: profile.userId,
      classification: profile.classification,
      profileLabel: profile.profileLabel?.value ?? null,
      createdBy: profile.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${workerProfiles} (company_id, user_id, classification, profile_label, created_by)
          VALUES (${row.companyId}, ${row.userId}, ${row.classification}, ${row.profileLabel}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING user_id`,
    );
    return result.rows.length === 1;
  },

  async lockWorkerProfile(uow, userId, lock) {
    const locked = await uow.tx
      .select({ userId: workerProfiles.userId })
      .from(workerProfiles)
      .where(tenantWhere(workerProfiles, uow.context, eq(workerProfiles.userId, userId)))
      .for(LOCK_STRENGTH[lock]);
    return locked.length === 1;
  },

  async lockWorkerProfiles(uow, userIds, lock) {
    if (userIds.length === 0) return 0;
    const locked = await uow.tx
      .select({ userId: workerProfiles.userId })
      .from(workerProfiles)
      .where(tenantWhere(workerProfiles, uow.context, anyOf(workerProfiles.userId, userIds)))
      .orderBy(asc(workerProfiles.userId))
      .for(LOCK_STRENGTH[lock]);
    return locked.length;
  },

  async findWorkerProfile(uow, scope, userId) {
    const [row] = await uow.tx
      .select()
      .from(workerProfiles)
      .where(tenantWhere(workerProfiles, uow.context, workersIn(uow, scope), eq(workerProfiles.userId, userId)));
    return row === undefined ? null : toWorker(row);
  },

  async listWorkerProfiles(uow, scope, after, limit) {
    const rows = await uow.tx
      .select()
      .from(workerProfiles)
      .where(
        tenantWhere(
          workerProfiles,
          uow.context,
          workersIn(uow, scope),
          after === null ? undefined : gt(workerProfiles.userId, after),
        ),
      )
      .orderBy(asc(workerProfiles.userId))
      .limit(limit);
    return rows.map(toWorker);
  },

  async findWorkerProfiles(uow, scope, userIds) {
    if (userIds.length === 0) return [];
    const rows = await uow.tx
      .select()
      .from(workerProfiles)
      .where(tenantWhere(workerProfiles, uow.context, workersIn(uow, scope), anyOf(workerProfiles.userId, userIds)));
    return rows.map(toWorker);
  },

  async updateWorkerProfile(uow, scope, userId, change) {
    onlyRow(
      await uow.tx
        .update(workerProfiles)
        .set({
          classification: change.classification,
          profileLabel: change.profileLabel === undefined ? undefined : (change.profileLabel?.value ?? null),
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(workerProfiles, uow.context, workersIn(uow, scope), eq(workerProfiles.userId, userId)))
        .returning({ userId: workerProfiles.userId }),
    );
  },
};

export const pmProfileRepository: PmProfileRepository<UnitOfWork> = {
  async insertPmProfile(uow, profile) {
    const row = tenantValues(pmProfiles, uow.context, {
      userId: profile.userId,
      profileLabel: profile.profileLabel?.value ?? null,
      createdBy: profile.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${pmProfiles} (company_id, user_id, profile_label, created_by)
          VALUES (${row.companyId}, ${row.userId}, ${row.profileLabel}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING user_id`,
    );
    return result.rows.length === 1;
  },

  async lockPmProfile(uow, userId) {
    const locked = await uow.tx
      .select({ userId: pmProfiles.userId })
      .from(pmProfiles)
      .where(tenantWhere(pmProfiles, uow.context, eq(pmProfiles.userId, userId)))
      .for("no key update");
    return locked.length === 1;
  },

  async findPmProfile(uow, scope, userId) {
    const [row] = await uow.tx
      .select()
      .from(pmProfiles)
      .where(tenantWhere(pmProfiles, uow.context, pmsIn(uow, scope), eq(pmProfiles.userId, userId)));
    return row === undefined ? null : toPm(row);
  },

  async findPmProfiles(uow, scope, userIds) {
    if (userIds.length === 0) return [];
    const rows = await uow.tx
      .select()
      .from(pmProfiles)
      .where(tenantWhere(pmProfiles, uow.context, pmsIn(uow, scope), anyOf(pmProfiles.userId, userIds)));
    return rows.map(toPm);
  },

  async updatePmProfile(uow, scope, userId, profileLabel) {
    onlyRow(
      await uow.tx
        .update(pmProfiles)
        .set({ profileLabel: profileLabel?.value ?? null, updatedAt: sql`clock_timestamp()` })
        .where(tenantWhere(pmProfiles, uow.context, pmsIn(uow, scope), eq(pmProfiles.userId, userId)))
        .returning({ userId: pmProfiles.userId }),
    );
  },
};
