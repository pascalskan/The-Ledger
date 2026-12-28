import { desc, eq, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { LimitCode, LimitNoticeRepository } from "../domain/repositories";
import { submissionLimitNotices } from "./schema";

// T4-12: the first refusal at a limit, by the day of the database's clock in UTC.

export const limitNoticeRepository: LimitNoticeRepository<UnitOfWork> = {
  async recordNotice(uow, n) {
    const result = await uow.tx.execute(
      sql`INSERT INTO ${submissionLimitNotices} (company_id, notice_id, account_id, job_id, notice_date, limit_code)
          VALUES (${uow.context.companyId}, ${n.noticeId}, ${n.accountId}, ${n.jobId},
                  (clock_timestamp() AT TIME ZONE 'UTC')::date, ${n.limitCode})
          ON CONFLICT (company_id, account_id, job_id, notice_date, limit_code) DO NOTHING`,
    );
    return result.rowCount === 1;
  },

  async listNotices(uow, limit) {
    const rows = await uow.tx
      .select()
      .from(submissionLimitNotices)
      .where(eq(submissionLimitNotices.companyId, uow.context.companyId))
      .orderBy(desc(submissionLimitNotices.firstHitAt), desc(submissionLimitNotices.noticeId))
      .limit(limit);
    return rows.map(({ companyId: _company, limitCode, ...row }) => ({ ...row, limitCode: limitCode as LimitCode }));
  },
};
