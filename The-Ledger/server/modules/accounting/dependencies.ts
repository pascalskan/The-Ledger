import { userAuthorityPort, type ModuleDeps } from "../../platform";
import { getJobContexts } from "../operational";
import type { Dependencies } from "./application/context";
import type { RecordDependencies } from "./application/records";
import type { AccountingAdapter } from "./domain/providers";
import { recordRepository } from "./infrastructure/record-repository";
import { rowRepository } from "./infrastructure/row-repository";
import { settingsRepository } from "./infrastructure/settings-repository";

/** What the module's use cases are built from. Called while the routers are built. */
export function createDependencies(deps: ModuleDeps, simulated: AccountingAdapter | undefined): Dependencies {
  return {
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    settings: settingsRepository,
    rows: rowRepository,
    simulated,
    now: () => new Date(),
  };
}

export const createRecordDependencies = (deps: ModuleDeps): RecordDependencies => ({
  run: deps.runInTransaction,
  records: recordRepository,
  jobs: getJobContexts,
});
