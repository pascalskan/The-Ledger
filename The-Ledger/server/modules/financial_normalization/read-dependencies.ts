import type { ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContexts } from "../identity";
import { readUsageNames } from "../inventory";
import { getJobContext, getJobContexts, listManagedJobIds } from "../operational";
import { createRecordReads } from "./application/record-reads";
import { recordReadRepository } from "./infrastructure/record-read-repository";

export function createReads(deps: ModuleDeps) {
  const given = {
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
    inventory: { readUsageNames },
  };
  return { records: createRecordReads(given) };
}

export type Reads = ReturnType<typeof createReads>;
