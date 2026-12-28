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
import { mayChangeJob } from "../domain/access-policy";
import { AUDIT_TYPES } from "../domain/catalogue";
import { InvalidValueError, RefusedError } from "../domain/errors";
import { parseUserId } from "../domain/ids";
import { CancellationReason, isOpenJob } from "../domain/job";
import { parseJobId } from "../domain/job-ids";
import type { JobViewRecord } from "../domain/job-records";
import { Rate } from "../domain/rate";
import type { RateRepository } from "../domain/rate-repository";
import { overLimit, REQUEST_LIMITS, WEEK_MS } from "../domain/record-limit";
import type { RequestPosition } from "../domain/request-repositories";
import {
  checkCancellationRequest,
  checkRateRequest,
  parseRateRequestKind,
  parseRequestId,
  parseRequestStatus,
  planApprovedRate,
  planDecision,
  requireRepeat,
  RequestNote,
  seenRatesAreCurrent,
  type CancellationRequestRecord,
  type RateRequestRecord,
  type RequestId,
} from "../domain/requests";
import { latestSpecialRate } from "../domain/special-rate";
import { parseInstant } from "../domain/shift";
import { writeSpecialRate } from "./assignment-rate-service";
import { cancelLockedJob } from "./cancellation";
import { actorWith, CEO_ONLY, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf, parseLossIds } from "./inputs";
import { entityOf, readJob } from "./job-common";
import type { LimitLog } from "./limit-log";
import {
  approveCancellationBody,
  approveRateBody,
  cancellationRequestBody,
  declineBody,
  rateRequestBody,
  requestListQuery,
} from "./request-inputs";
import {
  cancellationRequestBlocker,
  cancellationRequestViews,
  rateRequestBlocker,
  rateRequestViews,
  type CancellationRequestView,
  type RateRequestView,
} from "./request-view";
import { writeBaseRate } from "./worker-rate-service";

// UC3-40 to 43 and Q3-21, 22 (§4.13). One file for both kinds: the limit counts them together. The
// amount asked is never compared with a rate in force until the CEO approves, and no amount is named
// by a refusal or written outside the entries of §8.2.

const PM_ONLY = ["pm"] as const;
/** What a decision's entry says the request was before it (§8). */
const PENDING = { status: "pending" } as const;

export interface CurrentRates {
  readonly normalRateId: string;
  readonly normalRate: string;
  readonly specialRateRowId: string | null;
  /** Null with no special rate, or with one that was removed. */
  readonly specialRate: string | null;
}

/** The CEO's single read alone carries `current`. */
export type RateRequestRead = RateRequestView & { readonly current?: CurrentRates };
export type CancellationRequestRead = CancellationRequestView & {
  readonly current?: {
    readonly jobStatus: string;
    readonly shiftsInProgress: number;
    readonly losses: readonly { readonly submissionId: string; readonly type: string }[];
    readonly pending: { readonly timesheet: number; readonly report: number; readonly expense: number };
    readonly unacknowledgedIssues: readonly string[];
  };
};

export interface Made<View> {
  readonly request: View;
  readonly created: boolean;
}

const position = z
  .strictObject({ requestedAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/), requestId: z.string() })
  .transform(({ requestedAt, requestId }): RequestPosition => {
    // A date PostgreSQL would refuse is an invalid cursor. `parseInstant` takes milliseconds: the
    // text is kept to the microsecond.
    parseInstant("cursor", `${requestedAt.slice(0, 23)}Z`);
    return { requestedAt, requestId: parseRequestId(requestId) };
  });

function listInput(query: Readonly<Record<string, unknown>>) {
  const fields = fieldsOf(requestListQuery, query);
  const status = fields.status === undefined ? undefined : parseRequestStatus(fields.status);
  const { limit, cursor } = parsePageQuery(query);
  return { status, limit, after: cursor === undefined ? null : decodeCursor(cursor, position) };
}

const positionOf = (row: { readonly position: string; readonly requestId: RequestId }) => ({
  requestedAt: row.position,
  requestId: row.requestId,
});

/** The amount of a request, refused under its own name. */
function amountOf(raw: string): Rate {
  try {
    return new Rate(raw);
  } catch (error) {
    if (error instanceof InvalidValueError) {
      throw new InvalidValueError("amount", error.rule, "Enter an amount above zero with at most two decimal places.");
    }
    throw error;
  }
}

const noteOf = (raw: string | null | undefined) => (raw == null ? null : new RequestNote(raw));

export function createRequestUseCases(
  deps: OperationalDependencies,
  rates: RateRepository<UnitOfWork>,
  limitLog: LimitLog,
) {
  /** For a new id, after every other check, in statements after the locks (§4.13). */
  async function requireWithinLimit(uow: UnitOfWork, actor: Actor): Promise<void> {
    // The database's clock, which stamped `requested_at`.
    const now = await deps.cancellationRequests.readClock(uow);
    const since = new Date(now.getTime() - WEEK_MS);
    const times = [
      ...(await rates.listRateRequestTimes(uow, actor.scope, actor.userId, since)),
      ...(await deps.cancellationRequests.listRequestTimes(uow, actor.scope, actor.userId, since)),
    ];
    const over = overLimit(times, now, REQUEST_LIMITS);
    if (over === null) return;
    limitLog(actor.userId, over.exceeded);
    throw new RefusedError("REQUEST_LIMIT", { retryAfterSeconds: over.retryAfterSeconds });
  }

  /** The job of a new request: it must exist and be one the PM may change. */
  async function jobToAskAbout(uow: UnitOfWork, actor: Actor, locked: boolean, jobId: JobViewRecord["jobId"]) {
    if (!locked) throw new NotFoundError();
    const job = await readJob(deps, uow, actor.scope, jobId);
    if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
    return job;
  }

  const rateView = async (uow: UnitOfWork, actor: Actor, row: RateRequestRecord) =>
    (await rateRequestViews(deps, uow, actor.scope, [row]))[0]!;

  const cancellationView = async (uow: UnitOfWork, actor: Actor, row: CancellationRequestRecord) =>
    (await cancellationRequestViews(deps, uow, actor.scope, [row]))[0]!;

  async function rateRow(uow: UnitOfWork, actor: Actor, requestId: RequestId) {
    const row = await rates.findRateRequest(uow, actor.scope, requestId);
    if (row === null) throw new NotFoundError();
    return row;
  }

  async function cancellationRow(uow: UnitOfWork, actor: Actor, requestId: RequestId) {
    const row = await deps.cancellationRequests.findRequest(uow, actor.scope, requestId);
    if (row === null) throw new NotFoundError();
    return row;
  }

  /** The special rate is null both with no row and after a removal; the row id tells them apart. */
  async function currentRates(uow: UnitOfWork, row: RateRequestRecord) {
    const [normal] = await rates.listCurrentBaseRates(uow, [row.workerId]);
    if (normal === undefined) throw new Error("A worker profile has no rate");
    const special = latestSpecialRate(await rates.listSpecialRates(uow, row.jobId, [row.workerId]));
    return { normal, special };
  }

  const rateValues = (row: RateRequestRecord, status: string) => ({
    kind: row.kind,
    workerId: row.workerId,
    amount: row.amount.value,
    currency: row.currency,
    status,
  });

  async function recordRate(
    uow: UnitOfWork,
    job: JobViewRecord,
    row: RateRequestRecord,
    entryType: string,
    status: string,
    metadata?: Readonly<Record<string, string>>,
  ) {
    await uow.audit.append({
      ...entityOf(job),
      sourceObjectType: "RateRequest",
      sourceObjectId: row.requestId,
      entryType,
      newValue: rateValues(row, status),
      ...(status === "pending" ? {} : { previousValue: PENDING }),
      ...(metadata === undefined ? {} : { metadata }),
    });
  }

  async function recordCancellation(
    uow: UnitOfWork,
    job: JobViewRecord,
    requestId: RequestId,
    entryType: string,
    status: string,
  ) {
    await uow.audit.append({
      ...entityOf(job),
      sourceObjectType: "CancellationRequest",
      sourceObjectId: requestId,
      entryType,
      newValue: { status },
      ...(status === "pending" ? {} : { previousValue: PENDING }),
    });
  }

  return Object.freeze({
    async createRateRequest(context: ExecutionContext, input: unknown): Promise<Made<RateRequestView>> {
      const actor = actorWith(context, PM_ONLY);
      const fields = fieldsOf(rateRequestBody, input);
      const sent = {
        requestId: parseRequestId(fields.requestId),
        kind: parseRateRequestKind(fields.kind),
        jobId: parseJobId(fields.jobId),
        workerId: parseUserId("workerId", fields.workerId),
        amount: amountOf(fields.amount),
        note: fields.note == null ? null : new RequestNote(fields.note),
        requestedBy: actor.userId,
      };
      return command(deps, context, PM_ONLY, async (uow) => {
        const jobLocked = await deps.jobs.lockJob(uow, sent.jobId, "share");
        const profiled = await deps.workers.lockWorkerProfile(uow, sent.workerId, "no_key_update");
        /** §4.11: the row of this id, if the request is a repeat of it. */
        const repeat = async () => {
          const found = await rates.findRateRequest(uow, actor.scope, sent.requestId);
          if (found !== null) {
            requireRepeat(found, sent);
            return { request: await rateView(uow, actor, found), created: false };
          }
          // Another PM's row is not theirs to read, but its id is taken.
          if (await rates.hasRateRequestId(uow, sent.requestId)) throw new RefusedError("ID_IN_USE");
          return null;
        };
        const before = await repeat();
        if (before !== null) return before;

        const job = await jobToAskAbout(uow, actor, jobLocked, sent.jobId);
        const worker = await deps.users.getUserContext(uow, sent.workerId);
        // A profile that was not there to lock counts as none, so no assignment either.
        const assignment = profiled
          ? await deps.assignments.findCurrentAssignment(uow, actor.scope, sent.jobId, sent.workerId)
          : null;
        checkRateRequest(actor.role, {
          jobStatus: job.status,
          workerKnown: worker !== null,
          workerAssigned: assignment !== null,
          ownPay: sent.workerId === actor.userId,
          pendingOfTheirs: await rates.hasPendingRateRequest(uow, actor.scope, actor.userId, sent),
        });
        await requireWithinLimit(uow, actor);

        if (!(await rates.insertRateRequest(uow, sent))) {
          const raced = await repeat();
          if (raced !== null) return raced;
          throw new RefusedError("REQUEST_PENDING");
        }
        const row = await rateRow(uow, actor, sent.requestId);
        await recordRate(uow, job, row, AUDIT_TYPES.rateRequested, row.status);
        return { request: await rateView(uow, actor, row), created: true };
      });
    },

    async approveRateRequest(context: ExecutionContext, id: unknown, input: unknown): Promise<RateRequestView> {
      const actor = actorWith(context, CEO_ONLY);
      const requestId = parseRequestId(id);
      const fields = fieldsOf(approveRateBody, input);
      const seen = {
        normalRateId: parseUserId("normalRateId", fields.normalRateId) as string,
        specialRateRowId:
          fields.specialRateRowId == null
            ? fields.specialRateRowId
            : (parseUserId("specialRateRowId", fields.specialRateRowId) as string),
      };
      const note = noteOf(fields.note);
      return command(deps, context, CEO_ONLY, async (uow) => {
        // Read without a lock to find the job and worker, which never change (§4.10).
        const peek = await rateRow(uow, actor, requestId);
        if (!(await deps.jobs.lockJob(uow, peek.jobId, "share"))) throw new NotFoundError();
        if (!(await deps.workers.lockWorkerProfile(uow, peek.workerId, "no_key_update"))) throw new NotFoundError();
        if (!(await rates.lockRateRequest(uow, requestId))) throw new NotFoundError();
        const row = await rateRow(uow, actor, requestId);
        const job = await readJob(deps, uow, actor.scope, row.jobId);

        const pending = row.status === "pending";
        if (pending && (row.kind === "special") !== (seen.specialRateRowId !== undefined)) {
          throw new InvalidValueError(
            "specialRateRowId",
            "type",
            "Send the special rate you were shown, or none, with a special request only.",
          );
        }
        const blocker = await rateRequestBlocker(deps, uow, actor.scope, row);
        const ownPay = row.workerId === actor.userId;
        const current = pending && blocker === null && !ownPay ? await currentRates(uow, row) : null;
        const { changed } = planDecision(actor.role, actor.userId, "approved", {
          status: row.status,
          requestedBy: row.requestedBy,
          decidedBy: row.decidedBy,
          ownPay,
          blocker,
          rateChanged:
            current !== null &&
            !seenRatesAreCurrent(
              row.kind,
              { normalRateId: seen.normalRateId, specialRateRowId: seen.specialRateRowId ?? null },
              { normalRateId: current.normal.rateId, specialRateRowId: current.special?.jobRateId ?? null },
            ),
        });
        if (!changed) return rateView(uow, actor, row);
        const { normal, special } = current!;

        const plan = planApprovedRate(
          row.amount,
          row.kind === "normal" ? { kind: "normal", inForce: normal } : { kind: "special", latest: special },
        );
        let { rateId, jobRateId } = plan.writes ? { rateId: null, jobRateId: null } : plan;
        if (plan.writes && row.kind === "normal") {
          rateId = await writeBaseRate(rates, uow, {
            workerId: row.workerId,
            rate: row.amount,
            previous: normal.rate,
            setBy: actor.userId,
            requestId,
          });
        } else if (plan.writes) {
          const assignment = await deps.assignments.findCurrentAssignment(uow, actor.scope, row.jobId, row.workerId);
          jobRateId = await writeSpecialRate(rates, uow, {
            job,
            assignmentId: assignment!.assignmentId,
            workerId: row.workerId,
            latest: special,
            rate: row.amount,
            setBy: actor.userId,
            requestId,
          });
        }
        await rates.decideRateRequest(uow, actor.scope, requestId, {
          status: "approved",
          decidedBy: actor.userId,
          note,
          rateId,
          jobRateId,
        });
        await recordRate(
          uow,
          job,
          row,
          AUDIT_TYPES.rateRequestApproved,
          "approved",
          rateId === null ? { jobRateId: jobRateId! } : { rateId },
        );
        return rateView(uow, actor, await rateRow(uow, actor, requestId));
      });
    },

    /** The CEO declines, the requester withdraws: the request's lock alone (§4.10). */
    async endRateRequest(
      context: ExecutionContext,
      id: unknown,
      decision: "declined" | "withdrawn",
      input: unknown,
    ): Promise<RateRequestView> {
      const roles = decision === "declined" ? CEO_ONLY : PM_ONLY;
      const actor = actorWith(context, roles);
      const requestId = parseRequestId(id);
      const note = decision === "declined" ? noteOf(fieldsOf(declineBody, input ?? {}).note) : null;
      return command(deps, context, roles, async (uow) => {
        if (!(await rates.lockRateRequest(uow, requestId))) throw new NotFoundError();
        const row = await rateRow(uow, actor, requestId);
        const { changed } = planDecision(actor.role, actor.userId, decision, {
          status: row.status,
          requestedBy: row.requestedBy,
          decidedBy: row.decidedBy,
          ownPay: row.workerId === actor.userId,
          blocker: null,
          rateChanged: false,
        });
        if (!changed) return rateView(uow, actor, row);
        await rates.decideRateRequest(uow, actor.scope, requestId, {
          status: decision,
          decidedBy: actor.userId,
          note,
          rateId: null,
          jobRateId: null,
        });
        await recordRate(
          uow,
          await readJob(deps, uow, actor.scope, row.jobId),
          row,
          decision === "declined" ? AUDIT_TYPES.rateRequestDeclined : AUDIT_TYPES.rateRequestWithdrawn,
          decision,
        );
        return rateView(uow, actor, await rateRow(uow, actor, requestId));
      });
    },

    async getRateRequest(context: ExecutionContext, id: unknown): Promise<RateRequestRead> {
      const actor = actorWith(context, MANAGERS);
      const requestId = parseRequestId(id);
      return deps.run(context, async (uow) => {
        const row = await rateRow(uow, actor, requestId);
        const view = await rateView(uow, actor, row);
        if (actor.role !== "ceo") return view;
        const { normal, special } = await currentRates(uow, row);
        return {
          ...view,
          current: {
            normalRateId: normal.rateId,
            normalRate: normal.rate.value,
            specialRateRowId: special?.jobRateId ?? null,
            specialRate: special?.rate?.value ?? null,
          },
        };
      });
    },

    async listRateRequests(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<RateRequestView>> {
      const actor = actorWith(context, MANAGERS);
      const { status, limit, after } = listInput(query);
      return deps.run(context, async (uow) => {
        const rows = await rates.listRateRequests(uow, actor.scope, { status }, after, limit + 1);
        const page = buildPage(rows, limit, positionOf);
        return { data: await rateRequestViews(deps, uow, actor.scope, page.data), pagination: page.pagination };
      });
    },

    async createCancellationRequest(
      context: ExecutionContext,
      input: unknown,
    ): Promise<Made<CancellationRequestView>> {
      const actor = actorWith(context, PM_ONLY);
      const fields = fieldsOf(cancellationRequestBody, input);
      const sent = {
        requestId: parseRequestId(fields.requestId),
        jobId: parseJobId(fields.jobId),
        reason: new CancellationReason(fields.reason),
        requestedBy: actor.userId,
      };
      return command(deps, context, PM_ONLY, async (uow) => {
        const jobLocked = await deps.jobs.lockJob(uow, sent.jobId, "no_key_update");
        const repeat = async () => {
          const found = await deps.cancellationRequests.findRequest(uow, actor.scope, sent.requestId);
          if (found !== null) {
            requireRepeat(found, sent);
            return { request: await cancellationView(uow, actor, found), created: false };
          }
          if (await deps.cancellationRequests.hasRequestId(uow, sent.requestId)) throw new RefusedError("ID_IN_USE");
          return null;
        };
        const before = await repeat();
        if (before !== null) return before;

        const job = await jobToAskAbout(uow, actor, jobLocked, sent.jobId);
        // Losses decide only whether a draft or scheduled job needs asking about.
        const losses =
          isOpenJob(job.status) && job.status !== "pending_closure"
            ? await deps.pendingSubmissions.lossesForJob(uow, sent.jobId)
            : [];
        checkCancellationRequest(actor.role, {
          jobStatus: job.status,
          presentLosses: losses.length,
          pendingOfTheirs: await deps.cancellationRequests.hasPendingRequest(uow, actor.scope, actor.userId, sent.jobId),
        });
        await requireWithinLimit(uow, actor);

        if (!(await deps.cancellationRequests.insertRequest(uow, sent))) {
          const raced = await repeat();
          if (raced !== null) return raced;
          throw new RefusedError("REQUEST_PENDING");
        }
        const row = await cancellationRow(uow, actor, sent.requestId);
        await recordCancellation(uow, job, row.requestId, AUDIT_TYPES.jobCancellationRequested, row.status);
        return { request: await cancellationView(uow, actor, row), created: true };
      });
    },

    /** Runs UC3-23 as this CEO; a refusal writes nothing and the request stays pending. */
    async approveCancellationRequest(
      context: ExecutionContext,
      id: unknown,
      input: unknown,
    ): Promise<CancellationRequestView> {
      const actor = actorWith(context, CEO_ONLY);
      const requestId = parseRequestId(id);
      const fields = fieldsOf(approveCancellationBody, input ?? {});
      const reason = fields.reason == null ? null : new CancellationReason(fields.reason);
      const acknowledgedLosses = parseLossIds(fields.acknowledgedLosses ?? []);
      const note = noteOf(fields.note);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const peek = await cancellationRow(uow, actor, requestId);
        if (!(await deps.jobs.lockJob(uow, peek.jobId, "no_key_update"))) throw new NotFoundError();
        if (!(await deps.cancellationRequests.lockRequest(uow, requestId))) throw new NotFoundError();
        const row = await cancellationRow(uow, actor, requestId);
        const job = await readJob(deps, uow, actor.scope, row.jobId);
        const blocker = await cancellationRequestBlocker(deps, uow, actor.scope, row);
        const { changed } = planDecision(actor.role, actor.userId, "approved", {
          status: row.status,
          requestedBy: row.requestedBy,
          decidedBy: row.decidedBy,
          ownPay: false,
          blocker,
          rateChanged: false,
        });
        if (!changed) return cancellationView(uow, actor, row);
        await cancelLockedJob(deps, uow, actor, job, {
          reason: reason ?? new CancellationReason(row.reason),
          acknowledgedLosses,
          requestId,
        });
        await deps.cancellationRequests.decideRequest(uow, actor.scope, requestId, {
          status: "approved",
          decidedBy: actor.userId,
          note,
        });
        await recordCancellation(uow, job, requestId, AUDIT_TYPES.jobCancellationApproved, "approved");
        return cancellationView(uow, actor, await cancellationRow(uow, actor, requestId));
      });
    },

    async endCancellationRequest(
      context: ExecutionContext,
      id: unknown,
      decision: "declined" | "withdrawn",
      input: unknown,
    ): Promise<CancellationRequestView> {
      const roles = decision === "declined" ? CEO_ONLY : PM_ONLY;
      const actor = actorWith(context, roles);
      const requestId = parseRequestId(id);
      const note = decision === "declined" ? noteOf(fieldsOf(declineBody, input ?? {}).note) : null;
      return command(deps, context, roles, async (uow) => {
        if (!(await deps.cancellationRequests.lockRequest(uow, requestId))) throw new NotFoundError();
        const row = await cancellationRow(uow, actor, requestId);
        const { changed } = planDecision(actor.role, actor.userId, decision, {
          status: row.status,
          requestedBy: row.requestedBy,
          decidedBy: row.decidedBy,
          ownPay: false,
          blocker: null,
          rateChanged: false,
        });
        if (!changed) return cancellationView(uow, actor, row);
        await deps.cancellationRequests.decideRequest(uow, actor.scope, requestId, {
          status: decision,
          decidedBy: actor.userId,
          note,
        });
        await recordCancellation(
          uow,
          await readJob(deps, uow, actor.scope, row.jobId),
          requestId,
          decision === "declined"
            ? AUDIT_TYPES.jobCancellationDeclined
            : AUDIT_TYPES.jobCancellationWithdrawn,
          decision,
        );
        return cancellationView(uow, actor, await cancellationRow(uow, actor, requestId));
      });
    },

    async getCancellationRequest(context: ExecutionContext, id: unknown): Promise<CancellationRequestRead> {
      const actor = actorWith(context, MANAGERS);
      const requestId = parseRequestId(id);
      return deps.run(context, async (uow) => {
        const row = await cancellationRow(uow, actor, requestId);
        const view = await cancellationView(uow, actor, row);
        if (actor.role !== "ceo") return view;
        const job = await readJob(deps, uow, actor.scope, row.jobId);
        const open = await deps.shifts.listOpenShifts(uow, actor.scope, { jobIds: [row.jobId], workerIds: [] });
        const losses = await deps.pendingSubmissions.lossesForJob(uow, row.jobId);
        const pending = await deps.pendingSubmissions.countForJob(uow, row.jobId);
        const issueIds = await deps.pendingSubmissions.unacknowledgedSeriousIssues(uow, row.jobId);
        return {
          ...view,
          current: {
            jobStatus: job.status,
            shiftsInProgress: open.length,
            losses: losses.map(({ submissionId, type }) => ({ submissionId, type })),
            pending: { timesheet: pending.timesheet, report: pending.report, expense: pending.expense },
            unacknowledgedIssues: [...issueIds],
          },
        };
      });
    },

    async listCancellationRequests(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<CancellationRequestView>> {
      const actor = actorWith(context, MANAGERS);
      const { status, limit, after } = listInput(query);
      return deps.run(context, async (uow) => {
        const rows = await deps.cancellationRequests.listRequests(uow, actor.scope, { status }, after, limit + 1);
        const page = buildPage(rows, limit, positionOf);
        return {
          data: await cancellationRequestViews(deps, uow, actor.scope, page.data),
          pagination: page.pagination,
        };
      });
    },
  });
}

export type RequestUseCases = ReturnType<typeof createRequestUseCases>;
