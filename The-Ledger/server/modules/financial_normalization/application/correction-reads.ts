import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import type { findApprovedOverlaps, findEnteredByActor, isOnlyCeoForCorrection } from "../../review_centre";
import { decision, decisionRule } from "../domain/access-policy";
import {
  chargeAmounts,
  chargeStands,
  confirmationNeeded,
  isAboveShift,
  planCorrection,
  raisesWorked,
  type ChargeAmounts,
  type Planned,
} from "../domain/correction";
import { currentOf, limitsOf, valuesOf } from "../domain/correction-state";
import type { CorrectionStore, MatchingCost, OwnedRequest } from "../domain/correction-store";
import { fromUnits, toUnits, MONEY_SCALE } from "../domain/decimal";
import type { StoredCorrection, StoredRecord } from "../domain/read-model";
import { REQUEST_STATUSES, type RequestStatus } from "../domain/values";
import {
  actorFor,
  isTime,
  jobsInReach,
  jobTitles,
  parsed,
  reachedJob,
  sightOf,
  uuid,
  peopleOfRecord,
  type Person,
  type ReadDependencies,
} from "./context";
import { readPeople, type People } from "./people";
import { headOf, namesOf } from "./record-reads";
import { type ListedRequestView, recordView, requestView, type RecordView, type RequestView } from "./record-views";

// Q5-04 and 05 (§5.6): one unit, no lock, no write. The detail shows what an approval would do with
// the approval's own function; approval can still refuse (§5.3).

export interface CorrectionReadDependencies extends ReadDependencies {
  readonly corrections: Pick<
    CorrectionStore<UnitOfWork>,
    "findRequest" | "listRequestsByStatus" | "listVoidedEntries" | "listMatchingCosts" | "lineAmounts"
  >;
  readonly review: {
    readonly findApprovedOverlaps: typeof findApprovedOverlaps;
    readonly findEnteredByActor: typeof findEnteredByActor;
    readonly isOnlyCeoForCorrection: typeof isOnlyCeoForCorrection;
  };
}

export interface Overlap {
  readonly submissionId: string;
  readonly jobId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
}

/** What only a reader who approves is told. */
export interface ApprovalFacts {
  readonly exported: boolean;
  readonly overlaps: readonly Overlap[];
  readonly overlapsToConfirm: boolean;
  readonly costsToConfirm: readonly MatchingCost[];
  readonly hoursAboveShift: boolean;
  readonly confirmedOwnEntry: boolean | null;
}

export type RequestDetailView = RequestView &
  Partial<ApprovalFacts> & {
    readonly record: RecordView;
    /** Absent for a reader who does not see the record's figures. */
    readonly resultingAmount?: string | null;
    readonly resultingWorkedSeconds: number | null;
    readonly resultingBillableSeconds: number | null;
    readonly chargeAfter: ChargeAmounts | null;
    readonly chargeStands: boolean;
    readonly canDecide: boolean;
  };

const listQuery = z.strictObject({
  status: z.enum(REQUEST_STATUSES),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});

/** A queue is oldest first, what was decided newest first; a cursor holds which (§3.10). */
const orderOf = (status: RequestStatus) => (status === "pending" ? "oldest" : "newest");

const requestPosition = (status: RequestStatus) =>
  z.strictObject({
    order: z.literal(orderOf(status)),
    requestedAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/).refine(isTime),
    requestId: uuid,
  });

const money = (value: string) => fromUnits(toUnits(value, MONEY_SCALE), MONEY_SCALE);

/** What the approval would leave; only a pending request has it. */
export const plannedBy = (record: StoredRecord, request: OwnedRequest): Planned =>
  planCorrection(request.kind, currentOf(record), valuesOf(record.detail.recordType, request), limitsOf(record));

export interface Composed {
  readonly record: StoredRecord;
  readonly title: string;
  readonly request: OwnedRequest;
  readonly correction: StoredCorrection | null;
  /** The people named, where the caller has read them with its own. */
  readonly people?: People;
}

export function createCorrectionReads(deps: CorrectionReadDependencies) {
  /** The worker's other payable entries whose times intersect this one's (§4.7). */
  async function payableOverlaps(uow: UnitOfWork, submissionId: string): Promise<readonly Overlap[]> {
    const found = await deps.review.findApprovedOverlaps(uow, submissionId);
    const voided = new Set(await deps.corrections.listVoidedEntries(uow, found.map((other) => other.submissionId)));
    return found.filter((other) => !voided.has(other.submissionId));
  }

  const matchingCosts = (uow: UnitOfWork, record: StoredRecord, planned: Planned) => {
    if (planned.state.recordType !== "expense_entry") return Promise.resolve([]);
    return deps.corrections.listMatchingCosts(uow, {
      recordId: record.recordId,
      workerId: record.workerId,
      amount: planned.amount,
      currency: record.currency,
      dateIncurred: planned.state.dateIncurred,
    });
  };

  async function approvalFacts(
    uow: UnitOfWork,
    actor: Person,
    record: StoredRecord,
    planned: Planned | null,
    request: OwnedRequest,
  ): Promise<ApprovalFacts> {
    const before = currentOf(record).state;
    const needed =
      planned === null ? null : confirmationNeeded(before.recordType, request.kind, record.status);
    const shown = needed === "overlaps" || (planned !== null && raisesWorked(before, planned.state));
    const overlaps = shown ? await payableOverlaps(uow, record.submissionId) : [];
    const own =
      needed === "overlaps" && overlaps.length > 0
        ? await deps.review.findEnteredByActor(uow, [record.submissionId, ...overlaps.map((o) => o.submissionId)])
        : [];
    const after = planned?.state;
    return {
      exported: record.payrollRecordId !== null,
      overlaps,
      overlapsToConfirm: needed === "overlaps",
      costsToConfirm: needed === "costs" ? await matchingCosts(uow, record, planned!) : [],
      hoursAboveShift:
        after?.recordType === "timesheet_entry" &&
        record.detail.recordType === "timesheet_entry" &&
        isAboveShift(after.workedSeconds, record.detail.shiftSpanSeconds),
      confirmedOwnEntry: own.length > 0,
    };
  }

  async function canDecide(uow: UnitOfWork, actor: Person, record: StoredRecord, request: OwnedRequest) {
    if (request.status !== "pending" || !sightOf(actor).decides) return false;
    const ownership = {
      recordType: record.detail.recordType,
      workerId: record.workerId,
      submittedBy: record.submittedBy,
    };
    const onlyCeo =
      decisionRule(actor, ownership, request.requestedBy) === "as_only_ceo" &&
      (await deps.review.isOnlyCeoForCorrection(uow, {
        submitterId: record.submittedBy,
        workOf: record.workerId,
        isDirect: record.isDirect,
      }));
    return decision(actor, ownership, request.requestedBy, onlyCeo).allowed;
  }

  /**
   * Whether the cost's charge stays behind: for an approved request, as its approval found it (§6.2).
   * That read also has the line as it now is, which is the newer for `record.charge`.
   */
  async function standing(
    uow: UnitOfWork,
    record: StoredRecord,
    request: OwnedRequest,
    planned: Planned | null,
    correction: StoredCorrection | null,
  ): Promise<{ readonly stands: boolean; readonly charge: StoredRecord["charge"] }> {
    const type = record.detail.recordType;
    const { charge } = record;
    if (planned !== null) {
      return { stands: chargeStands(type, record.currentAmount, planned.amount, charge?.chargeAmount ?? null), charge };
    }
    if (correction === null || charge === null || type !== "expense_entry") return { stands: false, charge };
    const line = await deps.corrections.lineAmounts(uow, charge.lineRecordId, request.requestId);
    return {
      stands: chargeStands(type, correction.previousAmount, correction.correctedAmount, line.atDecision),
      charge: { ...charge, chargeAmount: line.now },
    };
  }

  /**
   * The detail of what the caller has read: the record as it is, its job's title, the request, and the
   * correction an approved request made.
   */
  async function compose(
    uow: UnitOfWork,
    actor: Person,
    { record, title, request, correction, people: given }: Composed,
  ): Promise<RequestDetailView> {
    const planned = request.status === "pending" ? plannedBy(record, request) : null;
    const names = await namesOf(deps, uow, [record]);
    const people =
      given ??
      (await readPeople(deps.users, uow, [...peopleOfRecord(record), request.requestedBy, request.decidedBy]));
    const sight = sightOf(actor);
    const type = record.detail.recordType;
    const state = planned?.state.recordType === "timesheet_entry" ? planned.state : null;
    const { charge } = record;
    const after =
      planned === null || charge === null
        ? null
        : chargeAmounts(
            type === "expense_entry" ? planned.amount : money(charge.expenseAmount),
            type === "expense_entry" ? money(charge.chargeAmount) : planned.amount,
          );
    const stood = await standing(uow, record, request, planned, correction);
    return {
      ...requestView(sight, { recordId: record.recordId, jobId: record.jobId, recordType: type }, request, people),
      record: recordView(sight, { ...record, charge: stood.charge }, title, people, names),
      ...(sight.hides(type) ? {} : { resultingAmount: planned?.amount ?? null }),
      resultingWorkedSeconds: state?.workedSeconds ?? null,
      resultingBillableSeconds: state?.billableSeconds ?? null,
      chargeAfter: after,
      chargeStands: stood.stands,
      canDecide: await canDecide(uow, actor, record, request),
      ...(sight.decides ? await approvalFacts(uow, actor, record, planned, request) : {}),
    };
  }

  /** The detail of a request the actor reaches, or `404`. */
  async function detailOf(uow: UnitOfWork, actor: Person, requestId: string): Promise<RequestDetailView> {
    const request = await deps.corrections.findRequest(uow, requestId);
    const found = request === null ? null : await deps.records.findRecord(uow, request.recordId);
    if (request === null || found === null) throw new NotFoundError();
    const job = await reachedJob(deps, uow, actor, found.jobId);
    const chain = await deps.records.readChain(uow, found.recordId);
    return compose(uow, actor, {
      record: headOf(found, chain),
      title: job.title,
      // The chain's row, so that the record and the request agree where a decision came between.
      request: { ...request, ...chain.requests.find((other) => other.requestId === requestId) },
      correction: chain.corrections.find((other) => other.requestId === requestId) ?? null,
    });
  }

  return Object.freeze({
    compose,
    payableOverlaps,
    matchingCosts,

    /** Q5-04. */
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<ListedRequestView>> {
      const actor = actorFor(context, "readCorrections");
      const { status } = parsed(listQuery, query, "query");
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, requestPosition(status));
      return deps.run(context, async (uow) => {
        const rows = await deps.corrections.listRequestsByStatus(uow, {
          status,
          jobIds: await jobsInReach(deps, uow, actor),
          after,
          oldestFirst: orderOf(status) === "oldest",
          limit: limit + 1,
        });
        const page = buildPage(rows, limit, (row) => ({
          order: orderOf(status),
          requestedAt: row.position,
          requestId: row.requestId,
        }));
        const titles = await jobTitles(deps, uow, page.data.map((row) => row.jobId));
        const people = await readPeople(
          deps.users,
          uow,
          page.data.flatMap((row) => [row.requestedBy, row.decidedBy, row.workerId]),
        );
        const sight = sightOf(actor);
        const data = page.data.map((row) => ({
          ...requestView(sight, row, row, people),
          jobTitle: titles(row.jobId),
          worker: row.workerId === null ? null : people(row.workerId),
        }));
        return { ...page, data };
      });
    },

    /** Q5-05. */
    async get(context: ExecutionContext, id: unknown): Promise<RequestDetailView> {
      const actor = actorFor(context, "readCorrections");
      const requestId = parsed(uuid, id, "requestId");
      return deps.run(context, (uow) => detailOf(uow, actor, requestId));
    },
  });
}

export type CorrectionReads = ReturnType<typeof createCorrectionReads>;
