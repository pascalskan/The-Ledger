import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Logger } from "pino";
import type { CompanyId, TenantStatusPort, UnitOfWork, WorkerTask, WorkerTaskJob } from "../../../platform";
import type { UserContextRecord } from "../../identity";
import { may } from "../domain/access-policy";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { sameSentValue } from "../domain/differs";
import { typedByHand } from "../domain/held";
import {
  SEND_TIMEOUT_MS,
  type AccountingAdapter,
  type Provider,
  type SendResult,
} from "../domain/providers";
import { applied, columnsOf } from "../domain/send-columns";
import type { OpenRequest } from "../domain/send-store";
import type { Attempt, AttemptPayload, StoredValues, SyncRow } from "../domain/sync-row-store";
import { decide, leaseOutcome, type Decision } from "../domain/state-machine";
import { FAILURE_CODES, type Operation, type RequestEnding } from "../domain/values";
import { recordAnswer, type OutcomeDependencies, type ProviderAnswer } from "./outcomes";
import { providerList } from "./provider-list";
import {
  about,
  factsOf,
  noticeFor,
  reportCorrection,
  settingsNow,
  valuesNow,
  type SendSettings,
} from "./row-context";

// The task `accounting.send` (Phase 6 specification §4.5). Each step is a short unit of its own; the call
// to the provider is between two of them, never inside one.

export const SEND_TASK = "accounting.send";

export interface SendLimits {
  readonly everyMs: number;
  /** After this long, and after `maxSends` sends, a company's run starts nothing new. */
  readonly budgetMs: number;
  readonly maxSends: number;
  readonly callTimeoutMs: number;
  readonly leaseMs: number;
  /** Between tries to record an answer in hand. */
  readonly retryPauseMs: number;
}

export const SEND_LIMITS: SendLimits = {
  everyMs: 15_000,
  budgetMs: 30_000,
  maxSends: 20,
  callTimeoutMs: SEND_TIMEOUT_MS,
  leaseMs: 120_000,
  retryPauseMs: 500,
};

export interface SendDependencies extends OutcomeDependencies {
  /** The factory's option (§4.2). The real registry gives none, and then nothing is ever sent. */
  readonly simulated: AccountingAdapter | undefined;
  readonly tenantStatus: TenantStatusPort;
  readonly users: (uow: UnitOfWork, userIds: readonly string[]) => Promise<readonly UserContextRecord[]>;
  readonly logger: Pick<Logger, "warn">;
  /** Milliseconds that only go forward. */
  readonly elapsed: () => number;
  readonly limits?: Partial<SendLimits>;
}

/** An answer in hand that is not yet recorded. */
interface Pending {
  readonly syncId: string;
  readonly attemptId: string;
  readonly answer: ProviderAnswer;
  readonly tries: number;
}

/** How many runs try to record an answer that fails for another reason than a lock. */
const MOST_TRIES = 10;

const UNKNOWN: ProviderAnswer = { outcome: "unknown", errorCode: null, externalId: null };

/** PostgreSQL's codes of a unit that was certainly rolled back and may be tried again. */
const ROLLED_BACK = new Set(["55P03", "40001", "40P01"]);

const rolledBack = (error: unknown, depth = 0): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return (typeof code === "string" && ROLLED_BACK.has(code)) || (depth < 3 && rolledBack(cause, depth + 1));
};

/** One line of at most 100 characters, as the columns take a provider's id or code. */
const oneLine = (text: unknown): text is string =>
  typeof text === "string" && text.length >= 1 && text.length <= 100 && text === text.trim() &&
  !/[\p{Cc}\u2028\u2029]/u.test(text);

/** A provider's refusal code, never a sentence: a sentence may hold names. */
const isCode = (text: unknown): text is string => typeof text === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(text);

type Claimed =
  | { readonly kind: "none" }
  /** A row was judged and there is nothing to send for it. */
  | { readonly kind: "nothing" }
  | { readonly kind: "claimed"; readonly syncId: string; readonly attemptId: string };

interface Call {
  readonly adapter: AccountingAdapter;
  readonly attempt: Attempt;
  readonly externalId: string | null;
}

export function createSendTask(deps: SendDependencies): WorkerTask {
  const limits = { ...SEND_LIMITS, ...deps.limits };
  const { store, settings: settingsStore } = deps;
  /** Answers not recorded yet, for the company's next run. Lost with the process: the lease says it then. */
  const waiting = new Map<CompanyId, Pending[]>();

  const hold = (companyId: CompanyId, pending: Pending) =>
    void waiting.set(companyId, [...(waiting.get(companyId) ?? []), pending]);

  /** The adapter that may send on this database, if any. */
  async function adapterHere(uow: UnitOfWork): Promise<AccountingAdapter | undefined> {
    const listed = providerList(deps.simulated, await settingsStore.databaseName(uow));
    const usable = listed.some((entry) => entry.simulated && entry.availability === "available");
    return usable ? deps.simulated : undefined;
  }

  const active = async (uow: UnitOfWork) => (await deps.tenantStatus.getStatus(uow)) === "active";

  /** Asked of the policy with the live user row. */
  async function maySend(uow: UnitOfWork, userId: string): Promise<boolean> {
    const [user] = await deps.users(uow, [userId]);
    return user !== undefined && user.status === "active" && may(user.role, "sendRecords");
  }

  async function ended(uow: UnitOfWork, request: OpenRequest, how: RequestEnding): Promise<void> {
    await uow.audit.append({
      entryType: AUDIT_CATALOGUE.requestEnded.type,
      sourceObjectType: "accounting_send_request",
      sourceObjectId: request.requestId,
      newValue: { ...request, endedHow: how, simulated: request.provider === "simulated" },
    });
  }

  async function lapse(uow: UnitOfWork, request: OpenRequest): Promise<void> {
    if ((await store.endRequest(uow, request.requestId, "lapsed")) !== null) await ended(uow, request, "lapsed");
  }

  async function claim(uow: UnitOfWork, skip: Set<string>, seen: (syncId: string) => void): Promise<Claimed> {
    await settingsStore.lockProvidersShared(uow);
    if (!(await active(uow))) return { kind: "none" };
    const settings = await settingsNow(deps, uow);
    const adapter = await adapterHere(uow);
    if (adapter === undefined || !settings.enabled.includes(adapter.provider)) return { kind: "none" };
    const automatic = settings.syncMode === "automatic";
    if (!automatic && (await store.openRequests(uow)).length === 0) return { kind: "none" };
    const row = await store.nextEligible(uow, { providers: [adapter.provider], automatic, skip: [...skip] });
    if (row === null) return { kind: "none" };
    seen(row.syncId);
    const values = await valuesNow(uow, row.recordId);
    if (values === null) {
      skip.add(row.syncId);
      return { kind: "nothing" };
    }
    return judge(uow, row, values, settings, adapter, skip);
  }

  /** The claimed row, judged on what Financial says now, and written. */
  async function judge(
    uow: UnitOfWork,
    row: SyncRow,
    values: StoredValues,
    settings: SendSettings,
    adapter: AccountingAdapter,
    skip: Set<string>,
  ): Promise<Claimed> {
    const attempts = await store.attemptsOf(uow, [row.syncId]);
    const facts = factsOf(row, attempts, settings.sendFrom, values);
    const valuesChanged = !sameSentValue(row.stored, values);
    // A value the sweep has not seen yet is judged as the sweep would have judged it.
    const swept: Decision = valuesChanged ? decide(facts, { type: "sweep", previous: row.stored }) : { kind: "keep" };
    const between = applied(facts, swept);
    const claimed: Decision =
      between.status === "pending" || between.status === "failed"
        ? decide(between, {
            type: "claim",
            canUpdate: adapter.canUpdate,
            canVoid: adapter.canVoid,
            typedByHand: typedByHand(row.held),
          })
        : { kind: "keep" };
    const final = applied(between, claimed);
    const { provider, ...columns } = columnsOf(row, [swept, claimed], { default: settings.defaultProvider });
    const notice = noticeFor(row, values, row.held, valuesChanged);
    const write = {
      ...columns,
      values,
      ...(notice.requiredFor === undefined ? {} : { correctionRequiredFor: notice.requiredFor }),
    };

    if (final.status === "syncing" && claimed.kind === "change" && claimed.operation !== undefined) {
      const request = await store.coveringRequest(uow, row.syncId);
      const payload: AttemptPayload = {
        attemptId: randomUUID(),
        provider: row.provider,
        operation: claimed.operation,
        reference: `ledger:${row.recordId}`,
        sendKey: randomUUID(),
        amount: values.amount,
        currency: row.currency,
        entryDate: values.entryDate,
        category: values.category,
        jobId: row.jobId,
        sequence: values.sequence,
        correctionId: values.correctionId,
        followsCorrection: (notice.requiredFor === undefined ? row.correctionRequiredFor : notice.requiredFor) !== null,
        requestId: request?.requestId ?? null,
        requestedBy: request?.requestedBy ?? null,
      };
      await store.insertAttempt(uow, row.syncId, (attempts.at(-1)?.attemptNo ?? 0) + 1, payload);
      await store.write(uow, row.syncId, { ...write, claim: { attemptId: payload.attemptId, leaseMs: limits.leaseMs } });
      if (notice.report) await reportCorrection(uow, row, row.provider, row.held, values);
      return { kind: "claimed", syncId: row.syncId, attemptId: payload.attemptId };
    }

    await store.write(uow, row.syncId, write);
    if (provider !== undefined) await store.moveTo(uow, row.syncId, provider);
    const simulated = row.provider === "simulated";
    if (final.status === "needs_attention" && final.failureCode === FAILURE_CODES.cannotCorrect) {
      const operation: Operation = values.voided ? "void" : "update";
      await uow.audit.append({
        ...about(row),
        entryType: AUDIT_CATALOGUE.syncBlocked.type,
        newValue: { operation, simulated },
      });
    }
    if (columns.status !== undefined || provider !== undefined || notice.closed !== null) {
      await uow.audit.append({
        ...about(row),
        entryType: AUDIT_CATALOGUE.queueChanged.type,
        previousValue: { status: row.status, provider: row.provider },
        newValue: { status: columns.status ?? row.status, provider: provider ?? row.provider, simulated },
        metadata: { why: "claim", ...(notice.closed === null ? {} : { correctionClosed: notice.closed }) },
      });
    }
    if (notice.report) await reportCorrection(uow, row, row.provider, row.held, values);
    // A row left as it was would be taken again at once.
    if (final.status === "pending" || final.status === "failed") skip.add(row.syncId);
    return { kind: "nothing" };
  }

  /** Step 2: just before the call. Either says what to call, or records that no call is made. */
  async function confirm(uow: UnitOfWork, syncId: string, attemptId: string): Promise<Call | null> {
    await settingsStore.lockProvidersShared(uow);
    const row = await store.lockRow(uow, syncId);
    if (row === null || row.status !== "syncing" || row.attemptId !== attemptId) return null;
    const attempt = (await store.attemptsOf(uow, [syncId])).find((found) => found.attemptId === attemptId);
    if (attempt === undefined || attempt.outcome !== null) return null;
    const settings = await settingsNow(deps, uow);
    const adapter = await adapterHere(uow);

    let asked = settings.syncMode === "automatic";
    if (!asked) {
      const open = await store.openRequests(uow);
      const request = open.find((found) => found.requestId === attempt.requestId);
      if (request !== undefined) {
        asked = await maySend(uow, request.requestedBy);
        if (!asked) await lapse(uow, request);
      }
    }

    const goes =
      asked &&
      !row.needsCheck &&
      row.leased &&
      (await active(uow)) &&
      adapter !== undefined &&
      settings.enabled.includes(attempt.provider);
    if (!goes) {
      await recordAnswer(deps, uow, syncId, attemptId, { outcome: "not_made", errorCode: null, externalId: null });
      return null;
    }
    await store.markCalled(uow, attemptId);
    await store.write(uow, syncId, { calledFirst: true });
    await uow.audit.append({
      ...about(row),
      entryType: AUDIT_CATALOGUE.syncStarted.type,
      newValue: {
        attemptId,
        operation: attempt.operation,
        amount: attempt.amount,
        sequence: attempt.sequence,
        simulated: attempt.simulated,
      },
      ...(attempt.requestedBy === null ? {} : { metadata: { requestedBy: attempt.requestedBy } }),
    });
    return { adapter, attempt, externalId: attempt.operation === "create" ? null : row.held.externalId };
  }

  /** What a provider said, as far as it can be recorded; anything else is `unknown`. */
  function read(result: SendResult): ProviderAnswer {
    switch (result?.outcome) {
      case "accepted": {
        const { externalId } = result;
        if (externalId !== null && !oneLine(externalId)) deps.logger.warn("A provider gave an id that cannot be kept");
        return { outcome: "accepted", errorCode: null, externalId: oneLine(externalId) ? externalId : null };
      }
      case "refused":
        return { outcome: "refused", errorCode: isCode(result.code) ? result.code : "refused", externalId: null };
      case "not_reached":
        return { outcome: "not_reached", errorCode: null, externalId: null };
      default:
        return UNKNOWN;
    }
  }

  /** The call, outside any unit. A thrown error or no answer in time is `unknown`. */
  async function call(
    companyId: CompanyId,
    syncId: string,
    { adapter, attempt, externalId }: Call,
  ): Promise<ProviderAnswer> {
    const { operation, reference, sendKey, attemptId } = attempt;
    const { jobId, amount, currency, entryDate, category } = attempt;
    const sending = (async () =>
      adapter.send(operation, reference, sendKey, { jobId, amount, currency, entryDate, category }, externalId))();
    const answered = sending.then(read, () => {
      // Nothing of the error: a provider's text may hold names or tokens.
      deps.logger.warn({ attemptId }, "A provider's send threw");
      return UNKNOWN;
    });
    const timer = new AbortController();
    const first = await Promise.race([
      answered,
      // Rejects only when the answer came first and ends the wait.
      sleep(limits.callTimeoutMs, null, { signal: timer.signal }).catch(() => null),
    ]);
    timer.abort();
    if (first !== null) return first;
    // No unit may be opened from here: the run may be over. The next step or run records it.
    void answered.then((answer) => {
      if (answer.outcome !== "unknown") hold(companyId, { syncId, attemptId, answer, tries: 0 });
    });
    return UNKNOWN;
  }

  /** One company's run. */
  async function run(job: WorkerTaskJob): Promise<void> {
    const { companyId, stopSignal } = job;
    const failures: unknown[] = [];
    /** The answers this run has already counted a failed try of. */
    const counted = new Set<string>();
    const unit = <T>(work: (uow: UnitOfWork) => Promise<T>) => job.runInTransaction(job.context, work);

    const failed = (error: unknown, what: string) => {
      deps.logger.warn({ err: error }, what);
      failures.push(error);
    };

    /**
     * Step 3, tried again after a definite rollback until the lease ends: an answer in hand is not lost
     * to a wait, and the call is never made again.
     */
    async function record(pending: Pending, until: number): Promise<void> {
      for (;;) {
        try {
          await unit(async (uow) => {
            await settingsStore.lockProvidersShared(uow);
            await recordAnswer(deps, uow, pending.syncId, pending.attemptId, pending.answer);
          });
          return;
        } catch (error) {
          if (rolledBack(error) && deps.elapsed() < until) {
            await sleep(limits.retryPauseMs);
            continue;
          }
          const counts = !rolledBack(error) && !counted.has(pending.attemptId);
          if (counts) counted.add(pending.attemptId);
          const tries = counts ? pending.tries + 1 : pending.tries;
          if (tries < MOST_TRIES) hold(companyId, { ...pending, tries });
          failed(error, "An answer could not be recorded");
          return;
        }
      }
    }

    async function drain(): Promise<void> {
      const answers = waiting.get(companyId) ?? [];
      waiting.delete(companyId);
      for (const pending of answers) await record(pending, deps.elapsed());
    }

    /** Step 0: requests of people who may no longer send lapse; finished ones are `done`. */
    async function requests(): Promise<void> {
      const open = await unit((uow) => store.openRequests(uow));
      for (const request of open) {
        if (stopSignal.aborted) return;
        try {
          await unit(async (uow) => {
            await settingsStore.lockProvidersShared(uow);
            if (!(await maySend(uow, request.requestedBy))) await lapse(uow, request);
            else if (await store.endIfDone(uow, request.requestId)) await ended(uow, request, "done");
          });
        } catch (error) {
          // A switch holds the providers' lock: the next run goes on.
          if (rolledBack(error)) return;
          // One request that cannot be judged stops no send: step 2 asks again before any call.
          failed(error, "A request could not be judged");
        }
      }
    }

    async function leases(): Promise<void> {
      for (const syncId of await unit((uow) => store.passedLeases(uow))) {
        if (stopSignal.aborted) return;
        try {
          await unit(async (uow) => {
            await settingsStore.lockProvidersShared(uow);
            const row = await store.lockRow(uow, syncId);
            if (row === null || row.status !== "syncing" || row.leased || row.attemptId === null) return;
            const attempts = await store.attemptsOf(uow, [syncId]);
            const attempt = attempts.find((found) => found.attemptId === row.attemptId);
            if (attempt === undefined || attempt.outcome !== null) return;
            await recordAnswer(deps, uow, syncId, attempt.attemptId, {
              outcome: leaseOutcome(attempt.called),
              errorCode: null,
              externalId: null,
            });
          });
        } catch (error) {
          // A switch holds the providers' lock: the next run goes on.
          if (rolledBack(error)) return;
          failed(error, "A passed lease could not be recorded");
        }
      }
    }

    async function sends(): Promise<void> {
      const skip = new Set<string>();
      let sent = 0;
      // The budget is for sending; the housekeeping before it does not spend it.
      const started = deps.elapsed();
      while (
        !stopSignal.aborted &&
        deps.elapsed() - started < limits.budgetMs &&
        sent < limits.maxSends
      ) {
        await drain();
        const claimedAt = deps.elapsed();
        const taken: string[] = [];
        let claimed: Claimed;
        try {
          claimed = await unit((uow) => claim(uow, skip, (syncId) => void taken.push(syncId)));
        } catch (error) {
          // A switch holds the providers' lock: the next run goes on.
          if (rolledBack(error)) return;
          const [syncId] = taken;
          if (syncId === undefined) throw error;
          // One row that cannot be claimed blocks no other.
          skip.add(syncId);
          failed(error, "A row could not be claimed");
          continue;
        }
        if (claimed.kind === "none") return;
        if (claimed.kind === "nothing") continue;
        const { syncId, attemptId } = claimed;
        // No call is started after a stop: the lease will say `not_made`.
        if (stopSignal.aborted) return;
        sent += 1;
        let confirmed: Call | null;
        try {
          confirmed = await unit((uow) => confirm(uow, syncId, attemptId));
        } catch (error) {
          // No call unless step 2 is known to have committed: the lease says what happened.
          failed(error, "A send could not be started");
          continue;
        }
        if (confirmed === null) continue;
        const answer = await call(companyId, syncId, confirmed);
        await record({ syncId, attemptId, answer, tries: 0 }, claimedAt + limits.leaseMs);
      }
    }

    await drain();
    if (!stopSignal.aborted) await requests();
    await leases();
    await sends();
    await drain();
    if (failures.length > 0) throw new AggregateError(failures, "The sending could not finish every step");
  }

  return Object.freeze({ name: SEND_TASK, everyMs: limits.everyMs, run });
}
