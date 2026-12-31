import { tenantStatusPort, userAuthorityPort, type ModuleDeps, type WorkerTask } from "../../platform";
import { getUserContexts } from "../identity";
import { getJobContexts } from "../operational";
import { createSendTask } from "./application/send";
import { createSweepTask } from "./application/sweep";
import type { CommandDependencies } from "./application/commands";
import type { Dependencies } from "./application/context";
import type { RecordDependencies } from "./application/records";
import type { AccountingAdapter } from "./domain/providers";
import { commandRepository } from "./infrastructure/command-repository";
import { recordRepository } from "./infrastructure/record-repository";
import { rowRepository } from "./infrastructure/row-repository";
import { sendRepository } from "./infrastructure/send-repository";
import { settingsRepository } from "./infrastructure/settings-repository";
import { sweepRepository } from "./infrastructure/sweep-repository";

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

/** The periodic tasks' dependencies. Their units are the job's, never `deps.runInTransaction`. */
export function createTasks(deps: ModuleDeps, simulated: AccountingAdapter | undefined): readonly WorkerTask[] {
  return [
    createSweepTask({ rows: sweepRepository, logger: deps.logger, elapsed: () => performance.now() }),
    createSendTask({
      settings: settingsRepository,
      store: sendRepository,
      simulated,
      tenantStatus: deps.ports.get(tenantStatusPort),
      users: getUserContexts,
      logger: deps.logger,
      elapsed: () => performance.now(),
    }),
  ];
}

export const createRecordDependencies = (deps: ModuleDeps): RecordDependencies => ({
  run: deps.runInTransaction,
  records: recordRepository,
  jobs: getJobContexts,
});

/** What the CEO's commands on requests and rows are built from. */
export const createCommandDependencies = (deps: ModuleDeps): CommandDependencies => ({
  ...createRecordDependencies(deps),
  authority: deps.ports.get(userAuthorityPort),
  settings: settingsRepository,
  commands: commandRepository,
});
