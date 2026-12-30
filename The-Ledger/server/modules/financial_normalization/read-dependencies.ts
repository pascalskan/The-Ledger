import type { ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContexts } from "../identity";
import { getJobContext, getJobContexts, listManagedJobIds } from "../operational";
import { createRecordReads } from "./application/record-reads";
import { recordReadRepository } from "./infrastructure/record-read-repository";

export const createReads = (deps: ModuleDeps) =>
  createRecordReads({
    run: deps.runInTransaction,
    records: recordReadRepository,
    users: { getDisplayNames, getUserContexts },
    jobs: { getJobContext, getJobContexts, listManagedJobIds },
  });
