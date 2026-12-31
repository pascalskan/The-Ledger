import type { Logger } from "pino";
import type { UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { sameSentValue, type SentValue } from "../domain/differs";
import { heldFromAccepted, type HeldRecord } from "../domain/held";
import { applied, columnsOf } from "../domain/send-columns";
import type { Attempt, StoredValues, SyncRow } from "../domain/sync-row-store";
import {
  decide,
  isUnsettled,
  lateAnswer,
  recordOutcome,
  type Decision,
  type RowFacts,
} from "../domain/state-machine";
import { FAILURE_CODES, LATE_OUTCOMES, type LateOutcome, type Outcome } from "../domain/values";
import {
  about,
  factsOf,
  noticeFor,
  reportCorrection,
  settingsNow,
  towards,
  valuesNow,
  type SendSettings,
  type Stores,
} from "./row-context";

// Step 3 of §4.5, the passed lease and the late answers (§4.3): the one place an answer is written, with
// the entries and events of §7 and §8. The caller holds the providers' lock shared.

export interface ProviderAnswer {
  readonly outcome: Outcome;
  /** The provider's code of a `refused` send. */
  readonly errorCode: string | null;
  readonly externalId: string | null;
}

export interface OutcomeDependencies extends Stores {
  readonly logger: Pick<Logger, "warn">;
}

interface Subject {
  readonly row: SyncRow;
  readonly attempts: readonly Attempt[];
  readonly attempt: Attempt;
  readonly settings: SendSettings;
  readonly values: StoredValues;
  /** Built before the attempt is written. */
  readonly facts: RowFacts;
}

const sentBy = (attempt: Attempt): SentValue => ({
  voided: attempt.operation === "void",
  amount: attempt.amount,
  entryDate: attempt.entryDate,
  category: attempt.category,
});

const heldIf = (row: SyncRow, attempt: Attempt, externalId: string | null): HeldRecord =>
  heldFromAccepted({ ...attempt, externalId, prior: row.held }, row.held);

/** Locks the row and reads what an answer to this attempt is judged on; null if there is no such send. */
async function subjectOf(
  deps: OutcomeDependencies,
  uow: UnitOfWork,
  syncId: string,
  attemptId: string,
): Promise<Subject | null> {
  const row = await deps.store.lockRow(uow, syncId);
  if (row === null) return null;
  const attempts = await deps.store.attemptsOf(uow, [syncId]);
  const attempt = attempts.find((found) => found.attemptId === attemptId);
  if (attempt === undefined) return null;
  const settings = await settingsNow(deps, uow);
  const values = (await valuesNow(uow, row.recordId)) ?? row.stored;
  return { row, attempts, attempt, settings, values, facts: factsOf(row, attempts, settings.sendFrom, values) };
}

/**
 * An answer to one send, in time or late: the attempt's outcome if it has none, else a late answer.
 */
export async function recordAnswer(
  deps: OutcomeDependencies,
  uow: UnitOfWork,
  syncId: string,
  attemptId: string,
  answer: ProviderAnswer,
): Promise<void> {
  const subject = await subjectOf(deps, uow, syncId, attemptId);
  if (subject === null) return;
  await (subject.attempt.outcome === null
    ? first(deps, uow, subject, answer)
    : late(deps, uow, subject, answer));
}

async function first(deps: OutcomeDependencies, uow: UnitOfWork, subject: Subject, answer: ProviderAnswer) {
  const { row, attempt, settings, facts } = subject;
  const { outcome, externalId } = answer;
  const errorCode = outcome === "refused" ? answer.errorCode : null;
  await deps.store.writeOutcome(uow, attempt.attemptId, outcome, errorCode, externalId);
  if (row.status !== "syncing" || row.attemptId !== attempt.attemptId) {
    deps.logger.warn({ attemptId: attempt.attemptId }, "An answer was recorded for a row that had moved on");
    await deps.store.write(uow, row.syncId, {});
    return;
  }
  const heldIfAccepted = heldIf(row, attempt, externalId);
  const decision = recordOutcome(facts, {
    outcome,
    errorCode: outcome === "not_reached" ? "not_reached" : errorCode,
    sent: sentBy(attempt),
    heldIfAccepted,
    retryEnabled: settings.retryEnabled,
  });
  await finish(deps, uow, subject, decision, outcome, outcome === "accepted" ? heldIfAccepted : null, answer);
}

/** Only a claimed row is leased: a write that takes it out of `syncing` ends the lease. */
const leaseEnd = ({ status }: { readonly status?: string }) =>
  status === undefined || status === "syncing" ? {} : { endsLease: true as const };

/** A late `unknown` says nothing: it is neither stored nor audited. */
async function late(deps: OutcomeDependencies, uow: UnitOfWork, subject: Subject, answer: ProviderAnswer) {
  const { row, attempts, attempt, settings, facts } = subject;
  const outcome = LATE_OUTCOMES.find((said): said is LateOutcome => said === answer.outcome);
  if (outcome === undefined || attempt.lateOutcome !== null || !attempt.called) return;
  // One call gives one answer: the same one again is a unit that committed and lost its reply, tried again.
  if (outcome === attempt.outcome) return;
  const toUnsettledAttempt = row.attemptId === attempt.attemptId && isUnsettled(attempt);
  const newerAttempt = attempts.some((other) => other.attemptNo > attempt.attemptNo);
  const code = outcome === "refused" ? answer.errorCode : null;
  await deps.store.writeLate(uow, attempt.attemptId, outcome, answer.externalId);
  await uow.audit.append({
    ...about(row),
    entryType: AUDIT_CATALOGUE.lateAnswer.type,
    newValue: {
      attemptId: attempt.attemptId,
      outcome,
      externalId: answer.externalId,
      code,
      simulated: attempt.simulated,
    },
  });
  const heldIfAccepted = heldIf(row, attempt, answer.externalId);
  const decision = lateAnswer(facts, {
    outcome,
    errorCode: outcome === "not_reached" ? "not_reached" : code,
    sent: sentBy(attempt),
    heldIfAccepted,
    retryEnabled: settings.retryEnabled,
    toUnsettledAttempt,
    settledAs: attempt.settledAs,
    newerAttempt,
  });
  if (toUnsettledAttempt) {
    await finish(deps, uow, subject, decision, outcome, outcome === "accepted" ? heldIfAccepted : null, answer);
    return;
  }
  const { provider, ...columns } = columnsOf(row, [decision], { default: settings.defaultProvider });
  if (provider !== undefined) throw new Error("A late answer that only flags moves no row");
  // Written even with no column to change: the row's version says that something was heard.
  await deps.store.write(uow, row.syncId, {
    ...columns,
    ...leaseEnd(columns),
    checkedAttemptId: attempt.attemptId,
  });
}

/** Writes what the outcomes table decided, then says it: held and flags first, the provider after. */
async function finish(
  deps: OutcomeDependencies,
  uow: UnitOfWork,
  { row, attempt, settings, values, facts }: Subject,
  decision: Decision,
  outcome: Outcome,
  held: HeldRecord | null,
  answer: ProviderAnswer,
): Promise<void> {
  const heldAfter = held ?? row.held;
  const decisions = [decision];
  // A row that may move takes a default changed during the call, as the sweep would give it.
  if (decision.kind === "change" && decision.change.provider === "default") {
    const moves = settings.defaultProvider !== null && settings.defaultProvider !== row.provider;
    if (moves) {
      const after = { ...applied(facts, decision), held: heldAfter, unsettled: false };
      decisions.push(decide(after, { type: "new_default" }));
    }
  }
  const { provider, ...columns } = columnsOf(row, decisions, { default: settings.defaultProvider });
  const valuesChanged = !sameSentValue(row.stored, values);
  const notice = noticeFor(row, values, heldAfter, valuesChanged || held !== null);
  const nextAttemptAt = await deps.store.write(uow, row.syncId, {
    ...columns,
    ...leaseEnd(columns),
    values,
    ...(held === null ? {} : { held: { record: held, by: null } }),
    ...(notice.requiredFor === undefined ? {} : { correctionRequiredFor: notice.requiredFor }),
    checkedAttemptId: attempt.attemptId,
    retryMinutes: settings.retryMinutes,
  });
  if (provider !== undefined) await deps.store.moveTo(uow, row.syncId, provider);

  const { attemptId, operation, sequence, simulated, correctionId } = attempt;
  const metadata = {
    ...(attempt.requestedBy === null ? {} : { requestedBy: attempt.requestedBy }),
    ...(notice.closed === null ? {} : { correctionClosed: notice.closed }),
  };
  const entry = async (type: string, newValue: Record<string, string | boolean | null>, towardsId?: string) => {
    await uow.audit.append({
      ...about(row),
      ...(towardsId === undefined ? {} : towards(towardsId)),
      entryType: type,
      newValue: { attemptId, ...newValue, simulated },
      metadata,
    });
  };
  const event = async (type: string, payload: Record<string, string | number | boolean | null>) => {
    await uow.events.record({
      eventType: type,
      sourceObjectType: "expense_entry",
      sourceObjectId: row.recordId,
      jobId: row.jobId,
      payload: { recordId: row.recordId, jobId: row.jobId, provider: attempt.provider, ...payload, simulated },
    });
  };
  const sent = { operation, sequence };
  const correction = attempt.followsCorrection ? correctionId : null;

  if (outcome === "accepted") {
    const said = { operation, externalId: answer.externalId };
    await entry(AUDIT_CATALOGUE.syncSucceeded.type, said);
    if (correction !== null) await entry(AUDIT_CATALOGUE.correctionSucceeded.type, said, correction);
    await event(EVENT_CATALOGUE.syncSucceeded.type, sent);
  } else if (outcome === "refused" || outcome === "not_reached") {
    const code = outcome === "refused" ? (answer.errorCode ?? "refused") : "not_reached";
    const willRetry = columns.retryLater === true;
    await entry(AUDIT_CATALOGUE.syncFailed.type, { operation, code });
    if (correction !== null) await entry(AUDIT_CATALOGUE.correctionFailed.type, { operation, code }, correction);
    await event(EVENT_CATALOGUE.syncFailed.type, { ...sent, failureCode: code, willRetry });
    if (willRetry) {
      await entry(AUDIT_CATALOGUE.retryQueued.type, { nextAttemptAt });
      await event(EVENT_CATALOGUE.retryQueued.type, { nextAttemptAt });
    }
  } else if (outcome === "unknown") {
    await entry(AUDIT_CATALOGUE.outcomeUnknown.type, { operation });
    await event(EVENT_CATALOGUE.syncFailed.type, {
      ...sent,
      failureCode: FAILURE_CODES.outcomeUnknown,
      willRetry: false,
    });
  } else {
    // Not made: it says nothing of a send.
    await uow.audit.append({
      ...about(row),
      entryType: AUDIT_CATALOGUE.queueChanged.type,
      previousValue: { status: row.status, provider: row.provider },
      newValue: { status: columns.status ?? row.status, provider: provider ?? row.provider, simulated },
      metadata: { why: "not_made", attemptId, ...metadata },
    });
  }
  // A move to the new default, or a correction taken back by a later one, is a change of the queue too.
  if (outcome !== "not_made" && (provider !== undefined || (outcome !== "accepted" && notice.closed !== null))) {
    await uow.audit.append({
      ...about(row),
      entryType: AUDIT_CATALOGUE.queueChanged.type,
      previousValue: { status: row.status, provider: row.provider },
      newValue: { status: columns.status ?? row.status, provider: provider ?? row.provider, simulated },
      metadata: { why: "answer", attemptId, ...metadata },
    });
  }
  if (notice.report) await reportCorrection(uow, row, attempt.provider, heldAfter, values);
}
