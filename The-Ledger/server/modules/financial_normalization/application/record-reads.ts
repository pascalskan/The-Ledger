import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  ForbiddenError,
  NotFoundError,
  parsePageQuery,
  ValidationError,
  type ExecutionContext,
  type Page,
  type RunInTransaction,
  type UnitOfWork,
} from "../../../platform";
import type { getJobContext, getJobContexts, listManagedJobIds } from "../../operational";
import { may, reachesJob, rolesFor, type Act, type Person } from "../domain/access-policy";
import { jobTotals, type JobTotals } from "../domain/job-totals";
import type { RecordPosition, RecordReadRepository, StoredRecord } from "../domain/read-model";
import { RECORD_STATUSES, RECORD_TYPES } from "../domain/values";
import { readPeople, type Users } from "./people";
import { correctionViews, recordView, requestView, type RecordDetailView, type RecordView } from "./record-views";

// Q5-01 to 03 (§5.6): one unit, no lock, no write. The role is refused before any row is read, and a
// job a manager does not manage now answers as an unknown one does (D-25).

export interface ReadDependencies {
  readonly run: RunInTransaction;
  readonly records: RecordReadRepository<UnitOfWork>;
  readonly users: Users;
  readonly jobs: {
    readonly getJobContext: typeof getJobContext;
    readonly getJobContexts: typeof getJobContexts;
    readonly listManagedJobIds: typeof listManagedJobIds;
  };
}

export type TotalsView = JobTotals & { readonly jobId: string; readonly pendingRequests: number };

const uuid = z.string().uuid().transform((value) => value.toLowerCase());
const listQuery = z.strictObject({
  jobId: uuid.optional(),
  workerId: uuid.optional(),
  type: z.enum(RECORD_TYPES).optional(),
  status: z.enum(RECORD_STATUSES).optional(),
  chargeDiffers: z.literal("true").optional(),
  payrollRecordId: uuid.optional(),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});
/**
 * A real time, so that the cast in the query cannot fail. `Date` rolls 30 February over, and takes year
 * 0000, which PostgreSQL does not. It holds milliseconds: the text is kept to the microsecond.
 */
const isTime = (text: string) => {
  const toMillisecond = `${text.slice(0, 23)}Z`;
  const time = Date.parse(toMillisecond);
  return !text.startsWith("0000") && !Number.isNaN(time) && new Date(time).toISOString() === toMillisecond;
};
const position = z.strictObject({
  approvedAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/).refine(isTime),
  recordId: uuid,
});

function parsed<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown, name: string): Output {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) details[issue.path.join(".") || name] = [issue.message];
  throw new ValidationError(undefined, details);
}

/** The signed-in person, or 403 if the act is not theirs: decided before any row is read. */
function actorFor(context: ExecutionContext, act: Act): Person {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !(rolesFor(act) as readonly string[]).includes(actor.role)) {
    throw new ForbiddenError();
  }
  return { userId: actor.userId.toLowerCase(), role: actor.role };
}

export function createRecordReads(deps: ReadDependencies) {
  /** The jobs whose records the reader reaches: null for every job. */
  const reach = async (uow: UnitOfWork, actor: Person): Promise<readonly string[] | null> =>
    may(actor.role, "reachEveryJob") ? null : deps.jobs.listManagedJobIds(uow, actor.userId);

  async function views(uow: UnitOfWork, actor: Person, rows: readonly StoredRecord[]): Promise<RecordView[]> {
    if (rows.length === 0) return [];
    const titles = new Map<string, string>(
      (await deps.jobs.getJobContexts(uow, [...new Set(rows.map((row) => row.jobId))])).map((job) => [
        job.jobId as string,
        job.title,
      ]),
    );
    const people = await readPeople(
      deps.users,
      uow,
      rows.flatMap((row) => [row.workerId, row.isDirect ? row.submittedBy : null, row.approvedBy]),
    );
    return rows.map((row) => recordView(actor, row, titles.get(row.jobId)!, people));
  }

  return Object.freeze({
    /** Q5-01, newest approved first. */
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<RecordView>> {
      const actor = actorFor(context, "readRecords");
      // Whatever its value: asking at all is what is refused.
      if (query.payrollRecordId !== undefined && !may(actor.role, "seePayrollFacts")) throw new ForbiddenError();
      const fields = parsed(listQuery, query, "query");
      const { limit, cursor } = parsePageQuery(query);
      const after: RecordPosition | null = cursor === undefined ? null : decodeCursor(cursor, position);
      return deps.run(context, async (uow) => {
        let jobIds = await reach(uow, actor);
        if (fields.jobId !== undefined) {
          // An unknown job, and one out of reach, are not found.
          const found =
            jobIds === null
              ? (await deps.jobs.getJobContext(uow, fields.jobId)) !== null
              : jobIds.includes(fields.jobId);
          if (!found) throw new NotFoundError();
          jobIds = [fields.jobId];
        }
        const rows = await deps.records.listRecords(uow, {
          jobIds,
          workerId: fields.workerId ?? null,
          recordType: fields.type ?? null,
          status: fields.status ?? null,
          chargeDiffers: fields.chargeDiffers === "true",
          payrollRecordId: fields.payrollRecordId ?? null,
          after,
          limit: limit + 1,
        });
        const page = buildPage(rows, limit, (row) => ({ approvedAt: row.position, recordId: row.recordId }));
        return { ...page, data: await views(uow, actor, page.data) };
      });
    },

    /** Q5-02. */
    async get(context: ExecutionContext, id: unknown): Promise<RecordDetailView> {
      const actor = actorFor(context, "readRecords");
      actorFor(context, "readCorrections");
      const recordId = parsed(uuid, id, "recordId");
      return deps.run(context, async (uow) => {
        const record = await deps.records.findRecord(uow, recordId);
        if (record === null) throw new NotFoundError();
        // One read of the job gives its manager, for the scope, and its title.
        const job = await deps.jobs.getJobContext(uow, record.jobId);
        if (job === null || !reachesJob(actor, job.assignedPmId === actor.userId)) throw new NotFoundError();
        const corrections = await deps.records.listCorrections(uow, recordId);
        const requests = await deps.records.listRequests(uow, recordId);
        const people = await readPeople(deps.users, uow, [
          record.workerId,
          record.isDirect ? record.submittedBy : null,
          record.approvedBy,
          ...corrections.map((correction) => correction.approvedBy),
          ...requests.flatMap((request) => [request.requestedBy, request.decidedBy]),
        ]);
        return {
          ...recordView(actor, record, job.title, people),
          corrections: correctionViews(actor, record, corrections, people),
          requests: requests.map((request) => requestView(actor, record, request, people)),
        };
      });
    },

    /** Q5-03: one total for everybody who may read it (D-50). */
    async totals(context: ExecutionContext, id: unknown): Promise<TotalsView> {
      const actor = actorFor(context, "readJobTotals");
      const jobId = parsed(uuid, id, "jobId");
      return deps.run(context, async (uow) => {
        const job = await deps.jobs.getJobContext(uow, jobId);
        if (job === null || !reachesJob(actor, job.assignedPmId === actor.userId)) throw new NotFoundError();
        const { sums, pendingRequests } = await deps.records.sumJob(uow, jobId);
        return { jobId, ...jobTotals(sums), pendingRequests };
      });
    },
  });
}

export type RecordReads = ReturnType<typeof createRecordReads>;
