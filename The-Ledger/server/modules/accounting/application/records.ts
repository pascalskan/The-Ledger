import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type RunInTransaction,
  type UnitOfWork,
} from "../../../platform";
import { readAccountingFacts } from "../../financial_normalization";
import { PROVIDERS, type Provider } from "../domain/providers";
import {
  ROW_STATUSES,
  type AttemptRow,
  type RecordKey,
  type RecordRepository,
  type RecordRow,
  type Summary,
} from "../domain/record-store";
import { displayStatus, type AccountingStatus } from "../domain/state-machine";
import { actorFor, parsed, says } from "./context";

// The record list, one record with its attempts, and the summary (Phase 6 specification §5, §6).

export interface RecordDependencies {
  readonly run: RunInTransaction;
  readonly records: RecordRepository<UnitOfWork>;
  /** Operational's `getJobContexts`: at most 200 ids. */
  readonly jobs: (uow: UnitOfWork, jobIds: readonly string[]) => Promise<readonly { jobId: string; title: string }[]>;
}

export interface RecordView {
  readonly recordId: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly provider: Provider | null;
  readonly accountingStatus: AccountingStatus;
  readonly blocked: "provider_off" | null;
  readonly correctionRequired: boolean;
  readonly simulated: boolean;
  readonly failureCode: string | null;
  readonly attemptCount: number;
  readonly nextAttemptAt: string | null;
  readonly excludedReason: string | null;
  /** New with every change of the row; an answer sends it back. Opaque. */
  readonly version: string;
  readonly unsettledAttemptId: string | null;
  readonly checkAttemptId: string | null;
  readonly answerNote: string | null;
  readonly current: RecordRow["current"];
  readonly held: RecordRow["held"];
}

export type AttemptView = Omit<AttemptRow, "attemptNo">;
export type RecordDetail = RecordView & { readonly attempts: Page<AttemptView> };

const MICROS = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
const time = z
  .string()
  .regex(MICROS)
  .refine((text) => !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text.slice(0, 23)));
const uuid = z.string().uuid();
const recordCursor = z.strictObject({ at: time, id: uuid });
const attemptCursor = z.strictObject({ no: z.number().int().positive().max(2_147_483_647) });

const filters = z.strictObject({
  limit: z.unknown().optional(),
  cursor: z.unknown().optional(),
  status: z.enum(ROW_STATUSES, says("Choose one of the statuses.")).optional(),
  provider: z.enum(PROVIDERS, says("Choose one of the providers.")).optional(),
  jobId: z.string().uuid("Give a job's id.").optional(),
  correctionRequired: z
    .enum(["true", "false"], says("Use true or false."))
    .transform((text) => text === "true")
    .optional(),
});

/** Responses carry milliseconds; only a cursor keeps the database's microseconds. */
const millis = (time: string | null): string | null => (time === null ? null : new Date(time).toISOString());

async function viewsOf(
  deps: RecordDependencies,
  uow: UnitOfWork,
  rows: readonly RecordRow[],
): Promise<RecordView[]> {
  const jobIds = [...new Set(rows.map((row) => row.jobId))];
  const titles = new Map(
    (jobIds.length === 0 ? [] : await deps.jobs(uow, jobIds)).map((job) => [job.jobId, job.title]),
  );
  const enabled = new Set(await deps.records.enabledProviders(uow));
  return rows.map((row) => {
    const accountingStatus = displayStatus({
      status: row.status,
      needsCheck: row.needsCheck,
      excluded: row.excluded,
      confirmedHow: row.held.how,
    });
    const waits = accountingStatus === "waiting" || accountingStatus === "retry_required";
    return {
      recordId: row.recordId,
      jobId: row.jobId,
      jobTitle: titles.get(row.jobId) ?? "",
      provider: row.provider,
      accountingStatus,
      blocked: waits && !enabled.has(row.provider) ? ("provider_off" as const) : null,
      correctionRequired: row.correctionRequired,
      simulated: row.provider === "simulated",
      failureCode: row.failureCode,
      attemptCount: row.attemptCount,
      nextAttemptAt: millis(row.nextAttemptAt),
      excludedReason: row.excludedReason,
      version: row.version,
      unsettledAttemptId: row.unsettledAttemptId,
      checkAttemptId: row.checkAttemptId,
      answerNote: row.answerNote,
      current: row.current,
      held: { ...row.held, confirmedAt: millis(row.held.confirmedAt) },
    };
  });
}

/** An expense of the company that has no row: what Financial says, held by nobody. */
async function unqueued(deps: RecordDependencies, uow: UnitOfWork, recordId: string): Promise<RecordView> {
  const [facts] = await readAccountingFacts(uow, [recordId]);
  if (facts === undefined) throw new NotFoundError();
  const [job] = await deps.jobs(uow, [facts.jobId]);
  const { amount, currency, entryDate, category, voided, sequence } = facts;
  return {
    recordId,
    jobId: facts.jobId,
    jobTitle: job?.title ?? "",
    provider: null,
    accountingStatus: displayStatus(null),
    blocked: null,
    correctionRequired: false,
    simulated: false,
    failureCode: null,
    attemptCount: 0,
    nextAttemptAt: null,
    excludedReason: null,
    // No row, so nothing that changes; no answer is taken for it.
    version: "0",
    unsettledAttemptId: null,
    checkAttemptId: null,
    answerNote: null,
    current: { amount, currency, entryDate, category, voided, sequence },
    held: {
      state: "nothing",
      amount: null,
      entryDate: null,
      category: null,
      externalId: null,
      confirmedAt: null,
      how: null,
    },
  };
}

/** The records named, as the list shows them, in the order given. Each has a row. */
export async function recordViews(
  deps: RecordDependencies,
  uow: UnitOfWork,
  recordIds: readonly string[],
): Promise<RecordView[]> {
  const found = new Map((await deps.records.many(uow, recordIds)).map((row) => [row.recordId, row]));
  return viewsOf(deps, uow, recordIds.flatMap((recordId) => found.get(recordId) ?? []));
}

export function createRecordUseCases(deps: RecordDependencies) {
  return Object.freeze({
    async list(context: ExecutionContext, input: Record<string, unknown>): Promise<Page<RecordView>> {
      actorFor(context, "readAccounting");
      const { limit: _limit, cursor: _cursor, ...filter } = parsed(filters, input, "query");
      const { limit, cursor } = parsePageQuery(input);
      const after: RecordKey | null =
        cursor === undefined
          ? null
          : (({ at, id }) => ({ createdAt: at, syncId: id }))(decodeCursor(cursor, recordCursor));
      return deps.run(context, async (uow) => {
        const found = await deps.records.list(uow, filter, after, limit + 1);
        const page = buildPage(found, limit, (row) => ({ at: row.createdAt, id: row.syncId }));
        return { data: await viewsOf(deps, uow, page.data), pagination: page.pagination };
      });
    },

    async one(context: ExecutionContext, rawId: unknown, input: Record<string, unknown>): Promise<RecordDetail> {
      actorFor(context, "readAccounting");
      const parsedId = uuid.safeParse(rawId);
      if (!parsedId.success) throw new NotFoundError();
      const recordId = parsedId.data.toLowerCase();
      parsed(z.strictObject({ limit: z.unknown().optional(), cursor: z.unknown().optional() }), input, "query");
      const { limit, cursor } = parsePageQuery(input);
      const before = cursor === undefined ? null : decodeCursor(cursor, attemptCursor).no;
      return deps.run(context, async (uow) => {
        const row = await deps.records.one(uow, recordId);
        const view = row === null ? await unqueued(deps, uow, recordId) : (await viewsOf(deps, uow, [row]))[0]!;
        const found = row === null ? [] : await deps.records.attempts(uow, row.syncId, before, limit + 1);
        const page = buildPage(found, limit, (attempt) => ({ no: attempt.attemptNo }));
        const data = page.data.map(({ attemptNo: _, ...attempt }) => ({
          ...attempt,
          createdAt: millis(attempt.createdAt)!,
        }));
        return { ...view, attempts: { data, pagination: page.pagination } };
      });
    },

    async summary(context: ExecutionContext, input: Record<string, unknown>): Promise<Summary> {
      actorFor(context, "readAccounting");
      parsed(z.strictObject({}), input, "query");
      return deps.run(context, (uow) => deps.records.summary(uow));
    },
  });
}

export type RecordUseCases = ReturnType<typeof createRecordUseCases>;
