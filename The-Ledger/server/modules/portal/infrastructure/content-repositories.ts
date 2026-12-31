import { asc, eq, gt, inArray, sql } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { CrewNameRepository, JobSummaryRepository } from "../domain/repositories";
import { jobSummaries, staffClientNames } from "./schema";

// What staff write for clients. A write inserts, or locks the row and compares, so that two writers
// at once each record what they changed and a repeat writes nothing.

export const jobSummaryRepository: JobSummaryRepository<UnitOfWork> = {
  async find(uow, jobIds) {
    if (jobIds.length === 0) return [];
    return uow.tx
      .select({ jobId: jobSummaries.jobId, summary: jobSummaries.summary, updatedAt: jobSummaries.updatedAt })
      .from(jobSummaries)
      .where(tenantWhere(jobSummaries, uow.context, inArray(jobSummaries.jobId, [...jobIds])));
  },

  async write(uow, jobId, summary, writtenBy) {
    const row = tenantValues(jobSummaries, uow.context, { jobId, summary, writtenBy });
    const made = await uow.tx.execute(
      sql`INSERT INTO ${jobSummaries} (company_id, job_id, summary, written_by)
          VALUES (${row.companyId}, ${row.jobId}, ${row.summary}, ${row.writtenBy})
          ON CONFLICT DO NOTHING RETURNING job_id`,
    );
    if (made.rows.length === 1) return true;
    const own = tenantWhere(jobSummaries, uow.context, eq(jobSummaries.jobId, jobId));
    const [held] = await uow.tx
      .select({ summary: jobSummaries.summary })
      .from(jobSummaries)
      .where(own)
      .for("no key update");
    if (held?.summary === summary) return false;
    await uow.tx.update(jobSummaries).set({ summary, writtenBy, updatedAt: sql`clock_timestamp()` }).where(own);
    return true;
  },
};

const columns = {
  userId: staffClientNames.userId,
  firstName: staffClientNames.firstName,
  roleLabel: staffClientNames.roleLabel,
  updatedAt: staffClientNames.updatedAt,
};

export const crewNameRepository: CrewNameRepository<UnitOfWork> = {
  async find(uow, userIds) {
    if (userIds.length === 0) return [];
    return uow.tx
      .select(columns)
      .from(staffClientNames)
      .where(tenantWhere(staffClientNames, uow.context, inArray(staffClientNames.userId, [...userIds])));
  },

  async list(uow, after, limit, userIds) {
    if (userIds !== null && userIds.length === 0) return [];
    const conditions = [
      after === null ? undefined : gt(staffClientNames.userId, after),
      userIds === null ? undefined : inArray(staffClientNames.userId, [...userIds]),
    ];
    return uow.tx
      .select(columns)
      .from(staffClientNames)
      .where(
        conditions.every((condition) => condition === undefined)
          ? tenantScope(staffClientNames, uow.context)
          : tenantWhere(staffClientNames, uow.context, ...conditions),
      )
      .orderBy(asc(staffClientNames.userId))
      .limit(limit);
  },

  async write(uow, entry, setBy) {
    const row = tenantValues(staffClientNames, uow.context, { ...entry, setBy });
    const made = await uow.tx.execute(
      sql`INSERT INTO ${staffClientNames} (company_id, user_id, first_name, role_label, set_by)
          VALUES (${row.companyId}, ${row.userId}, ${row.firstName}, ${row.roleLabel}, ${row.setBy})
          ON CONFLICT DO NOTHING RETURNING user_id`,
    );
    if (made.rows.length === 1) return ["firstName", "roleLabel"];
    const own = tenantWhere(staffClientNames, uow.context, eq(staffClientNames.userId, entry.userId));
    const [held] = await uow.tx.select(columns).from(staffClientNames).where(own).for("no key update");
    const changed = (["firstName", "roleLabel"] as const).filter((field) => held?.[field] !== entry[field]);
    if (changed.length === 0) return [];
    await uow.tx
      .update(staffClientNames)
      .set({ firstName: entry.firstName, roleLabel: entry.roleLabel, setBy, updatedAt: sql`clock_timestamp()` })
      .where(own);
    return changed;
  },
};
