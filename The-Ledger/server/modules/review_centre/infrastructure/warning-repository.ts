import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { WarningRepository } from "../domain/repositories";
import type { EnteredHours, NoticedLimit, Warned, WarningThreshold } from "../domain/warnings";
import { issueLogs, submissionLimitNotices, submissions, timesheetSubmissions } from "./schema";

// The queue's warnings (§4.15), one query for each line: rows of the last 7 days, grouped by account,
// "in any 24 hours" being a window over the 24 hours before each row.

const SINCE = sql`now() - interval '7 days'`;

async function rows<T>(uow: UnitOfWork, query: SQL): Promise<readonly T[]> {
  return (await uow.tx.execute(query)).rows as unknown as T[];
}

/** `counted` gives account_id, job_id and at; `by` is what is counted together. */
const warned = (counted: SQL, by: SQL, { day, week }: WarningThreshold): SQL => sql`
  WITH counted AS (${counted}),
  windows AS (
    SELECT account_id, job_id,
           count(*) OVER (PARTITION BY ${by} ORDER BY at
                          RANGE BETWEEN interval '24 hours' PRECEDING AND CURRENT ROW) AS in_day,
           count(*) OVER (PARTITION BY ${by}) AS in_week
      FROM counted
  )
  SELECT DISTINCT w.account_id AS "accountId", w.job_id AS "jobId"
    FROM windows AS w
   WHERE (${by}) IN (SELECT ${by} FROM windows GROUP BY ${by}
                      HAVING max(in_day) > ${day} OR max(in_week) > ${week})`;

const ofJob = sql`account_id, job_id`;
const ofAccount = sql`account_id`;

export const warningRepository: WarningRepository<UnitOfWork> = {
  listWarnedOnOneJob(uow, threshold) {
    const { companyId } = uow.context;
    const counted = sql`
      SELECT submitter_id AS account_id, job_id, submitted_at AS at FROM ${submissions}
       WHERE company_id = ${companyId} AND submitted_at > ${SINCE}
      UNION ALL
      SELECT reported_by, job_id, created_at FROM ${issueLogs}
       WHERE company_id = ${companyId} AND created_at > ${SINCE}`;
    return rows<Warned>(uow, warned(counted, ofJob, threshold));
  },

  listWarnedTimesheets(uow, threshold) {
    const counted = sql`
      SELECT submitter_id AS account_id, job_id, submitted_at AS at FROM ${submissions}
       WHERE company_id = ${uow.context.companyId} AND submission_type = 'timesheet' AND submitted_at > ${SINCE}`;
    return rows<Warned>(uow, warned(counted, ofAccount, threshold));
  },

  listWarnedHandEntries(uow, threshold) {
    const counted = sql`
      SELECT t.recorded_by AS account_id, s.job_id, s.submitted_at AS at
        FROM ${submissions} AS s
        JOIN ${timesheetSubmissions} AS t ON t.company_id = s.company_id AND t.submission_id = s.submission_id
       WHERE s.company_id = ${uow.context.companyId} AND s.submitted_at > ${SINCE} AND t.recorded_by <> t.worker_id
         AND NOT EXISTS (SELECT 1 FROM ${submissions} AS e
                          WHERE e.company_id = s.company_id AND e.shift_id = s.shift_id
                            AND e.submission_type = 'timesheet'
                            AND (e.submitted_at, e.submission_id) < (s.submitted_at, s.submission_id))`;
    return rows<Warned>(uow, warned(counted, ofAccount, threshold));
  },

  listNoticedLimits(uow) {
    return rows<NoticedLimit>(
      uow,
      sql`SELECT DISTINCT account_id AS "accountId", job_id AS "jobId", limit_code AS "code"
            FROM ${submissionLimitNotices}
           WHERE company_id = ${uow.context.companyId} AND first_hit_at > ${SINCE}`,
    );
  },

  async listEnteredHours(uow, workerIds) {
    if (workerIds.length === 0) return [];
    const named = sql.join(
      workerIds.map((id) => sql`${id}`),
      sql`, `,
    );
    return rows<EnteredHours>(
      uow,
      sql`SELECT DISTINCT t.worker_id AS "workerId", t.recorded_by AS "enteredBy", s.job_id AS "jobId"
            FROM ${submissions} AS s
            JOIN ${timesheetSubmissions} AS t ON t.company_id = s.company_id AND t.submission_id = s.submission_id
           WHERE s.company_id = ${uow.context.companyId} AND s.submitted_at > ${SINCE}
             AND t.recorded_by <> t.worker_id AND t.worker_id IN (${named})`,
    );
  },
};
