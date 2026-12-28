import type { UnitOfWork } from "../../../platform";
import type { WarningRepository } from "../domain/repositories";
import { accountNotices, namedAccounts, WARNING_THRESHOLDS, type AccountNotice } from "../domain/warnings";

// The warnings and limit notices beside the queue's first page (§4.15): five statements, whatever the
// number of rows.

export async function listAccountNotices(
  warnings: WarningRepository<UnitOfWork>,
  uow: UnitOfWork,
  /** Of the jobs named, those the viewer manages; null for the CEO, who sees all. */
  managedOf: (jobIds: readonly string[]) => Promise<ReadonlySet<string> | null>,
): Promise<AccountNotice[]> {
  const found = {
    onOneJob: await warnings.listWarnedOnOneJob(uow, WARNING_THRESHOLDS.onOneJob),
    timesheets: await warnings.listWarnedTimesheets(uow, WARNING_THRESHOLDS.timesheets),
    handEntries: await warnings.listWarnedHandEntries(uow, WARNING_THRESHOLDS.handEntries),
    notices: await warnings.listNoticedLimits(uow),
  };
  const entered = await warnings.listEnteredHours(uow, namedAccounts(found));
  const rows = [...found.onOneJob, ...found.timesheets, ...found.handEntries, ...found.notices, ...entered];
  return accountNotices({ ...found, entered }, await managedOf(rows.map((row) => row.jobId)));
}
