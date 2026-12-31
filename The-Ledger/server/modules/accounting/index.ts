import { userAuthorityPort, type ModuleRegistration } from "../../platform";
import { createCommandRouter } from "./api/command-router";
import { createRecordRouter } from "./api/record-router";
import { createRouter } from "./api/router";
import { createCommandUseCases } from "./application/commands";
import { createProviderUseCases } from "./application/providers";
import { createRecordUseCases } from "./application/records";
import { createSettingsUseCases } from "./application/settings";
import { createSweepTask } from "./application/sweep";
import { createCommandDependencies } from "./command-dependencies";
import { createDependencies, createRecordDependencies } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import type { AccountingAdapter } from "./domain/providers";
import { sweepRepository } from "./infrastructure/sweep-repository";

// The Accounting module's public surface (Phase 6 spec §4.2, §6): its registration.

export type { AccountingAdapter, SendPayload, SendResult } from "./domain/providers";

export interface AccountingModuleOptions {
  /**
   * The simulated provider, for tests. The real registry never gives one, and it works only on a database
   * whose name ends in `_test`.
   */
  readonly simulatedProvider?: AccountingAdapter;
}

export function createAccountingModule(options: AccountingModuleOptions = {}): ModuleRegistration {
  const { simulatedProvider } = options;
  if (simulatedProvider !== undefined && simulatedProvider.provider !== "simulated") {
    throw new Error("The simulated provider is the only one a caller may give");
  }
  return {
    name: "accounting",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort],
    workerTasks: (deps) => [
      createSweepTask({ rows: sweepRepository, logger: deps.logger, elapsed: () => performance.now() }),
    ],
    apiRouters: {
      "/accounting": (deps) => {
        const given = createDependencies(deps, simulatedProvider);
        const router = createRouter(deps, createSettingsUseCases(given), createProviderUseCases(given));
        router.use(createRecordRouter(deps, createRecordUseCases(createRecordDependencies(deps))));
        router.use(createCommandRouter(deps, createCommandUseCases(createCommandDependencies(deps))));
        return router;
      },
    },
  };
}
