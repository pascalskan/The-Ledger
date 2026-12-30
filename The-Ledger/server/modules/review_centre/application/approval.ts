import { z } from "zod";
import {
  ValidationError,
  type ExecutionContext,
  type JsonValue,
  type UnitOfWork,
} from "../../../platform";
import { assertApproverAuthority, isOnlyCeoException } from "../domain/approval-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import type { SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import { ApprovalReason } from "../domain/reason";
import { needsReceipt, type Flag } from "../domain/review-flags";
import type { ApprovedOverlap, PricingRepository, SubmissionHeader } from "../domain/repositories";
import { assertJobTakes, assertOpenedForApproval } from "../domain/submission";
import { authorOf } from "../domain/re-entry";
import type { AppliedReport, ApprovalEffects, ApprovedSubmission } from "./approval-effects";
import { command, MANAGERS, type ReviewDependencies } from "./context";
import {
  checkedApplied,
  checkedRecords,
  checkedReportRecords,
  fromPort,
  type Records,
} from "./effects-answers";
import { reviewerOf, type ReviewActor } from "./review-context";
import type { ReviewReads, SubmissionDetail } from "./review-reads";
import { arrivedFileIds, flagsAndToken, gatherExpense, gatherReport, gatherTimesheet, type Gathered } from "./submission-facts";
import { lockSubmission, ruledRow, sourceOf } from "./submission-lock";

// UC4-08 (§4.7): approval, the one transaction in which a submission becomes a money record. The
// locks are taken, the rules and the review token are asked again under them, the reviewer's inputs
// are written while the row still waits, and only then is the effects port called. Any failure after
// the first write rolls back all of it.

interface Entry {
  readonly type: string;
  readonly previousValue?: JsonValue;
  readonly newValue: Readonly<Record<string, JsonValue>>;
}

interface Approval {
  readonly header: SubmissionHeader;
  readonly approvedBy: string;
  /** Null for now; a late acceptance gives its own (§4.7). */
  readonly at: Date | null;
}

/** Steps 9 to 12, for every type: the header, the port, the entries and the event. */
async function decide(
  deps: Pick<ReviewDependencies, "reviews">,
  uow: UnitOfWork,
  { header, approvedBy, at }: Approval,
  make: (base: Omit<ApprovedSubmission, "workerId">) => Promise<Records>,
  values: Readonly<Record<string, JsonValue>>,
  further: readonly Entry[],
): Promise<void> {
  const { submissionId, jobId } = header;
  const approvedAt = await deps.reviews.markApproved(uow, submissionId, approvedBy, at);
  const { records, destination } = await make({
    submissionId,
    jobId,
    approvedBy,
    approvedAt,
  });

  const source = sourceOf(header);
  const status = { previousValue: { status: "pending_review" }, newValue: { status: "approved" } };
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE[`${header.type}Approved`].type,
    previousValue: status.previousValue,
    newValue: { ...status.newValue, ...values },
    ...(destination === null
      ? {}
      : { destinationObjectType: destination.recordType, destinationObjectId: destination.recordId }),
    metadata: { records: records.map(({ recordType, recordId }) => ({ recordType, recordId })) },
  });
  if (header.rejectedSubmissionRef !== null) {
    await uow.audit.append({ ...source, ...status, entryType: AUDIT_CATALOGUE.submissionApproved.type });
  }
  for (const { type, previousValue, newValue } of further) {
    await uow.audit.append({ ...source, entryType: type, previousValue, newValue });
  }
  await uow.events.record({
    eventType: EVENT_CATALOGUE[`${header.type}Approved`].type,
    sourceObjectType: source.sourceObjectType,
    sourceObjectId: submissionId,
    jobId,
    payload: {
      submissionId,
      jobId,
      submitterId: header.submitterId,
      requiresCeo: header.requiresCeo,
      approvedBy,
      ...(header.isDirect ? { isDirect: true } : {}),
    },
  });
}

/** What every approval entry says beside its amounts. */
function common(header: SubmissionHeader, flags: readonly Flag[], files: readonly string[], onlyCeo: boolean) {
  return {
    flags: flags.map((flag) => flag.code),
    arrivedFileIds: [...files],
    ...(header.workOf === null ? {} : { workOf: header.workOf }),
    ...(header.isDirect ? { isDirect: true } : {}),
    ...(onlyCeo ? { onlyCeo: true } : {}),
  };
}

export interface TimesheetInputs {
  readonly billableSeconds: number | null;
  /** As sent: its value is asked after the overlaps (§4.7 step 7). */
  readonly reason: string | null | undefined;
  /** In lower case, each once. */
  readonly confirmedOverlaps: readonly string[];
}

export interface TimesheetApprovalDependencies
  extends Pick<ReviewDependencies, "reviews" | "reviewFacts" | "workerTime"> {
  readonly pricing: PricingRepository<UnitOfWork>;
  readonly effects: ApprovalEffects;
}

/**
 * The approval of hours, from the overlap confirmation on. The caller holds the job, the worker's
 * time and the header, and has checked who may decide. A late acceptance comes through here too, with
 * further overlaps to be named and further values for the approval entry.
 */
export function createTimesheetApproval(deps: TimesheetApprovalDependencies) {
  return async function approveTimesheet(
    uow: UnitOfWork,
    approval: Approval,
    checked: { readonly flags: readonly Flag[]; readonly onlyCeo: boolean },
    inputs: TimesheetInputs,
    late?: { readonly overlaps: readonly ApprovedOverlap[]; readonly entry: Readonly<Record<string, JsonValue>> },
  ): Promise<void> {
    const { header, approvedBy } = approval;
    const { submissionId } = header;
    const overlaps = [
      ...(await deps.workerTime.findApprovedOverlaps(uow, submissionId)),
      ...(late?.overlaps ?? []),
    ].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (a.submissionId < b.submissionId ? -1 : 1));
    const named = new Set(inputs.confirmedOverlaps);
    if (inputs.confirmedOverlaps.some((id) => !overlaps.some((other) => other.submissionId === id))) {
      throw new ValidationError(undefined, { confirmedOverlaps: ["One of these does not overlap."] });
    }
    if (overlaps.some((other) => !named.has(other.submissionId))) {
      throw new RefusedError("OVERLAP_NOT_CONFIRMED", { records: overlaps });
    }
    const reason = reasonOf("billableAdjustmentReason", inputs.reason);

    const facts = (await deps.reviewFacts.findTimesheet(uow, submissionId))!;
    const before = (await deps.pricing.findPrice(uow, submissionId))!;
    const billable = inputs.billableSeconds ?? facts.workedSeconds;
    if (billable > facts.workedSeconds) throw new RefusedError("BILLABLE_OUT_OF_RANGE");
    const lower = billable < facts.workedSeconds;
    if (lower && reason === null) throw new RefusedError("REASON_REQUIRED");
    if (!lower && reason !== null) {
      throw new ValidationError(undefined, {
        billableAdjustmentReason: ["Give a reason only when billing less than was worked."],
      });
    }
    if (lower) await deps.pricing.adjustBillable(uow, submissionId, billable, reason!);
    const price = lower ? (await deps.pricing.findPrice(uow, submissionId))! : before;

    const entered = async (ids: readonly string[]) =>
      (await deps.workerTime.findEnteredByActor(uow, approvedBy, ids)).length > 0;
    const further: Entry[] = [];
    if (lower) {
      further.push({
        type: AUDIT_CATALOGUE.timesheetBillableHoursAdjusted.type,
        previousValue: { billableSeconds: before.billableSeconds },
        newValue: { billableSeconds: price.billableSeconds, reason: reason! },
      });
    }
    if (named.size > 0) {
      further.push({
        type: AUDIT_CATALOGUE.timesheetOverlapConfirmed.type,
        newValue: {
          confirmedOverlaps: [...named],
          confirmedOwnEntry: await entered([submissionId, ...named]),
        },
      });
    }

    const approverEnteredHours = await entered([submissionId]);
    await decide(
      deps,
      uow,
      approval,
      async (base) => {
        const answer = await fromPort(() =>
          deps.effects.timesheetApproved(uow, {
            ...base,
            workerId: authorOf(header),
            shiftId: header.shiftId!,
            startedAt: facts.startedAt,
            endedAt: facts.endedAt,
            breakMinutes: facts.breakMinutes,
            workedSeconds: facts.workedSeconds,
            billableSeconds: price.billableSeconds,
            rate: price.rate,
            rateCurrency: price.rateCurrency,
            rateSource: price.rateSource,
            grossValue: price.grossValue,
            billableAdjustmentReason: price.billableAdjustmentReason,
            pmClosed: facts.pmClosed,
          }),
        );
        const records = checkedRecords(answer, { timesheet_entry: 1 });
        return { records, destination: records.find((record) => record.recordType === "timesheet_entry")! };
      },
      {
        ...common(header, checked.flags, [], checked.onlyCeo),
        workedSeconds: facts.workedSeconds,
        billableSeconds: price.billableSeconds,
        rate: price.rate,
        rateCurrency: price.rateCurrency,
        grossValue: price.grossValue,
        approverEnteredHours,
        // Who accepts late hours is who approves them: one answer serves both marks.
        ...(late === undefined ? {} : { ...late.entry, acceptedOwnEntry: approverEnteredHours }),
      },
      further,
    );
  };
}

export interface ExpenseApprovalDependencies extends Pick<ReviewDependencies, "reviews" | "expenses"> {
  readonly effects: ApprovalEffects;
}

/**
 * The approval of a cost, from the receipt rule on. The caller holds the job and the header, has
 * checked who may decide and read what the flags are made of. A CEO's own direct cost comes through
 * here too, in the unit that adds it (§4.5a).
 */
export function createExpenseApproval(deps: ExpenseApprovalDependencies) {
  return async function approveExpense(
    uow: UnitOfWork,
    approval: Approval,
    checked: { readonly flags: readonly Flag[]; readonly onlyCeo: boolean },
    { expense, receipt, files }: Awaited<ReturnType<typeof gatherExpense>>,
    overrideReason: string | null | undefined,
  ): Promise<void> {
    const { header } = approval;
    const reason = reasonOf("receiptOverrideReason", overrideReason);
    const arrived = receipt !== null && receipt.uploadedAt !== null;
    const missing = needsReceipt(expense.amount) && !arrived;
    if (missing && reason === null) throw new RefusedError("RECEIPT_REASON_REQUIRED");
    if (!missing && reason !== null) {
      throw new ValidationError(undefined, { receiptOverrideReason: ["No reason is needed for this."] });
    }
    const further: Entry[] = [];
    if (reason !== null) {
      await deps.expenses.setReceiptOverride(uow, header.submissionId, reason);
      further.push({ type: AUDIT_CATALOGUE.expenseReceiptOverride.type, newValue: { reason } });
    }
    const amounts = { amount: expense.amount, currency: expense.currency };
    if (expense.billableToClient) {
      further.push({ type: AUDIT_CATALOGUE.expenseBillableApproved.type, newValue: amounts });
    }
    await decide(
      deps,
      uow,
      approval,
      async (base) => {
        const made = await fromPort(() =>
          deps.effects.expenseApproved(uow, {
            ...base,
            workerId: header.isDirect ? null : authorOf(header),
            submittedBy: header.submitterId,
            isDirect: header.isDirect,
            directReason: expense.directReason,
            ...amounts,
            category: expense.category,
            dateIncurred: expense.dateIncurred,
            description: expense.description,
            billableToClient: expense.billableToClient,
            sourceIssueId: expense.sourceIssueId,
            receiptFileId: arrived ? receipt.fileId : null,
            receiptOverrideReason: reason,
            arrivedLate: header.arrivedLate,
          }),
        );
        const records = checkedRecords(made, {
          expense_entry: 1,
          ...(expense.billableToClient ? { invoice_line_item: 1 } : {}),
        });
        return { records, destination: records.find((record) => record.recordType === "expense_entry")! };
      },
      {
        ...common(header, checked.flags, arrivedFileIds(files), checked.onlyCeo),
        ...amounts,
        billableToClient: expense.billableToClient,
      },
      further,
    );
  };
}

const id = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const reviewTokenField = z.string();
const optionalReason = z.string().nullish();
const BODIES = {
  timesheet: z.strictObject({
    reviewToken: reviewTokenField,
    billableSeconds: z.number().int().min(1).optional(),
    billableAdjustmentReason: optionalReason,
    confirmedOverlaps: z.array(id).max(5000).optional(),
  }),
  report: z.strictObject({
    reviewToken: reviewTokenField,
    stockLocations: z
      .array(z.strictObject({ lineNo: z.number().int().min(1), locationId: id }))
      .max(50)
      .refine((lines) => new Set(lines.map((line) => line.lineNo)).size === lines.length)
      .optional(),
  }),
  expense: z.strictObject({ reviewToken: reviewTokenField, receiptOverrideReason: optionalReason }),
};

function parsedBody<T extends SubmissionType>(type: T, input: unknown): z.infer<(typeof BODIES)[T]> {
  const result = BODIES[type].safeParse(input ?? {});
  if (result.success) return result.data;
  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.code === "unrecognized_keys" ? issue.keys[0]! : String(issue.path[0] ?? "body");
    details[key] = ["This is not valid."];
  }
  throw new ValidationError(undefined, details);
}

/** A blank reason counts as not given. */
const reasonOf = (field: ConstructorParameters<typeof ApprovalReason>[0], raw: string | null | undefined) =>
  raw == null || raw.trim() === "" ? null : new ApprovalReason(field, raw).value;

/** The flags of what the reviewer was shown, or a refusal where it has changed since. */
function shownFlags(header: SubmissionHeader, viewerId: string, gathered: Gathered, reviewToken: string) {
  const { flags, token } = flagsAndToken(header, viewerId, gathered);
  if (token !== reviewToken) throw new RefusedError("CONTENT_CHANGED");
  return flags;
}

export interface ApprovalDependencies extends ReviewDependencies {
  readonly pricing: PricingRepository<UnitOfWork>;
  /** Null without a provider of the port: approval is then refused. */
  readonly effects: ApprovalEffects | null;
  readonly reads: Pick<ReviewReads, "detailOf" | "inScope">;
}

/** The detail of the approved row; a report's also says what was applied, in the first answer alone. */
export type ApprovalAnswer = SubmissionDetail & { readonly applied?: AppliedReport | null };

export function createApproval(deps: ApprovalDependencies) {
  async function answer(uow: UnitOfWork, actor: ReviewActor, type: SubmissionType, submissionId: string,
    applied: AppliedReport | null): Promise<ApprovalAnswer> {
    const detail = await deps.reads.detailOf(uow, actor, (await deps.reviews.findHeader(uow, submissionId))!);
    return type === "report" ? { ...detail, applied } : detail;
  }

  /**
   * Checks the shape of one approval's inputs, before any row is read, and gives what compares the
   * token, writes them and calls the port. A report or a cost is read once there, so what the token
   * covered is what is approved; a timesheet's facts are read again under the same locks.
   */
  function prepare(type: SubmissionType, body: unknown) {
    type Asked = { readonly actor: ReviewActor; readonly viewerId: string; readonly onlyCeo: boolean; readonly effects: ApprovalEffects };
    type Run = (uow: UnitOfWork, approval: Approval, asked: Asked) => Promise<AppliedReport | null>;

    if (type === "timesheet") {
      const sent = parsedBody("timesheet", body);
      const inputs: TimesheetInputs = {
        billableSeconds: sent.billableSeconds ?? null,
        reason: sent.billableAdjustmentReason,
        confirmedOverlaps: [...new Set(sent.confirmedOverlaps)],
      };
      const run: Run = async (uow, approval, { viewerId, onlyCeo, effects }) => {
        const gathered = await gatherTimesheet(deps, uow, approval.header);
        const flags = shownFlags(approval.header, viewerId, gathered, sent.reviewToken);
        await createTimesheetApproval({ ...deps, effects })(uow, approval, { flags, onlyCeo }, inputs);
        return null;
      };
      return run;
    }

    if (type === "report") {
      const sent = parsedBody("report", body);
      const overrides = sent.stockLocations ?? [];
      const run: Run = async (uow, approval, { actor, viewerId, onlyCeo, effects }) => {
        const { header } = approval;
        const gathered = await gatherReport(deps, uow, header);
        const flags = shownFlags(header, viewerId, gathered, sent.reviewToken);
        const { report, files } = gathered;
        if (overrides.some((override) => override.lineNo > report.stockLines.length)) {
          throw new ValidationError(undefined, { stockLocations: ["The report does not have that line."] });
        }
        // D-45: asked of what the reviewer named, never of what is picked automatically, and before any write.
        if (overrides.length > 0) {
          const closed = await deps.usageCatalogue.judgeNamedLocations(uow, {
            jobId: header.jobId,
            actor: { userId: actor.userId, role: actor.role },
            lines: overrides,
          });
          if (closed !== null) throw new RefusedError(closed.code, { lineNos: closed.lineNos });
        }
        const chosen = new Map(overrides.map((override) => [override.lineNo, override.locationId]));
        let applied: AppliedReport | null = null;
        await decide(
          deps,
          uow,
          approval,
          async (base) => {
            const made = await fromPort(() =>
              effects.reportApproved(uow, {
                ...base,
                workerId: authorOf(header),
                shiftId: header.shiftId!,
                stockLines: report.stockLines.map((line, i) => ({
                  lineNo: i + 1,
                  stockItemId: line.stockItemId,
                  quantity: line.quantity,
                  unit: line.unit,
                  locationId: chosen.get(i + 1) ?? null,
                })),
                equipmentLines: report.equipmentLines.map((line, i) => ({
                  lineNo: i + 1,
                  assetId: line.assetId,
                  durationMinutes: line.durationMinutes,
                })),
              }),
            );
            const records = checkedReportRecords(made?.records, report.stockLines.length, report.equipmentLines.length);
            applied = checkedApplied(made.applied, report.stockLines.length, report.equipmentLines.length, overrides);
            return records;
          },
          {
            ...common(header, flags, arrivedFileIds(files), onlyCeo),
            stockLocations: overrides.map(({ lineNo, locationId }) => ({ lineNo, locationId })),
          },
          [],
        );
        return applied;
      };
      return run;
    }

    const sent = parsedBody("expense", body);
    const run: Run = async (uow, approval, { viewerId, onlyCeo, effects }) => {
      const gathered = await gatherExpense(deps, uow, approval.header);
      const flags = shownFlags(approval.header, viewerId, gathered, sent.reviewToken);
      await createExpenseApproval({ ...deps, effects })(
        uow,
        approval,
        { flags, onlyCeo },
        gathered,
        sent.receiptOverrideReason,
      );
      return null;
    };
    return run;
  }

  return Object.freeze({
    /** UC4-08. An approved row is answered as it is, whatever inputs are sent. */
    approve(
      context: ExecutionContext,
      type: SubmissionType,
      submissionId: string,
      body: unknown,
    ): Promise<ApprovalAnswer> {
      const actor = reviewerOf(context);
      // The shape is checked here; what a value may be is asked in step 7.
      const run = prepare(type, body);
      return command(deps, context, MANAGERS, async (uow) => {
        const { header, jobStatus } = await lockSubmission(deps, uow, submissionId, { workerTime: true });
        const row = await ruledRow(deps, uow, actor, type, header);
        if (assertApproverAuthority("approve", actor, row) === "already") {
          return answer(uow, actor, type, submissionId, null);
        }
        assertJobTakes(jobStatus, header.arrivedLate);
        if (deps.effects === null) throw new RefusedError("APPROVAL_UNAVAILABLE");
        // No timesheet with held hours waits for this route: it is approved as it is accepted.
        assertOpenedForApproval(header.openedAt, header.heldShiftId);
        const applied = await run(
          uow,
          { header, approvedBy: actor.userId, at: null },
          { actor, viewerId: actor.userId, onlyCeo: isOnlyCeoException(actor, row), effects: deps.effects },
        );
        return answer(uow, actor, type, submissionId, applied);
      });
    },
  });
}

export type ApprovalCommands = ReturnType<typeof createApproval>;
