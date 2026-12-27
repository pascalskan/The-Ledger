import type { ModuleDeps } from "../../platform";
import { getTenantContext } from "../tenant";
import { createLimitedLog } from "./application/limited-log";
import type { IdentityDependencies } from "./application/context";
import { attemptRepository } from "./infrastructure/attempt-repository";
import { credentialRepository } from "./infrastructure/credential-repository";
import { linkRepository } from "./infrastructure/link-repository";
import { sessionRepository } from "./infrastructure/session-repository";
import { twoFactorRepository } from "./infrastructure/two-factor-repository";
import { userRepository } from "./infrastructure/user-repository";

// What the use cases are given: the platform's members and the module's own repositories.

export interface IdentityOptions {
  /** Decides only a code's time step (§4.13). */
  readonly clock?: () => Date;
}

export function createIdentityDependencies(deps: ModuleDeps, options: IdentityOptions = {}): IdentityDependencies {
  const { auth, email } = deps;
  if (auth === undefined || email === undefined) {
    throw new Error("Identity needs the auth and email capabilities");
  }
  const clock = options.clock ?? (() => new Date());
  return Object.freeze({
    run: deps.runInTransaction,
    auth,
    email,
    logger: deps.logger,
    limitedLog: createLimitedLog(deps.logger),
    clock,
    async tenant(uow) {
      const { status, lifecycleVersion, configuration } = await getTenantContext(uow);
      return { status, lifecycleVersion, legalName: configuration.legalName };
    },
    users: userRepository,
    credentials: credentialRepository,
    twoFactor: twoFactorRepository,
    sessions: sessionRepository,
    links: linkRepository,
    attempts: attemptRepository,
  } satisfies IdentityDependencies);
}
