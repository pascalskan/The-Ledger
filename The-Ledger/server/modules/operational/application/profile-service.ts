import {
  buildPage,
  decodeCursor,
  encodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { z } from "zod";
import { AUDIT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { parseUserId, type UserId } from "../domain/ids";
import { parseClassification, ProfileLabel } from "../domain/worker";
import { actorWith, CEO_ONLY, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { classificationBody, fieldsOf, pageQuery, pmLabelBody, workerLabelBody } from "./inputs";
import { personRefs } from "./people";
import type { WorkerView, WorkerViews } from "./worker-view";

// UC3-13, 15 and 16, and Q3-05 to 08 and 18: profiles. No rate is read here: a Worker view is made
// by `worker-view.ts`.

/** For choosing a worker or a project manager. */
export interface ProfileRef {
  readonly userId: string;
  readonly displayName: string;
  readonly profileLabel: string | null;
}

const userCursor = z.strictObject({ userId: z.string().uuid() });

function pageOf(query: Readonly<Record<string, unknown>>): { limit: number; after: UserId | null } {
  fieldsOf(pageQuery, query);
  const { limit, cursor } = parsePageQuery(query);
  return { limit, after: cursor === undefined ? null : parseUserId("userId", decodeCursor(cursor, userCursor).userId) };
}

export function createProfileUseCases(deps: OperationalDependencies, views: WorkerViews) {
  async function found(uow: UnitOfWork, actor: Actor, workerId: UserId) {
    const profile = await deps.workers.findWorkerProfile(uow, actor.scope, workerId);
    if (profile === null) throw new NotFoundError();
    return profile;
  }

  const viewOf = async (uow: UnitOfWork, actor: Actor, workerId: UserId): Promise<WorkerView> =>
    (await views(uow, actor, [await found(uow, actor, workerId)]))[0]!;

  /** Steps 2 and 3 of §5. */
  async function locked(uow: UnitOfWork, actor: Actor, workerId: UserId) {
    await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update");
    return found(uow, actor, workerId);
  }

  /** One page over Identity's active users (§5.7): the cursor is the last user scanned. */
  async function activePage(
    uow: UnitOfWork,
    roles: readonly ("ceo" | "pm" | "worker")[],
    after: UserId | null,
    limit: number,
  ) {
    const users = await deps.users.listActiveUsers(uow, { roles, afterUserId: after ?? undefined, limit });
    const last = users[users.length - 1];
    const nextCursor = users.length === limit && last !== undefined ? encodeCursor({ userId: last.userId }) : null;
    return { users, pagination: { nextCursor, hasMore: nextCursor !== null, limit } };
  }

  return {
    async changeClassification(context: ExecutionContext, id: unknown, input: unknown): Promise<WorkerView> {
      const actor = actorWith(context, CEO_ONLY);
      const workerId = parseUserId("userId", id);
      const classification = parseClassification(fieldsOf(classificationBody, input).classification);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const profile = await locked(uow, actor, workerId);
        // Classification sets how a person is paid: not their own (§4.5).
        if (workerId === actor.userId) throw new RefusedError("OWN_PAY");
        if (profile.classification !== classification) {
          await deps.workers.updateWorkerProfile(uow, actor.scope, workerId, { classification });
          await uow.audit.append({
            entryType: AUDIT_TYPES.workerClassificationChanged,
            sourceObjectType: "WorkerProfile",
            sourceObjectId: workerId,
            previousValue: { classification: profile.classification },
            newValue: { classification },
          });
        }
        return viewOf(uow, actor, workerId);
      });
    },

    async setWorkerLabel(context: ExecutionContext, id: unknown, input: unknown): Promise<WorkerView> {
      const actor = actorWith(context, CEO_ONLY);
      const workerId = parseUserId("userId", id);
      const raw = fieldsOf(workerLabelBody, input).profileLabel;
      const label = raw === undefined ? undefined : raw === null ? null : new ProfileLabel(raw);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const profile = await locked(uow, actor, workerId);
        if (label !== undefined && (label?.value ?? null) !== profile.profileLabel) {
          await deps.workers.updateWorkerProfile(uow, actor.scope, workerId, { profileLabel: label });
          await uow.audit.append({
            entryType: AUDIT_TYPES.workerProfileUpdated,
            sourceObjectType: "WorkerProfile",
            sourceObjectId: workerId,
            newValue: { changedFields: ["profileLabel"] },
          });
        }
        return viewOf(uow, actor, workerId);
      });
    },

    async setPmLabel(context: ExecutionContext, id: unknown, input: unknown): Promise<ProfileRef> {
      const actor = actorWith(context, CEO_ONLY);
      const userId = parseUserId("userId", id);
      const raw = fieldsOf(pmLabelBody, input).profileLabel;
      const profileLabel = raw === null ? null : new ProfileLabel(raw);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const user = await deps.users.getUserContext(uow, userId);
        if (user === null) throw new NotFoundError();
        if (user.role !== "pm" && user.role !== "ceo") throw new RefusedError("NOT_ELIGIBLE");
        // With no profile, no label is what there already is: nothing is made for it.
        let changed =
          profileLabel !== null &&
          (await deps.pmProfiles.insertPmProfile(uow, { userId, profileLabel, createdBy: actor.userId }));
        if (!changed) {
          await deps.pmProfiles.lockPmProfile(uow, userId);
          const profile = await deps.pmProfiles.findPmProfile(uow, actor.scope, userId);
          if (profile === null && profileLabel !== null) throw new Error("The profile that was there cannot be read");
          changed = profile !== null && profile.profileLabel !== (profileLabel?.value ?? null);
          if (changed) await deps.pmProfiles.updatePmProfile(uow, actor.scope, userId, profileLabel);
        }
        if (changed) {
          await uow.audit.append({
            entryType: AUDIT_TYPES.pmProfileUpdated,
            sourceObjectType: "PmProfile",
            sourceObjectId: userId,
            newValue: { changedFields: ["profileLabel"] },
          });
        }
        const person = await personRefs(deps.users, uow, [userId]);
        return { userId, displayName: person(userId).displayName, profileLabel: profileLabel?.value ?? null };
      });
    },

    async getWorker(context: ExecutionContext, id: unknown): Promise<WorkerView> {
      const actor = actorWith(context, MANAGERS);
      const workerId = parseUserId("userId", id);
      return deps.run(context, (uow) => viewOf(uow, actor, workerId));
    },

    async listWorkers(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<WorkerView>> {
      const actor = actorWith(context, MANAGERS);
      const { limit, after } = pageOf(query);
      return deps.run(context, async (uow) => {
        const rows = await deps.workers.listWorkerProfiles(uow, actor.scope, after, limit + 1);
        const page = buildPage(rows, limit, ({ userId }) => ({ userId }));
        return { data: await views(uow, actor, page.data), pagination: page.pagination };
      });
    },

    /** Q3-07. A page may hold fewer than the limit, even none: only the cursor says there is more. */
    async listAssignableWorkers(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<ProfileRef>> {
      const actor = actorWith(context, MANAGERS);
      const { limit, after } = pageOf(query);
      return deps.run(context, async (uow) => {
        const { users, pagination } = await activePage(uow, ["worker"], after, limit);
        const profiles = await deps.workers.findWorkerProfiles(
          uow,
          actor.scope,
          users.map((user) => user.userId as UserId),
        );
        const labels = new Map(profiles.map((profile) => [profile.userId as string, profile.profileLabel]));
        const data = users
          .filter((user) => labels.has(user.userId))
          .map(({ userId, displayName }) => ({ userId, displayName, profileLabel: labels.get(userId)! }));
        return { data, pagination };
      });
    },

    /** Q3-08. */
    async listProjectManagers(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<ProfileRef>> {
      const actor = actorWith(context, MANAGERS);
      const { limit, after } = pageOf(query);
      return deps.run(context, async (uow) => {
        const { users, pagination } = await activePage(uow, ["pm", "ceo"], after, limit);
        const profiles = await deps.pmProfiles.findPmProfiles(
          uow,
          actor.scope,
          users.map((user) => user.userId as UserId),
        );
        const labels = new Map(profiles.map((profile) => [profile.userId as string, profile.profileLabel]));
        const data = users.map(({ userId, displayName }) => ({
          userId,
          displayName,
          profileLabel: labels.get(userId) ?? null,
        }));
        return { data, pagination };
      });
    },

    /** Q3-18: a worker's own label and nothing else. With no profile there is no label. */
    async getOwnProfile(context: ExecutionContext): Promise<{ readonly profileLabel: string | null }> {
      const actor = actorWith(context, ["worker"]);
      return deps.run(context, async (uow) => {
        const profile = await deps.workers.findWorkerProfile(uow, actor.scope, actor.userId);
        return { profileLabel: profile?.profileLabel ?? null };
      });
    },
  };
}

export type ProfileUseCases = ReturnType<typeof createProfileUseCases>;
