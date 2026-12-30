import { z } from "zod";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ExecutionContext,
  type RunInTransaction,
  type UnitOfWork,
} from "../../../platform";
import type { findUnappliedUsage, readUsageNames } from "../../inventory";
import type { getJobContext, getJobContexts, listManagedJobIds } from "../../operational";
import { hidesValues, marksHiddenValues, may, reachesJob, type Act, type Person } from "../domain/access-policy";
import type { RecordReadRepository, StoredRecord } from "../domain/read-model";
import type { RecordType } from "../domain/values";
import type { Users } from "./people";

// What every use case of the module sent over HTTP shares, and all the API layer takes from below it.

export { may, type Act, type Person };
export { CORRECTION_KINDS, RECORD_STATUSES, RECORD_TYPES, REQUEST_STATUSES, type RecordType } from "../domain/values";

export interface ReadDependencies {
  readonly run: RunInTransaction;
  readonly records: RecordReadRepository<UnitOfWork>;
  readonly users: Users;
  readonly jobs: {
    readonly getJobContext: typeof getJobContext;
    readonly getJobContexts: typeof getJobContexts;
    readonly listManagedJobIds: typeof listManagedJobIds;
  };
  readonly inventory: {
    readonly readUsageNames: typeof readUsageNames;
    readonly findUnappliedUsage: typeof findUnappliedUsage;
  };
}

/**
 * A real time, so that the cast in the query cannot fail. `Date` rolls 30 February over, and takes year
 * 0000, which PostgreSQL does not. It holds milliseconds: the text is kept to the microsecond.
 */
export const isTime = (text: string) => {
  const toMillisecond = `${text.slice(0, 23)}Z`;
  const time = Date.parse(toMillisecond);
  return !text.startsWith("0000") && !Number.isNaN(time) && new Date(time).toISOString() === toMillisecond;
};

/** The signed-in person, or 403 if the act is not theirs: decided before any row is read. */
export function actorFor(context: ExecutionContext, act: Act): Person {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !may(actor.role, act)) throw new ForbiddenError();
  return { userId: actor.userId.toLowerCase(), role: actor.role };
}

export const uuid = z.string().uuid().transform((value) => value.toLowerCase());

export function parsed<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown, name: string): Output {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) details[issue.path.join(".") || name] = [issue.message];
  throw new ValidationError(undefined, details);
}

/** The cursor of every list of records: newest approved first. */
export const recordPosition = z.strictObject({
  approvedAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/).refine(isTime),
  recordId: uuid,
});

/** The jobs whose records the reader reaches: null for every job. */
export const jobsInReach = async (
  deps: Pick<ReadDependencies, "jobs">,
  uow: UnitOfWork,
  actor: Person,
): Promise<readonly string[] | null> =>
  may(actor.role, "reachEveryJob") ? null : deps.jobs.listManagedJobIds(uow, actor.userId);

/**
 * The job, or `404`: an unknown one, and one out of the reader's reach, answer alike. One read gives
 * its manager, for the scope, and its title.
 */
export async function reachedJob(deps: Pick<ReadDependencies, "jobs">, uow: UnitOfWork, actor: Person, jobId: string) {
  const job = await deps.jobs.getJobContext(uow, jobId);
  if (job === null || !reachesJob(actor, job.assignedPmId === actor.userId)) throw new NotFoundError();
  return job;
}

/** The titles of one page's jobs, at most 200, in one read. */
export async function jobTitles(
  deps: Pick<ReadDependencies, "jobs">,
  uow: UnitOfWork,
  jobIds: readonly string[],
): Promise<(jobId: string) => string> {
  const titles = new Map<string, string>(
    (await deps.jobs.getJobContexts(uow, [...new Set(jobIds)])).map((job) => [job.jobId as string, job.title]),
  );
  return (jobId) => {
    const title = titles.get(jobId);
    if (title === undefined) throw new Error("A record names a job Operational does not know");
    return title;
  };
}

/** The people a record names. Who sent it is named only of a direct cost (§6.2). */
export const peopleOfRecord = (record: StoredRecord): readonly (string | null)[] => [
  record.workerId,
  record.isDirect ? record.submittedBy : null,
  record.approvedBy,
];

/** What one reader's answers hold: the views and the output schemas are both made from this. */
export interface Sight {
  readonly hides: (recordType: RecordType) => boolean;
  /** A request says whether a value was left out of it. */
  readonly marksHidden: boolean;
  readonly payrollFacts: boolean;
  readonly classification: boolean;
  /** A request detail says what an approval would ask (§6.2). */
  readonly decides: boolean;
}

export const sightOf = (actor: Person): Sight => ({
  hides: (recordType) => hidesValues(actor, recordType),
  marksHidden: marksHiddenValues(actor),
  payrollFacts: may(actor.role, "seePayrollFacts"),
  classification: may(actor.role, "seeClassification"),
  decides: may(actor.role, "approveCorrection"),
});
