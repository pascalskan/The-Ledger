import type { ModuleDeps } from "../../platform";
import { getTenantContext } from "../tenant";
import { createLimitedLog } from "./application/limited-log";
import { createResetBucket, type ResetBucketGate } from "./application/reset-bucket";
import type { CoreDependencies, IdentityDependencies, WorkerDependencies } from "./application/context";
import { archivedEquipmentPort, archivedWorkPort } from "./application/ports";
import { attemptRepository } from "./infrastructure/attempt-repository";
import { credentialRepository } from "./infrastructure/credential-repository";
import { linkRepository } from "./infrastructure/link-repository";
import { sessionRepository } from "./infrastructure/session-repository";
import { twoFactorRepository } from "./infrastructure/two-factor-repository";
import { userRepository } from "./infrastructure/user-repository";

// What the use cases are given: the platform's members and the module's own repositories.

export interface IdentityOptions {
  /** Decides only a code's time step (§4.13) and the process limit of UC2-06. */
  readonly clock?: () => Date;
  /** One for the process, however many routers are built. */
  readonly resetBucket?: ResetBucketGate;
}

export function createCoreDependencies(logger: ModuleDeps["logger"]): CoreDependencies {
  return Object.freeze({
    logger,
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
  } satisfies CoreDependencies);
}

export function createWorkerDependencies(deps: ModuleDeps): WorkerDependencies {
  const { email } = deps;
  if (email === undefined) throw new Error("Identity needs the email capability");
  return Object.freeze({ ...createCoreDependencies(deps.logger), email });
}

/** Called while the routers are built: only then can a port be found. */
export function createIdentityDependencies(deps: ModuleDeps, options: IdentityOptions = {}): IdentityDependencies {
  const { auth } = deps;
  if (auth === undefined) throw new Error("Identity needs the auth capability");
  const clock = options.clock ?? (() => new Date());
  return Object.freeze({
    ...createWorkerDependencies(deps),
    run: deps.runInTransaction,
    auth,
    limitedLog: createLimitedLog(deps.logger),
    clock,
    resetBucket: options.resetBucket ?? createResetBucket(),
    archivedWork: deps.ports.find(archivedWorkPort),
    archivedEquipment: deps.ports.find(archivedEquipmentPort),
  } satisfies IdentityDependencies);
}
