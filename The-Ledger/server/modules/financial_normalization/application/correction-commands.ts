import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  NotFoundError,
  type ExecutionContext,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import type { lockWorkerTime } from "../../review_centre";
import type { lockJobForSubmission } from "../../operational";
import { decision, decisionRule, may, mayRequestOn, rolesFor } from "../domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import {
  assertConfirmed,
  assertValuesFit,
  confirmationNeeded,
  correctionReason,
  decisionNote,
  decisionStep,
  flagsPay,
  MAX_CONFIRMED,
  parseStated,
  planCorrection,
  type Planned,
  type Values,
} from "../domain/correction";
import { askedValues, descriptionChanged, figuresOf } from "../domain/correction-audit";
import { recordEventOf, stockChange, type CorrectionRecordPayload } from "../domain/correction-events";
import { currentOf, limitsOf, requestColumns, stateColumns, valuesOf } from "../domain/correction-state";
import type { CorrectionStore, OwnedRequest } from "../domain/correction-store";
import { RefusalError } from "../domain/errors";
import type { StoredRecord } from "../domain/read-model";
import { CORRECTION_KINDS, statusAfter } from "../domain/values";
import { actorFor, parsed, reachedJob, sightOf, uuid, type Person, type ReadDependencies } from "./context";
import { plannedBy, type CorrectionReads, type RequestDetailView } from "./correction-reads";
import { readPeople } from "./people";
import { headOf } from "./record-reads";
import { correctionViews, requestView, type CorrectionView, type RequestView } from "./record-views";

// UC5-04 to 06 (§5.3). One command, one unit: the acting user is confirmed, then the locks of §4.13
// (job, the worker's time for a timesheet adjustment, record, request), and what was locked is read
// after it, in new statements. A repeat writes nothing (§4.14).

export interface CorrectionCommandDependencies extends ReadDependencies {
  readonly authority: UserAuthorityPort;
  readonly corrections: CorrectionStore<UnitOfWork>;
  readonly reads: Pick<CorrectionReads, "detailOf" | "payableOverlaps" | "matchingCosts">;
  readonly lockJob: typeof lockJobForSubmission;
  readonly review: {
    readonly lockWorkerTime: typeof lockWorkerTime;
    readonly findEnteredByActor: (uow: UnitOfWork, submissionIds: readonly string[]) => Promise<readonly string[]>;
    readonly isOnlyCeoForCorrection: (
      uow: UnitOfWork,
      item: { readonly submitterId: string; readonly workOf: string | null; readonly isDirect: boolean },
    ) => Promise<boolean>;
  };
  /** Dates a cost. */
  readonly now: () => Date;
}

const value = z.unknown().optional();
const statedValues = {
  workedSeconds: value,
  billableSeconds: value,
  quantity: value,
  unitCost: value,
  durationMinutes: value,
  costRate: value,
  amount: value,
  category: value,
  dateIncurred: value,
  description: value,
};
const requestBody = {
  requestId: uuid,
  kind: z.enum(CORRECTION_KINDS),
  reason: z.unknown(),
  baseSequence: z.number().int().min(0).max(2_147_483_646),
  ...statedValues,
};
/** A role that may not state a pay rate has no such field: whatever its value, it is unknown. */
const requestSchemas = {
  withRate: z.strictObject({ ...requestBody, rate: value }),
  withoutRate: z.strictObject(requestBody),
};

const names = z.array(uuid).max(MAX_CONFIRMED).default([]);
const approveBody = z.strictObject({ exported: z.boolean(), confirmedOverlaps: names, confirmedCosts: names });
const rejectBody = z.strictObject({ decisionNote: z.unknown() });

export type ApprovalAnswer = RequestDetailView & {
  readonly correction: CorrectionView;
  readonly confirmedOwnEntry: boolean | null;
};

const ownershipOf = (record: StoredRecord) => ({
  recordType: record.detail.recordType,
  workerId: record.workerId,
  submittedBy: record.submittedBy,
});

const placeOf = ({ detail }: StoredRecord) =>
  detail.recordType === "inventory_mutation"
    ? { stockItemId: detail.stockItemId, locationId: detail.locationId }
    : null;

interface Locked {
  readonly record: StoredRecord;
  readonly request: OwnedRequest;
  readonly chain: Awaited<ReturnType<ReadDependencies["records"]["readChain"]>>;
}

export function createCorrectionCommands(deps: CorrectionCommandDependencies) {
  /** The record as it is now; the caller holds its lock. */
  async function current(uow: UnitOfWork, recordId: string) {
    const found = await deps.records.findRecord(uow, recordId);
    if (found === null) throw new NotFoundError();
    const chain = await deps.records.readChain(uow, recordId);
    return { record: headOf(found, chain), chain };
  }

  /** Whether this request says what the one stored under its id says (§4.14). */
  const sameRequest = (
    stored: OwnedRequest,
    actor: Person,
    record: StoredRecord,
    sent: { kind: string; reason: string; baseSequence: number; values: Values },
  ) =>
    stored.requestedBy === actor.userId &&
    stored.recordId === record.recordId &&
    stored.kind === sent.kind &&
    stored.reason === sent.reason &&
    stored.baseSequence === sent.baseSequence &&
    isDeepStrictEqual(valuesOf(record.detail.recordType, stored), sent.values);

  async function answerOf(uow: UnitOfWork, actor: Person, record: StoredRecord, request: OwnedRequest) {
    const people = await readPeople(deps.users, uow, [request.requestedBy, request.decidedBy]);
    const of = { recordId: record.recordId, jobId: record.jobId, recordType: record.detail.recordType };
    return requestView(sightOf(actor), of, request, people);
  }

  /** The job, the worker's time where hours may come back, the record, the request; then both, read. */
  async function lockDecision(uow: UnitOfWork, actor: Person, requestId: string): Promise<Locked> {
    const first = await deps.corrections.findRequest(uow, requestId);
    const found = first === null ? null : await deps.records.findRecord(uow, first.recordId);
    if (first === null || found === null) throw new NotFoundError();
    if ((await deps.lockJob(uow, found.jobId)) === null) throw new NotFoundError();
    await reachedJob(deps, uow, actor, found.jobId);
    if (found.detail.recordType === "timesheet_entry" && first.kind === "adjustment" && found.workerId !== null) {
      await deps.review.lockWorkerTime(uow, found.workerId);
    }
    await deps.corrections.lockRecord(uow, found.recordId);
    await deps.corrections.lockRequest(uow, requestId);
    const request = (await deps.corrections.findRequest(uow, requestId))!;
    return { ...(await current(uow, found.recordId)), request };
  }

  /** `403 OWN_RECORD` unless the actor may decide it; says whether as the only CEO (D-36). */
  async function assertMayDecide(uow: UnitOfWork, actor: Person, record: StoredRecord, request: OwnedRequest) {
    const ownership = ownershipOf(record);
    const onlyCeo =
      decisionRule(actor, ownership, request.requestedBy) === "as_only_ceo" &&
      (await deps.review.isOnlyCeoForCorrection(uow, {
        submitterId: record.submittedBy,
        workOf: record.workerId,
        isDirect: record.isDirect,
      }));
    const decided = decision(actor, ownership, request.requestedBy, onlyCeo);
    if (!decided.allowed) throw new RefusalError("OWN_RECORD", "You cannot decide on your own record.");
    return decided.onlyCeo;
  }

  async function approvalAnswer(
    uow: UnitOfWork,
    actor: Person,
    requestId: string,
    recordId: string,
    confirmedOwnEntry: boolean | null,
  ): Promise<ApprovalAnswer> {
    const detail = await deps.reads.detailOf(uow, actor, requestId);
    const { record, chain } = await current(uow, recordId);
    const people = await readPeople(deps.users, uow, chain.corrections.map((c) => c.approvedBy));
    const correction = correctionViews(sightOf(actor), record, chain.corrections, people).find(
      (view) => view.requestId === requestId,
    );
    if (correction === undefined) throw new Error("An approved request has no correction");
    return { ...detail, correction, confirmedOwnEntry };
  }

  /** The names an approval must give (§4.7), then whether the approver typed any of the hours. */
  async function assertNamed(
    uow: UnitOfWork,
    record: StoredRecord,
    request: OwnedRequest,
    planned: Planned,
    named: { readonly confirmedOverlaps: readonly string[]; readonly confirmedCosts: readonly string[] },
  ) {
    const needed = confirmationNeeded(record.detail.recordType, request.kind, record.status);
    const overlaps = needed === "overlaps" ? await deps.reads.payableOverlaps(uow, record.submissionId) : [];
    const costs = needed === "costs" ? await deps.reads.matchingCosts(uow, record, planned) : [];
    assertConfirmed(
      "confirmedOverlaps",
      overlaps.map((other) => other.submissionId),
      named.confirmedOverlaps,
      overlaps.map((other) => ({ ...other })),
    );
    assertConfirmed(
      "confirmedCosts",
      costs.map((other) => other.recordId),
      named.confirmedCosts,
      costs.map((other) => ({ ...other })),
    );
    if (overlaps.length === 0) return false;
    const listed = [record.submissionId, ...overlaps.map((other) => other.submissionId)];
    return (await deps.review.findEnteredByActor(uow, listed)).length > 0;
  }

  return Object.freeze({
    /** UC5-04. `created` is false for a repeat. */
    async request(
      context: ExecutionContext,
      rawRecordId: unknown,
      body: unknown,
    ): Promise<{ readonly view: RequestView; readonly created: boolean }> {
      const actor = actorFor(context, "requestCorrection");
      const recordId = parsed(uuid, rawRecordId, "recordId");
      const schema = may(actor.role, "statePayRate") ? requestSchemas.withRate : requestSchemas.withoutRate;
      const { requestId, kind, baseSequence, reason: rawReason, ...raw } = parsed(schema, body, "body");
      const reason = correctionReason(rawReason);
      const values = parseStated(kind, raw, deps.now());

      return deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("requestCorrection"));
        const first = await deps.records.findRecord(uow, recordId);
        if (first === null || (await deps.lockJob(uow, first.jobId)) === null) throw new NotFoundError();
        await reachedJob(deps, uow, actor, first.jobId);
        await deps.corrections.lockRecord(uow, recordId);
        const { record } = await current(uow, recordId);
        if (!mayRequestOn(actor, ownershipOf(record))) {
          throw new RefusalError("OWN_RECORD", "You cannot ask to correct your own record.");
        }

        const sent = { kind, reason, baseSequence, values };
        const repeat = async (stored: OwnedRequest) => {
          if (!sameRequest(stored, actor, record, sent)) {
            throw new RefusalError("ID_IN_USE", "That id is already in use.");
          }
          return { view: await answerOf(uow, actor, record, stored), created: false };
        };
        const before = await deps.corrections.findRequest(uow, requestId);
        if (before !== null) return repeat(before);
        const waiting = () => new RefusalError("CORRECTION_PENDING", "A correction of this record is already waiting.");
        if (record.pendingRequestId !== null) throw waiting();
        if (baseSequence !== record.sequence) {
          throw new RefusalError("RECORD_CHANGED", "This record has changed. Look again.");
        }
        const type = record.detail.recordType;
        assertValuesFit(type, values);
        const now = currentOf(record);
        planCorrection(kind, now, values, limitsOf(record));

        const written = await deps.corrections.insertRequest(uow, {
          requestId,
          recordId,
          kind,
          reason,
          values: requestColumns(values),
          baseSequence,
          requestedBy: actor.userId,
        });
        const stored = await deps.corrections.findRequest(uow, requestId);
        if (!written) {
          if (stored !== null) return repeat(stored);
          throw waiting();
        }

        const { previous, asked } = askedValues(now.state, now.amount, values);
        const entry = AUDIT_CATALOGUE[kind === "void" ? "voidRequestCreated" : "adjustmentRequestCreated"];
        await uow.audit.append({
          entryType: entry.type,
          sourceObjectType: type,
          sourceObjectId: recordId,
          destinationObjectType: "correction_request",
          destinationObjectId: requestId,
          ...(kind === "void" ? {} : { previousValue: previous }),
          newValue:
            kind === "void"
              ? { recordType: type, currentAmount: now.amount, reason }
              : { ...asked, reason },
          jobId: record.jobId,
          externalReference: record.jobId,
        });
        await uow.events.record({
          eventType: EVENT_CATALOGUE.correctionRequestCreated.type,
          sourceObjectType: "correction_request",
          sourceObjectId: requestId,
          jobId: record.jobId,
          payload: {
            requestId,
            recordId,
            recordType: type,
            jobId: record.jobId,
            kind,
            requestedBy: actor.userId,
          },
        });
        return { view: await answerOf(uow, actor, record, stored!), created: true };
      });
    },

    /** UC5-05. */
    async approve(context: ExecutionContext, rawRequestId: unknown, body: unknown): Promise<ApprovalAnswer> {
      const actor = actorFor(context, "approveCorrection");
      const requestId = parsed(uuid, rawRequestId, "requestId");
      const sent = parsed(approveBody, body, "body");

      return deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("approveCorrection"));
        const { record, request } = await lockDecision(uow, actor, requestId);
        if (decisionStep(request.status, "approved") === "repeat") {
          return approvalAnswer(uow, actor, requestId, record.recordId, null);
        }
        const onlyCeo = await assertMayDecide(uow, actor, record, request);
        const exported = record.payrollRecordId !== null;
        if (record.sequence !== request.baseSequence || exported !== sent.exported) {
          throw new RefusalError("RECORD_CHANGED", "This record has changed. Look again.");
        }
        const planned = plannedBy(record, request);
        const confirmedOwnEntry = await assertNamed(uow, record, request, planned, sent);

        const correctionId = randomUUID();
        const before = currentOf(record);
        const status = statusAfter(request.kind);
        await deps.corrections.approveRequest(uow, requestId, actor.userId);
        await deps.corrections.insertCorrection(uow, {
          correctionId,
          requestId,
          amount: planned.amount,
          values: stateColumns(planned.state),
        });
        await deps.corrections.setStatus(uow, record.recordId, status);

        const type = record.detail.recordType;
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.correctionApproved.type,
          sourceObjectType: type,
          sourceObjectId: record.recordId,
          destinationObjectType: "correction_record",
          destinationObjectId: correctionId,
          previousValue: figuresOf(before.state, before.amount, before.status),
          newValue: {
            ...figuresOf(planned.state, planned.amount, status),
            ...(type === "expense_entry"
              ? { descriptionChanged: descriptionChanged(before.state, planned.state) }
              : {}),
            requestId,
            ...(sent.confirmedOverlaps.length > 0
              ? { confirmedOverlaps: sent.confirmedOverlaps, confirmedOwnEntry }
              : {}),
            ...(sent.confirmedCosts.length > 0 ? { confirmedCosts: sent.confirmedCosts } : {}),
            ...(onlyCeo ? { onlyCeo: true } : {}),
          },
          jobId: record.jobId,
          externalReference: record.jobId,
        });
        await uow.events.record({
          eventType: EVENT_CATALOGUE.correctionApproved.type,
          sourceObjectType: "correction_request",
          sourceObjectId: requestId,
          jobId: record.jobId,
          payload: {
            requestId,
            recordId: record.recordId,
            jobId: record.jobId,
            payFlagged: exported && flagsPay(request.kind, before.state, planned.state),
          },
        });
        const payload: CorrectionRecordPayload = {
          correctionId,
          recordId: record.recordId,
          recordType: type,
          jobId: record.jobId,
          workerId: record.workerId,
          submissionId: record.submissionId,
          stock: stockChange(before.state, planned.state, placeOf(record)),
        };
        await uow.events.record({
          eventType: EVENT_CATALOGUE[recordEventOf(request.kind)].type,
          sourceObjectType: "correction_record",
          sourceObjectId: correctionId,
          jobId: record.jobId,
          payload,
        });
        return approvalAnswer(uow, actor, requestId, record.recordId, confirmedOwnEntry);
      });
    },

    /** UC5-06. A rejected request is answered as it is: the stored note stands. */
    async reject(context: ExecutionContext, rawRequestId: unknown, body: unknown): Promise<RequestDetailView> {
      const actor = actorFor(context, "rejectCorrection");
      const requestId = parsed(uuid, rawRequestId, "requestId");
      const note = decisionNote(parsed(rejectBody, body, "body").decisionNote);

      return deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("rejectCorrection"));
        const { record, request } = await lockDecision(uow, actor, requestId);
        if (decisionStep(request.status, "rejected") === "repeat") return deps.reads.detailOf(uow, actor, requestId);
        const onlyCeo = await assertMayDecide(uow, actor, record, request);
        await deps.corrections.rejectRequest(uow, requestId, actor.userId, note);
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.correctionRejected.type,
          sourceObjectType: record.detail.recordType,
          sourceObjectId: record.recordId,
          destinationObjectType: "correction_request",
          destinationObjectId: requestId,
          previousValue: { status: "pending" },
          newValue: { status: "rejected", note, ...(onlyCeo ? { onlyCeo: true } : {}) },
          jobId: record.jobId,
          externalReference: record.jobId,
        });
        await uow.events.record({
          eventType: EVENT_CATALOGUE.correctionRejected.type,
          sourceObjectType: "correction_request",
          sourceObjectId: requestId,
          jobId: record.jobId,
          payload: { requestId, recordId: record.recordId, jobId: record.jobId },
        });
        return deps.reads.detailOf(uow, actor, requestId);
      });
    },
  });
}

export type CorrectionCommands = ReturnType<typeof createCorrectionCommands>;
