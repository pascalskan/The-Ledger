import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type JsonValue,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { readAccountingFacts } from "../../financial_normalization";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import type {
  CommandAttempt,
  CommandRepository,
  CommandRow,
  RequestKey,
  SendRequest,
} from "../domain/command-store";
import { correctionNotice, sameSentValue } from "../domain/differs";
import { heldAfterAnswer, type AnswerGiven, type HeldRecord, type SentAttempt } from "../domain/held";
import { PROVIDERS, type Provider } from "../domain/providers";
import { rowFacts } from "../domain/row-change";
import { applied, columnsOf } from "../domain/send-columns";
import {
  decide,
  isUnsettled,
  wasRefused,
  type Decision,
  type RefusalCode,
  type RowFacts,
  type Trigger,
} from "../domain/state-machine";
import type { StoredValues } from "../domain/sweep";
import { ANSWERS, type RequestScope } from "../domain/values";
import {
  actorFor,
  confirmActor,
  parsed,
  refuseCredentials,
  says,
  type Act,
  type Dependencies,
} from "./context";
import { recordViews, type RecordDependencies, type RecordView } from "./records";

// UC6-05 to 09 (Phase 6 specification §4.5, §4.6, §5): asking to send, withdrawing, retrying, saying what
// the other books hold, and "do not send". Refusals in the order role, credentials, input, existence,
// state. Nothing here calls a provider or writes `financial`.

export interface CommandDependencies extends RecordDependencies {
  readonly authority: Dependencies["authority"];
  readonly settings: Dependencies["settings"];
  readonly commands: CommandRepository<UnitOfWork>;
}

export interface SendView {
  readonly requestId: string;
  readonly provider: Provider;
  readonly scope: RequestScope;
  readonly recordCount: number;
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly endedHow: string | null;
}

const REQUEST_SOURCE = "accounting_send_request";

const MESSAGES = {
  NOT_WAITING: "Only a record waiting to be sent can be asked for.",
  NOT_RETRYABLE: "This record is not one that can be retried.",
  SETTLE_FIRST: "Say first what the other books hold.",
  SENDING: "This record is being sent. Try again in a few minutes.",
  NOT_UNSETTLED: "There is no send of this record to answer for.",
  ANSWER_NOT_OFFERED: "That answer is not offered for this send.",
  EXCLUDED: "This record is marked do not send.",
  PROVIDER_NOT_ENABLED: "This provider is not switched on.",
  RECORD_CHANGED: "This record has changed. Look at it again.",
  ID_IN_USE: "That request id has been used for something else.",
} as const satisfies Record<RefusalCode | "PROVIDER_NOT_ENABLED" | "RECORD_CHANGED" | "ID_IN_USE", string>;

const refusal = (code: keyof typeof MESSAGES) => new AppError(code, 409, MESSAGES[code]);

const id = (message: string) => z.string(says(message)).uuid(message).transform((text) => text.toLowerCase());
const recordIds = z
  .array(id("Give records' ids."), says("Give 1 to 200 records."))
  .min(1, "Give 1 to 200 records.")
  .max(200, "Give 1 to 200 records.")
  // Locks are taken in the database's order; a record named twice is one record.
  .transform((ids) => [...new Set(ids)]);

/** Text in lines: trimmed, no control character but the line's end. */
const inLines = (max: number) => {
  const message = `Write between 10 and ${max} characters.`;
  return z
    .string(says(message))
    .transform((text) => text.replace(/\r\n/g, "\n").trim())
    .refine((text) => [...text].length >= 10 && [...text].length <= max, message)
    .refine((text) => !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(text), message);
};

const oneLine = z
  .string(says("Write the id as one line of at most 100 characters."))
  .transform((text) => text.trim())
  .refine(
    (text) => text !== "" && [...text].length <= 100 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text),
    "Write the id as one line of at most 100 characters.",
  );

const emptyBody = z.strictObject({});
const exclusionBody = z.strictObject({ recordIds, reason: inLines(1000) });

const askBody = z
  .strictObject({
    requestId: id("Give the request an id."),
    provider: z.enum(PROVIDERS, says("Choose one of the providers.")).optional(),
    all: z.literal(true, says("Say all: true, or name the records.")).optional(),
    recordIds: recordIds.optional(),
  })
  .refine((body) => (body.all === undefined) !== (body.recordIds === undefined), {
    message: "Say all, or name the records.",
    path: ["recordIds"],
  });

const heldBody = z
  .strictObject({
    answer: z.enum(ANSWERS, says("Choose one of the four answers.")),
    attemptId: id("Give the send's id.").optional(),
    sequence: z.number(says("Send the sequence you were shown.")).int().min(0).max(2_147_483_647).optional(),
    note: inLines(500).optional(),
    externalId: oneLine.optional(),
    doNotSend: inLines(1000).optional(),
  })
  .superRefine((body, issues) => {
    const { answer } = body;
    const only = (field: keyof typeof body, answers: readonly string[], required: readonly string[]) => {
      const message =
        body[field] !== undefined && !answers.includes(answer)
          ? "This answer does not take this."
          : body[field] === undefined && required.includes(answer)
            ? "This answer needs this."
            : null;
      if (message !== null) issues.addIssue({ code: z.ZodIssueCode.custom, path: [field], message });
    };
    only("attemptId", ["attempt", "unchanged"], ["attempt"]);
    only("sequence", ["current"], ["current"]);
    only("note", ANSWERS, ["current", "nothing", "unchanged"]);
    only("externalId", ["attempt", "current"], []);
  });

type HeldInput = z.infer<typeof heldBody>;

const MICROS = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
const requestCursor = z.strictObject({
  at: z
    .string()
    .regex(MICROS)
    .refine((text) => !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text.slice(0, 23))),
  id: z.string().uuid(),
});

const viewOf = (request: SendRequest): SendView => ({
  requestId: request.requestId,
  provider: request.provider,
  scope: request.scope,
  recordCount: request.recordCount,
  createdAt: new Date(request.createdAt).toISOString(),
  endedAt: request.endedAt === null ? null : new Date(request.endedAt).toISOString(),
  endedHow: request.endedHow,
});

/** The id in a path: anything else names nothing. Asked after the input's shape. */
function inPath(raw: unknown): string {
  const found = z.string().uuid().safeParse(raw);
  if (!found.success) throw new NotFoundError();
  return found.data.toLowerCase();
}

const about = (row: Pick<CommandRow, "recordId" | "jobId">) => ({
  sourceObjectType: "expense_entry",
  sourceObjectId: row.recordId,
  jobId: row.jobId,
  externalReference: row.jobId,
});

const factsOf = (
  row: CommandRow,
  attempts: readonly CommandAttempt[],
  sendFrom: string | null,
  current: StoredValues,
): RowFacts => ({
  ...rowFacts(
    {
      ...row,
      heldState: row.held.state,
      heldAmount: row.held.amount,
      heldEntryDate: row.held.entryDate,
      heldCategory: row.held.category,
      currentVoided: current.voided,
      currentAmount: current.amount,
      currentEntryDate: current.entryDate,
      currentCategory: current.category,
    },
    { unsettled: attempts.some(isUnsettled), neverAttempted: attempts.length === 0 },
    sendFrom,
  ),
});

/** What a trigger a person pulls decides, or its refusal. */
function decided(facts: RowFacts, trigger: Trigger): Decision {
  const decision = decide(facts, trigger);
  if (decision.kind === "refused") throw refusal(decision.code);
  return decision;
}

const sentAttempt = (attempt: CommandAttempt): SentAttempt => ({
  ...attempt,
  externalId: attempt.externalId ?? attempt.lateExternalId,
});

/** Whether the books are already recorded as holding this; who said so is not compared. */
const holds = (held: HeldRecord, wanted: HeldRecord): boolean =>
  held.state === wanted.state &&
  held.externalId === wanted.externalId &&
  held.attemptId === wanted.attemptId &&
  (held.state === "nothing" ||
    sameSentValue(
      { voided: false, amount: held.amount!, entryDate: held.entryDate!, category: held.category! },
      { voided: false, amount: wanted.amount!, entryDate: wanted.entryDate!, category: wanted.category! },
    ));

const heldValues = ({ state, amount, entryDate, category, externalId }: HeldRecord): JsonValue => ({
  state,
  amount,
  entryDate,
  category,
  externalId,
});

export function createCommandUseCases(deps: CommandDependencies) {
  const { commands } = deps;

  /** Role, then credentials: both before anything of the input is read. */
  function actor(context: ExecutionContext, act: Act, body: unknown): string {
    const userId = actorFor(context, act);
    refuseCredentials(body);
    return userId;
  }

  /** First in every command's unit: the acting user, then the providers' lock shared. */
  async function begin(uow: UnitOfWork, act: Act): Promise<void> {
    await confirmActor(deps, uow, act);
    await deps.settings.lockProvidersShared(uow);
  }

  async function settingsNow(uow: UnitOfWork) {
    const stored = await deps.settings.read(uow);
    const enabled = await deps.settings.enabledProviders(uow);
    const { defaultProvider } = stored;
    return {
      enabled,
      sendFrom: stored.sendFrom,
      defaultProvider: defaultProvider !== null && enabled.includes(defaultProvider) ? defaultProvider : null,
    };
  }

  /** 404 unless every record is an expense of the company; answers whether each has a row. */
  async function allRows(uow: UnitOfWork, ids: readonly string[], rows: readonly CommandRow[]): Promise<boolean> {
    const found = new Set(rows.map((row) => row.recordId));
    const missing = ids.filter((recordId) => !found.has(recordId));
    if (missing.length === 0) return true;
    if ((await readAccountingFacts(uow, missing)).length !== missing.length) throw new NotFoundError();
    return false;
  }

  const byRow = async (uow: UnitOfWork, rows: readonly CommandRow[]) => {
    const found = await commands.attemptsOf(uow, rows.map((row) => row.syncId));
    return (row: CommandRow) => found.filter((attempt) => attempt.syncId === row.syncId);
  };

  const view = async (uow: UnitOfWork, recordId: string): Promise<RecordView> =>
    (await recordViews(deps, uow, [recordId]))[0]!;

  /** A new request's entry and event. */
  async function requested(uow: UnitOfWork, request: SendRequest, named: readonly string[] | null) {
    const { requestId, provider, scope, recordCount, requestedBy } = request;
    await uow.audit.append({
      entryType: AUDIT_CATALOGUE.syncRequested.type,
      sourceObjectType: REQUEST_SOURCE,
      sourceObjectId: requestId,
      newValue: {
        requestId,
        provider,
        scope,
        recordCount,
        ...(named === null ? {} : { recordIds: [...named] }),
      },
    });
    await uow.events.record({
      eventType: EVENT_CATALOGUE.syncRequested.type,
      sourceObjectType: REQUEST_SOURCE,
      sourceObjectId: requestId,
      payload: { requestId, provider, scope, recordCount, requestedBy },
    });
  }

  /** UC6-08, under the row's lock. */
  async function answer(uow: UnitOfWork, recordId: string, input: HeldInput, userId: string): Promise<RecordView> {
    const [row] = await commands.lockRows(uow, [recordId]);
    if (row === undefined) throw new NotFoundError();
    const attempts = await commands.attemptsOf(uow, [row.syncId]);
    const settings = await settingsNow(uow);
    const [read] = await readAccountingFacts(uow, [recordId]);
    const values: StoredValues = read === undefined ? row.stored : storedValues(read);
    if (row.status === "syncing") throw refusal("SENDING");

    const namesAttempt = input.answer === "attempt" || input.answer === "unchanged";
    const unsettled = attempts.filter(isUnsettled);
    const offered = [
      ...unsettled.map((attempt) => attempt.attemptId),
      ...(row.needsCheck && row.checkAttemptId !== null ? [row.checkAttemptId] : []),
    ];
    // `unchanged` may leave the send unnamed: it is then the one offered, or on a repeat the row's.
    const namedId = namesAttempt ? (input.attemptId ?? offered[0] ?? row.attemptId) : null;
    const named = attempts.find((attempt) => attempt.attemptId === namedId);
    if (input.answer === "current" && input.sequence !== values.sequence) throw refusal("RECORD_CHANGED");

    const given: AnswerGiven | null =
      input.answer === "nothing"
        ? { answer: "nothing" }
        : input.answer === "current"
          ? { answer: "current", current: values, sequence: values.sequence, externalId: input.externalId ?? null }
          : named === undefined
            ? null
            : input.answer === "attempt"
              ? { answer: "attempt", attempt: sentAttempt(named), externalId: input.externalId ?? null }
              : { answer: "unchanged", attempt: sentAttempt(named) };
    const held = given === null ? null : heldAfterAnswer(given, row.held);
    const facts = factsOf(row, attempts, settings.sendFrom, values);
    const trigger = (): Trigger => {
      if (input.answer === "nothing" || input.answer === "current") {
        return { type: "answer", answer: input.answer, held: held! };
      }
      return {
        type: "answer",
        answer: input.answer,
        // Without a named send the state alone refuses.
        held: held ?? row.held,
        operation: named?.operation ?? "update",
        laterAccepted: attempts.some(
          (other) =>
            named !== undefined &&
            other.attemptNo > named.attemptNo &&
            (other.outcome === "accepted" || other.lateOutcome === "accepted"),
        ),
        refusedSend: named !== undefined && wasRefused(named.outcome, named.lateOutcome),
      };
    };

    // A repeat: the row holds that already, nothing of it is open, and nothing asked is missing.
    const settledBefore =
      !namesAttempt ||
      (named !== undefined && (named.settledAs === input.answer || named.lateOutcome !== null));
    if (
      held !== null &&
      settledBefore &&
      unsettled.length === 0 &&
      !row.needsCheck &&
      holds(row.held, held) &&
      (input.doNotSend === undefined || row.excluded)
    ) {
      const again = namesAttempt ? null : decide(facts, trigger());
      if (again === null || again.kind !== "change" || again.change.status === row.status) {
        return view(uow, recordId);
      }
    }

    if (namesAttempt) {
      if (unsettled.length === 0 && !row.needsCheck) throw refusal("NOT_UNSETTLED");
      if (named === undefined || !offered.includes(named.attemptId)) throw refusal("RECORD_CHANGED");
    }
    const decision = decided(facts, trigger());
    const after = held!;

    for (const attempt of unsettled) {
      const settledAs = namesAttempt && attempt.attemptId !== named!.attemptId ? "another" : input.answer;
      await commands.settle(uow, attempt.attemptId, settledAs, userId);
    }
    const excluding = input.doNotSend !== undefined && !row.excluded;
    const decisions = [decision];
    if (excluding) {
      decisions.push(decided({ ...applied(facts, decision), held: after, unsettled: false }, { type: "exclude" }));
    }
    const { provider, ...columns } = columnsOf(row, decisions, {
      default: settings.defaultProvider,
      ...(named === undefined ? {} : { attempt: named.provider }),
    });
    const notice = correctionNotice(values, after, values.correctionId, row.correctionRequiredFor);
    const note = input.answer === "attempt" ? undefined : input.note;
    await commands.write(uow, row.syncId, {
      ...columns,
      values,
      held: after,
      ...(input.answer === "unchanged" ? {} : { by: userId }),
      ...(note === undefined ? {} : { answerNote: note }),
      ...(excluding ? { exclusion: { by: userId, reason: input.doNotSend! } } : {}),
      ...(notice === "none" ? {} : { correctionRequiredFor: notice === "report" ? values.correctionId : null }),
    });
    if (provider !== undefined) await commands.moveTo(uow, row.syncId, provider);

    const simulated = (provider ?? row.provider) === "simulated";
    await uow.audit.append({
      ...about(row),
      entryType: AUDIT_CATALOGUE.recordedByHand.type,
      previousValue: heldValues(row.held),
      newValue: {
        answer: input.answer,
        ...(named === undefined ? {} : { attemptId: named.attemptId }),
        ...(input.note === undefined ? {} : { note: input.note }),
        held: heldValues(after),
        simulated,
      },
      metadata: notice === "close" ? { closesCorrection: row.correctionRequiredFor } : {},
    });
    if (notice === "report") {
      await uow.audit.append({
        ...about(row),
        destinationObjectType: "correction_record",
        destinationObjectId: values.correctionId!,
        entryType: AUDIT_CATALOGUE.correctionRequired.type,
        previousValue: { amount: after.amount, entryDate: after.entryDate, category: after.category },
        newValue: {
          amount: values.voided ? "0.00" : values.amount,
          entryDate: values.entryDate,
          category: values.category,
          voided: values.voided,
          simulated,
        },
      });
    }
    if (excluding) {
      await uow.audit.append({
        ...about(row),
        entryType: AUDIT_CATALOGUE.excluded.type,
        newValue: { reason: input.doNotSend! },
      });
    }
    return view(uow, recordId);
  }

  /** UC6-09, set or undone: all of the records or none. */
  async function mark(context: ExecutionContext, body: unknown, excluding: boolean): Promise<RecordView[]> {
    const userId = actor(context, "excludeRecords", body);
    const { recordIds: ids, reason } = parsed(exclusionBody, body ?? {}, "body");
    return deps.run(context, async (uow) => {
      await begin(uow, "excludeRecords");
      const rows = await commands.lockRows(uow, ids);
      // A record with no row has nothing to mark.
      if (rows.length !== ids.length) throw new NotFoundError();
      const attemptsFor = await byRow(uow, rows);
      const { sendFrom } = await settingsNow(uow);
      // Every record is judged before any is written.
      const changes = rows.map((row) => {
        const attempts = attemptsFor(row);
        if (row.status === "syncing") throw refusal("SENDING");
        if (attempts.some(isUnsettled) || (excluding && row.needsCheck)) throw refusal("SETTLE_FIRST");
        const facts = factsOf(row, attempts, sendFrom, row.stored);
        return { row, decision: decided(facts, { type: excluding ? "exclude" : "include" }) };
      });
      for (const { row, decision } of changes) {
        if (decision.kind !== "change") continue;
        const { provider: _, ...columns } = columnsOf(row, [decision], { default: null });
        await commands.write(uow, row.syncId, {
          ...columns,
          exclusion: excluding ? { by: userId, reason } : null,
        });
        await uow.audit.append({
          ...about(row),
          entryType: excluding ? AUDIT_CATALOGUE.excluded.type : AUDIT_CATALOGUE.included.type,
          newValue: { reason },
        });
      }
      return recordViews(deps, uow, ids);
    });
  }

  return Object.freeze({
    /** UC6-05. */
    async ask(context: ExecutionContext, body: unknown): Promise<SendView> {
      const userId = actor(context, "sendRecords", body);
      const input = parsed(askBody, body ?? {}, "body");
      const scope: RequestScope = input.all === undefined ? "records" : "all";
      const ids = input.recordIds ?? [];
      return deps.run(context, async (uow) => {
        await begin(uow, "sendRecords");
        const rows = scope === "records" ? await commands.lockRows(uow, ids) : [];
        const complete = scope === "all" || (await allRows(uow, ids, rows));

        const attemptsFor = await byRow(uow, rows);
        /**
         * The request of this id if it is this one asked again. Its records are not stored: every id given must
         * still show that it was named, by the row's stamp or by a send under it, and the counts be equal.
         */
        const same = (found: SendRequest): SendView => {
          const evidenced = (row: CommandRow) =>
            row.sendRequestId === found.requestId ||
            attemptsFor(row).some((attempt) => attempt.requestId === found.requestId);
          const repeats =
            found.requestedBy === userId &&
            found.scope === scope &&
            (input.provider === undefined || input.provider === found.provider) &&
            (scope === "all" || (complete && found.recordCount === ids.length && rows.every(evidenced)));
          if (!repeats) throw refusal("ID_IN_USE");
          return viewOf(found);
        };
        const before = await commands.request(uow, input.requestId);
        if (before !== null) return same(before);

        const settings = await settingsNow(uow);
        const provider = input.provider ?? settings.defaultProvider;
        if (provider === null || !settings.enabled.includes(provider)) throw refusal("PROVIDER_NOT_ENABLED");
        if (!complete) throw refusal("NOT_WAITING");
        for (const row of rows) {
          if (row.provider !== provider) throw refusal("NOT_WAITING");
          decided(factsOf(row, attemptsFor(row), settings.sendFrom, row.stored), { type: "ask" });
        }
        const made = await commands.insertRequest(uow, {
          requestId: input.requestId,
          provider,
          requestedBy: userId,
          scope,
          recordCount: scope === "records" ? ids.length : await commands.countWaiting(uow, provider),
        });
        // Taken while this unit ran.
        if (made === null) return same((await commands.request(uow, input.requestId))!);
        for (const row of rows) await commands.write(uow, row.syncId, { sendRequestId: made.requestId });
        await requested(uow, made, scope === "records" ? ids : null);
        return viewOf(made);
      });
    },

    /** UC6-06. Exclusive, so that no claim is between reading the request and calling (§4.8). */
    async withdraw(context: ExecutionContext, rawId: unknown, body: unknown): Promise<SendView> {
      actor(context, "sendRecords", body);
      parsed(emptyBody, body ?? {}, "body");
      const requestId = inPath(rawId);
      return deps.run(context, async (uow) => {
        await confirmActor(deps, uow, "sendRecords");
        await deps.settings.lockProvidersExclusively(uow);
        const found = await commands.request(uow, requestId);
        if (found === null) throw new NotFoundError();
        if (found.endedAt !== null) return viewOf(found);
        const ended = await commands.endRequest(uow, requestId, "withdrawn");
        // The sending task ended it meanwhile, as done or lapsed.
        if (ended === null) return viewOf((await commands.request(uow, requestId))!);
        const { provider, scope, recordCount } = ended;
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.requestEnded.type,
          sourceObjectType: REQUEST_SOURCE,
          sourceObjectId: requestId,
          newValue: { requestId, provider, scope, recordCount, endedHow: "withdrawn" },
        });
        return viewOf(ended);
      });
    },

    async requests(context: ExecutionContext, input: Record<string, unknown>): Promise<Page<SendView>> {
      actorFor(context, "readAccounting");
      parsed(z.strictObject({ limit: z.unknown().optional(), cursor: z.unknown().optional() }), input, "query");
      const { limit, cursor } = parsePageQuery(input);
      let after: RequestKey | null = null;
      if (cursor !== undefined) {
        const key = decodeCursor(cursor, requestCursor);
        after = { createdAt: key.at, requestId: key.id };
      }
      return deps.run(context, async (uow) => {
        const found = await commands.requests(uow, after, limit + 1);
        const page = buildPage(found, limit, (request) => ({ at: request.createdAt, id: request.requestId }));
        return { data: page.data.map(viewOf), pagination: page.pagination };
      });
    },

    /** UC6-07: a request for one record, with an id of the server's. */
    async retry(context: ExecutionContext, rawId: unknown, body: unknown): Promise<RecordView> {
      const userId = actor(context, "sendRecords", body);
      parsed(emptyBody, body ?? {}, "body");
      const recordId = inPath(rawId);
      return deps.run(context, async (uow) => {
        await begin(uow, "sendRecords");
        const [row] = await commands.lockRows(uow, [recordId]);
        if (row === undefined) {
          await allRows(uow, [recordId], []);
          throw refusal("NOT_RETRYABLE");
        }
        const attempts = await commands.attemptsOf(uow, [row.syncId]);
        const settings = await settingsNow(uow);
        const decision = decided(factsOf(row, attempts, settings.sendFrom, row.stored), { type: "retry" });
        // Already waiting.
        if (decision.kind !== "change") return view(uow, recordId);
        if (!settings.enabled.includes(row.provider)) throw refusal("PROVIDER_NOT_ENABLED");
        const made = await commands.insertRequest(uow, {
          requestId: randomUUID(),
          provider: row.provider,
          requestedBy: userId,
          scope: "records",
          recordCount: 1,
        });
        if (made === null) throw new Error("A new request id was taken");
        const { provider: _, ...columns } = columnsOf(row, [decision], { default: null });
        await commands.write(uow, row.syncId, { ...columns, sendRequestId: made.requestId });
        await requested(uow, made, [recordId]);
        return view(uow, recordId);
      });
    },

    /** UC6-08. */
    async held(context: ExecutionContext, rawId: unknown, body: unknown): Promise<RecordView> {
      const userId = actor(context, "recordHeld", body);
      const input = parsed(heldBody, body ?? {}, "body");
      const recordId = inPath(rawId);
      return deps.run(context, async (uow) => {
        await begin(uow, "recordHeld");
        return answer(uow, recordId, input, userId);
      });
    },

    doNotSend: (context: ExecutionContext, body: unknown) => mark(context, body, true),
    sendAgain: (context: ExecutionContext, body: unknown) => mark(context, body, false),
  });
}

const storedValues = ({
  voided,
  amount,
  entryDate,
  category,
  sequence,
  correctionId,
}: StoredValues): StoredValues => ({ voided, amount, entryDate, category, sequence, correctionId });

export type CommandUseCases = ReturnType<typeof createCommandUseCases>;
