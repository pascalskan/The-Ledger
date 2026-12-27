import type { ExecutionContext } from "../../../platform";
import { actorWith, type OperationalDependencies } from "./context";

// Q3-18, a worker's own query (§4.4 point 2): it is built from the shared dependencies alone, with no
// views and so no way to a rate.

export function createOwnProfileUseCases(deps: OperationalDependencies) {
  return {
    /** A worker's own label and nothing else. With no profile there is no label. */
    async getOwnProfile(context: ExecutionContext): Promise<{ readonly profileLabel: string | null }> {
      const actor = actorWith(context, ["worker"]);
      return deps.run(context, async (uow) => {
        const profile = await deps.workers.findWorkerProfile(uow, actor.scope, actor.userId);
        return { profileLabel: profile?.profileLabel ?? null };
      });
    },
  };
}

export type OwnProfileUseCases = ReturnType<typeof createOwnProfileUseCases>;
