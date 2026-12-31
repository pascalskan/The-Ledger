import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  ForbiddenError,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
  type UserAuthorityPort,
  type RunInTransaction,
  ValidationError,
} from "../../../platform";
import { isCrewMember, isLimitedToOwnJobs, UNFINISHED_JOB_STATUSES } from "../domain/access-policy";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { firstName, jobSummary, roleLabel } from "../domain/client-content";
import type { CrewNameRecord, CrewNameRepository, JobSummaryRepository } from "../domain/repositories";
import { actorFor, idOf, runAs } from "./context";
import { crewNameFields, fieldsOf, summaryFields } from "./inputs";
import type { Operational, People } from "./operations";

// UC6a-06 and UC6a-07: what staff write for a client to read. The CEO, or the PM who manages the job
// at that moment: the actor's row is locked, then the job (§5.4), and only then is it asked whose it
// is. An audit entry names the fields that changed, never their text.

/** The most ids one read of another module takes. */
const AT_ONCE = 200;

export interface ContentDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly summaries: JobSummaryRepository<UnitOfWork>;
  readonly crewNames: CrewNameRepository<UnitOfWork>;
  readonly operational: Operational;
  readonly people: People;
}

export interface SummaryView {
  readonly jobId: string;
  readonly summary: string | null;
  readonly updatedAt: Date | null;
}

const nameCursor = z.strictObject({ userId: z.string().uuid() });
const nameQuery = z.strictObject({ limit: z.unknown(), cursor: z.unknown() }).partial();

function chunks<T>(all: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < all.length; at += AT_ONCE) out.push(all.slice(at, at + AT_ONCE));
  return out;
}

export function createClientContent(deps: ContentDependencies) {
  const { operational } = deps;

  /** Locks the job, then refuses a PM who does not manage it now. */
  async function lockedJob(uow: UnitOfWork, context: ExecutionContext, jobId: string): Promise<void> {
    const { actor } = context;
    if (actor.kind !== "user") throw new ForbiddenError();
    if ((await operational.lockJobForSubmission(uow, jobId)) === null) throw new NotFoundError();
    if (isLimitedToOwnJobs(actor.role) && !(await operational.isJobManager(uow, jobId, actor.userId))) {
      throw new ForbiddenError();
    }
  }

  /** Who is assigned now to the unfinished jobs a manager runs, and on which of those jobs. */
  async function crewOfManager(uow: UnitOfWork, managerId: string): Promise<Map<string, string[]>> {
    const jobIds = await operational.listManagedJobIds(uow, managerId, UNFINISHED_JOB_STATUSES);
    const jobsOfClient = new Map<string, string[]>();
    const clientOfSite = new Map<string, string>();
    for (const some of chunks(jobIds)) {
      for (const job of await operational.getJobContexts(uow, some)) {
        let clientId = clientOfSite.get(job.siteId);
        if (clientId === undefined) {
          const site = await operational.getSiteOwner(uow, job.siteId);
          if (site === null) continue;
          clientId = site.clientId;
          clientOfSite.set(job.siteId, clientId);
        }
        jobsOfClient.set(clientId, [...(jobsOfClient.get(clientId) ?? []), job.jobId]);
      }
    }
    const crew = new Map<string, string[]>();
    for (const [clientId, ids] of jobsOfClient) {
      for (const some of chunks(ids)) {
        for (const member of await operational.listClientJobCrew(uow, clientId, some)) {
          crew.set(member.internalWorkerUserId, [...(crew.get(member.internalWorkerUserId) ?? []), member.jobId]);
        }
      }
    }
    return crew;
  }

  /** A PM names only a worker now on a job of theirs, confirmed with that job locked. */
  async function assertOwnCrew(uow: UnitOfWork, managerId: string, workerId: string): Promise<void> {
    const jobIds = (await crewOfManager(uow, managerId)).get(workerId) ?? [];
    for (const jobId of [...jobIds].sort()) {
      if ((await operational.lockJobForSubmission(uow, jobId)) === null) continue;
      if (!(await operational.isJobManager(uow, jobId, managerId))) continue;
      const owner = await operational.getJobOwner(uow, jobId);
      if (owner === null) continue;
      const crew = await operational.listClientJobCrew(uow, owner.clientId, [jobId]);
      if (crew.some((member) => member.internalWorkerUserId === workerId)) return;
    }
    throw new ForbiddenError();
  }

  async function summaryOf(uow: UnitOfWork, jobId: string): Promise<SummaryView> {
    const [found] = await deps.summaries.find(uow, [jobId]);
    return { jobId, summary: found?.summary ?? null, updatedAt: found?.updatedAt ?? null };
  }

  return {
    async summary(context: ExecutionContext, rawJobId: unknown): Promise<SummaryView> {
      actorFor(context, "writeClientText");
      const jobId = idOf(rawJobId);
      return runAs(deps, context, "writeClientText", async (uow) => {
        await lockedJob(uow, context, jobId);
        return summaryOf(uow, jobId);
      });
    },

    async writeSummary(context: ExecutionContext, rawJobId: unknown, body: unknown): Promise<SummaryView> {
      const actorId = actorFor(context, "writeClientText");
      const jobId = idOf(rawJobId);
      const summary = jobSummary(fieldsOf(summaryFields, body).summary);
      return runAs(deps, context, "writeClientText", async (uow) => {
        await lockedJob(uow, context, jobId);
        if (await deps.summaries.write(uow, jobId, summary, actorId)) {
          const job = await operational.getJobOwner(uow, jobId);
          if (job === null) throw new NotFoundError();
          await uow.audit.append({
            entryType: AUDIT_CATALOGUE.jobSummaryChanged.type,
            sourceObjectType: "Job",
            sourceObjectId: jobId,
            clientId: job.clientId,
            jobId,
            siteId: job.siteId,
            metadata: { changedFields: ["summary"] },
          });
        }
        return summaryOf(uow, jobId);
      });
    },

    async crewNames(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<CrewNameRecord>> {
      const actorId = actorFor(context, "writeClientText");
      if (!nameQuery.safeParse(query).success) {
        throw new ValidationError(undefined, { query: ["This request's query is not valid."] });
      }
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, nameCursor).userId;
      return runAs(deps, context, "writeClientText", async (uow) => {
        const { actor } = context;
        const own =
          actor.kind === "user" && isLimitedToOwnJobs(actor.role)
            ? [...(await crewOfManager(uow, actorId)).keys()]
            : null;
        const rows = await deps.crewNames.list(uow, after, limit + 1, own);
        return buildPage(rows, limit, (row) => ({ userId: row.userId }));
      });
    },

    async writeCrewName(context: ExecutionContext, rawUserId: unknown, body: unknown): Promise<CrewNameRecord> {
      const actorId = actorFor(context, "writeClientText");
      const userId = idOf(rawUserId);
      const given = fieldsOf(crewNameFields, body);
      const entry = { userId, firstName: firstName(given.firstName), roleLabel: roleLabel(given.roleLabel) };
      return runAs(deps, context, "writeClientText", async (uow) => {
        const user = await deps.people.getUserContext(uow, userId);
        if (user === null) throw new NotFoundError();
        if (!isCrewMember(user.role)) throw new ForbiddenError();
        const { actor } = context;
        if (actor.kind === "user" && isLimitedToOwnJobs(actor.role)) await assertOwnCrew(uow, actorId, userId);
        const changedFields = await deps.crewNames.write(uow, entry, actorId);
        if (changedFields.length > 0) {
          await uow.audit.append({
            entryType: AUDIT_CATALOGUE.crewNameChanged.type,
            sourceObjectType: "User",
            sourceObjectId: userId,
            metadata: { changedFields },
          });
        }
        const [saved] = await deps.crewNames.find(uow, [userId]);
        return saved!;
      });
    },
  };
}

export type ClientContent = ReturnType<typeof createClientContent>;
