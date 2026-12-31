import { tenantStatusPort, userAuthorityPort, type ModuleDeps, type WorkerTask } from "../../platform";
import { getUserContexts } from "../identity";
import { createSendTask } from "./application/send";
import type { Dependencies } from "./application/context";
import type { AccountingAdapter } from "./domain/providers";
import { rowRepository } from "./infrastructure/row-repository";
import { sendRepository } from "./infrastructure/send-repository";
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

/** The periodic tasks' dependencies. Their units are the job's, never `deps.runInTransaction`. */
export function createTasks(deps: ModuleDeps, simulated: AccountingAdapter | undefined): readonly WorkerTask[] {
  return [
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
