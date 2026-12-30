import type { ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContexts } from "../identity";
import { findUnappliedUsage, readUsageNames } from "../inventory";
import { getJobContext, getJobContexts, listManagedJobIds } from "../operational";
import { createAttentionReads } from "./application/attention-reads";
import { createRecordReads } from "./application/record-reads";
import { recordReadRepository } from "./infrastructure/record-read-repository";

export function createReads(deps: ModuleDeps) {
  const given = {
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
    inventory: { readUsageNames, findUnappliedUsage },
  };
  return { records: createRecordReads(given), attention: createAttentionReads(given) };
}

export type Reads = ReturnType<typeof createReads>;
