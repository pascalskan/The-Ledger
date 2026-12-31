import { userAuthorityPort, type ModuleDeps } from "../../platform";
import type { CommandDependencies } from "./application/commands";
import { createRecordDependencies } from "./dependencies";
import { commandRepository } from "./infrastructure/command-repository";
import { settingsRepository } from "./infrastructure/settings-repository";

/** What the CEO's commands on requests and rows are built from. */
export const createCommandDependencies = (deps: ModuleDeps): CommandDependencies => ({
  ...createRecordDependencies(deps),
  authority: deps.ports.get(userAuthorityPort),
  settings: settingsRepository,
  commands: commandRepository,
});
