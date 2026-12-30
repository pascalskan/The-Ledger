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
} from "../../../platform";
import type { UsageNames } from "../../inventory";
import { jobTotals, type JobTotals } from "../domain/job-totals";
import type { Chain, RecordPosition, StoredCurrent, StoredDetail, StoredRecord } from "../domain/read-model";
import { RECORD_STATUSES, RECORD_TYPES, statusAfter } from "../domain/values";
import {
  actorFor,
  jobsInReach,
  jobTitles,
  may,
  parsed,
  peopleOfRecord,
  reachedJob,
  recordPosition,
  sightOf,
  uuid,
  type Person,
  type ReadDependencies,
} from "./context";
import { readPeople } from "./people";
import { correctionViews, recordView, requestView, type RecordDetailView, type RecordView } from "./record-views";

// Q5-01 to 03 (§5.6): one unit, no lock, no write. The role is refused before any row is read, and a
// job a manager does not manage now answers as an unknown one does (D-25).

export type TotalsView = JobTotals & { readonly jobId: string; readonly pendingRequests: number };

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
/** The names of what the records used, as they are now. */
export function namesOf(deps: Pick<ReadDependencies, "inventory">, uow: UnitOfWork, rows: readonly StoredRecord[]): Promise<UsageNames> {
  const details = rows.map((row) => row.detail);
  return deps.inventory.readUsageNames(uow, {
    stockItemIds: details.flatMap((d) => (d.recordType === "inventory_mutation" ? [d.stockItemId] : [])),
    assetIds: details.flatMap((d) => (d.recordType === "equipment_usage_record" ? [d.assetId] : [])),
    locationIds: details.flatMap((d) => (d.recordType === "inventory_mutation" ? [d.locationId] : [])),
  });
}

/** A record's state as approved. */
function asApproved(detail: StoredDetail): StoredCurrent {
  const none = { quantity: null, unitValue: null, workedSeconds: null, category: null, dateIncurred: null, description: null };
  switch (detail.recordType) {
    case "timesheet_entry":
      return { ...none, quantity: String(detail.billableSeconds), unitValue: detail.rate, workedSeconds: detail.workedSeconds };
    case "inventory_mutation":
      return { ...none, quantity: detail.quantity, unitValue: detail.unitCost };
    case "equipment_usage_record":
      return { ...none, quantity: String(detail.durationMinutes), unitValue: detail.costRate };
    case "expense_entry":
      return { ...none, category: detail.category, dateIncurred: detail.dateIncurred, description: detail.description };
    case "invoice_line_item":
      return none;
  }
}

/**
 * The record as its chain says it is. The record and the chain are two statements, and an approval can
 * come between them: everything a correction changes is taken from the chain, so the two agree. The
 * other of a cost and its charge is for show only (§4.7).
 */
export function headOf(record: StoredRecord, chain: Chain): StoredRecord {
  const latest = chain.corrections.at(-1);
  const currentAmount = latest?.correctedAmount ?? record.originalAmount;
  const { charge, detail } = record;
  return {
    ...record,
    currentAmount,
    status: latest === undefined ? "normalized" : statusAfter(latest.kind),
    sequence: latest?.sequence ?? 0,
    pendingRequestId: chain.requests.find((request) => request.status === "pending")?.requestId ?? null,
    current:
      latest === undefined
        ? asApproved(detail)
        : {
            quantity: latest.correctedQuantity,
            unitValue: latest.correctedUnitValue,
            workedSeconds: latest.correctedWorkedSeconds,
            category: latest.correctedCategory,
            dateIncurred: latest.correctedDateIncurred,
            description: latest.correctedDescription,
          },
    charge:
      charge === null
        ? null
        : {
            ...charge,
            ...(detail.recordType === "expense_entry" ? { expenseAmount: currentAmount } : { chargeAmount: currentAmount }),
          },
  };
}

export function createRecordReads(deps: ReadDependencies) {
  async function views(uow: UnitOfWork, actor: Person, rows: readonly StoredRecord[]): Promise<RecordView[]> {
    if (rows.length === 0) return [];
    const sight = sightOf(actor);
    const titles = await jobTitles(deps, uow, rows.map((row) => row.jobId));
    const names = await namesOf(deps, uow, rows);
    const people = await readPeople(deps.users, uow, rows.flatMap(peopleOfRecord));
    return rows.map((row) => recordView(sight, row, titles(row.jobId), people, names));
  }

  return Object.freeze({
    /** Q5-01, newest approved first. */
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<RecordView>> {
      const actor = actorFor(context, "readRecords");
      // Whatever its value: asking at all is what is refused.
      if (query.payrollRecordId !== undefined && !may(actor.role, "seePayrollFacts")) throw new ForbiddenError();
      const fields = parsed(listQuery, query, "query");
      const { limit, cursor } = parsePageQuery(query);
      const after: RecordPosition | null = cursor === undefined ? null : decodeCursor(cursor, recordPosition);
      return deps.run(context, async (uow) => {
        let jobIds = await jobsInReach(deps, uow, actor);
        if (fields.jobId !== undefined) {
          // An unknown job, and one out of reach, are not found.
          if (jobIds === null) await reachedJob(deps, uow, actor, fields.jobId);
          else if (!jobIds.includes(fields.jobId)) throw new NotFoundError();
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
        const found = await deps.records.findRecord(uow, recordId);
        if (found === null) throw new NotFoundError();
        const job = await reachedJob(deps, uow, actor, found.jobId);
        const chain = await deps.records.readChain(uow, recordId);
        const record = headOf(found, chain);
        const names = await namesOf(deps, uow, [record]);
        const people = await readPeople(deps.users, uow, [
          ...peopleOfRecord(record),
          ...chain.corrections.map((correction) => correction.approvedBy),
          ...chain.requests.flatMap((request) => [request.requestedBy, request.decidedBy]),
        ]);
        const sight = sightOf(actor);
        const of = { recordId, jobId: record.jobId, recordType: record.detail.recordType };
        return {
          ...recordView(sight, record, job.title, people, names),
          corrections: correctionViews(sight, record, chain.corrections, people),
          requests: chain.requests.map((request) => requestView(sight, of, request, people)),
        };
      });
    },

    /** Q5-03: one total for everybody who may read it (D-50). */
    async totals(context: ExecutionContext, id: unknown): Promise<TotalsView> {
      const actor = actorFor(context, "readJobTotals");
      const jobId = parsed(uuid, id, "jobId");
      return deps.run(context, async (uow) => {
        await reachedJob(deps, uow, actor, jobId);
        const { sums, pendingRequests } = await deps.records.sumJob(uow, jobId);
        return { jobId, ...jobTotals(sums), pendingRequests };
      });
    },
  });
}

export type RecordReads = ReturnType<typeof createRecordReads>;
