import { userAuthorityPort, type ModuleDeps } from "../../platform";
import { ceoReentryPort, getDisplayNames, getUserContexts } from "../identity";
import { findUnappliedUsage, readUsageNames } from "../inventory";
import { getJobContext, getJobContexts, listManagedJobIds, lockJobForSubmission } from "../operational";
import { findApprovedOverlaps, findEnteredByActor, isOnlyCeoForCorrection, lockWorkerTime } from "../review_centre";
import { createAttentionReads } from "./application/attention-reads";
import { createCorrectionCommands } from "./application/correction-commands";
import { createCorrectionReads } from "./application/correction-reads";
import { createPayrollCommands } from "./application/payroll-commands";
import { createPayrollReads } from "./application/payroll-reads";
import { createRecordReads } from "./application/record-reads";
import { correctionRepository } from "./infrastructure/correction-repository";
import { payrollRepository } from "./infrastructure/payroll-repository";
import { recordReadRepository } from "./infrastructure/record-read-repository";

export function createReads(deps: ModuleDeps) {
  const given = {
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
    inventory: { readUsageNames, findUnappliedUsage },
  };
  const review = { findApprovedOverlaps, findEnteredByActor, isOnlyCeoForCorrection };
  return {
    records: createRecordReads(given),
    attention: createAttentionReads(given),
    corrections: createCorrectionReads({ ...given, corrections: correctionRepository, review }),
  };
}

/** The correction commands, which answer with the reads' own views. Called while the routers are built. */
export function createCommands(deps: ModuleDeps, reads: Reads) {
  return createCorrectionCommands({
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
    inventory: { readUsageNames, findUnappliedUsage },
    authority: deps.ports.get(userAuthorityPort),
    corrections: correctionRepository,
    reads: reads.corrections,
    payroll: payrollRepository,
    lockJob: lockJobForSubmission,
    review: { lockWorkerTime, findEnteredByActor, isOnlyCeoForCorrection },
    now: () => new Date(),
  });
}

/** The reads and commands of payroll (part 5.5). Called while the routers are built. */
export function createPayroll(deps: ModuleDeps) {
  const given = {
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
    inventory: { readUsageNames, findUnappliedUsage },
    payroll: payrollRepository,
  };
  return {
    reads: createPayrollReads(given),
    commands: createPayrollCommands({
      ...given,
      authority: deps.ports.get(userAuthorityPort),
      reentry: deps.ports.get(ceoReentryPort),
      now: () => new Date(),
    }),
  };
}

export type Reads = ReturnType<typeof createReads>;
