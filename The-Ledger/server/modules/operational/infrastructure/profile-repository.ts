import { eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { PmProfileRepository, WorkerProfileRepository } from "../domain/repositories";
import { LOCK_STRENGTH } from "./locks";
import { pmProfiles, workerProfiles } from "./schema";

// Worker and project manager profiles, pay rates excepted. Inserts are SQL templates because the
// grants are column by column.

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
    await uow.tx
      .select({ userId: workerProfiles.userId })
      .from(workerProfiles)
      .where(tenantWhere(workerProfiles, uow.context, eq(workerProfiles.userId, userId)))
      .for(LOCK_STRENGTH[lock]);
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
    await uow.tx
      .select({ userId: pmProfiles.userId })
      .from(pmProfiles)
      .where(tenantWhere(pmProfiles, uow.context, eq(pmProfiles.userId, userId)))
      .for("no key update");
  },
};
