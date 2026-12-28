import type { UnitOfWork } from "../../../platform";
import type { WarningRepository } from "../domain/repositories";
import { accountNotices, namedAccounts, WARNING_THRESHOLDS, type AccountNotice } from "../domain/warnings";

// The warnings and limit notices beside the queue's first page (§4.15): five statements, whatever the
// number of rows.

export async function listAccountNotices(
  warnings: WarningRepository<UnitOfWork>,
  uow: UnitOfWork,
  /** Null for the CEO; a PM's managed jobs. */
  managed: ReadonlySet<string> | null,
): Promise<AccountNotice[]> {
  const found = {
    onOneJob: await warnings.listWarnedOnOneJob(uow, WARNING_THRESHOLDS.onOneJob),
    timesheets: await warnings.listWarnedTimesheets(uow, WARNING_THRESHOLDS.timesheets),
    handEntries: await warnings.listWarnedHandEntries(uow, WARNING_THRESHOLDS.handEntries),
    notices: await warnings.listNoticedLimits(uow),
  };
  const entered = await warnings.listEnteredHours(uow, namedAccounts(found));
  return accountNotices({ ...found, entered }, managed);
}
