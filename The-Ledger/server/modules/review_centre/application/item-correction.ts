import { z } from "zod";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { inReviewerScope } from "../domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import {
  asStored,
  assertCorrectionAllowed,
  isFreeText,
  MAX_CORRECTIONS,
  planChanges,
  type ItemChange,
  type OriginalContent,
  type RequestedChange,
} from "../domain/item-correction";
import { RejectionReason } from "../domain/reason";
import type { ItemCorrectionRepository, StoredItemCorrection, SubmissionHeader } from "../domain/repositories";
import { command, MANAGERS, type ReviewDependencies } from "./context";
import { fieldsOf } from "./fields";
import { personRefs, type PersonRef } from "./people";
import { reviewerOf } from "./review-context";
import { lockSubmission, sourceOf } from "./submission-lock";

// UC4-17: a correction on top of a decided item (§4.16a). The job is locked `FOR SHARE` and the
// header `FOR NO KEY UPDATE`, so the corrections of one item are numbered one at a time. Nothing of
// the item is written.

export interface ItemCorrectionDependencies extends ReviewDependencies {
  readonly corrections: ItemCorrectionRepository<UnitOfWork>;
}

export interface ItemCorrectionView {
  readonly correctionId: string;
  readonly submissionId: string;
  readonly correctionNo: number;
  readonly correctedBy: PersonRef;
  readonly correctedAt: Date;
  readonly reason: string;
  readonly changes: readonly ItemChange[];
}

export const correctionView = (
  correction: StoredItemCorrection,
  person: (userId: string) => PersonRef,
): ItemCorrectionView => ({
  correctionId: correction.correctionId,
  submissionId: correction.submissionId,
  correctionNo: correction.correctionNo,
  correctedBy: person(correction.correctedBy),
  correctedAt: correction.correctedAt,
  reason: correction.reason,
  // Named one by one: the database gives a stored object's keys back in its own order.
  changes: correction.changes.map(({ field, lineNo, previous, value }) => ({ field, lineNo, previous, value })),
});

const uuid = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());
const bodySchema = z.strictObject({
  correctionId: uuid,
  afterCorrectionNo: z.number().int().min(0),
  reason: z.unknown(),
  changes: z
    .array(
      z
        .strictObject({ field: z.string().max(100), lineNo: z.number().int().nullish(), value: z.unknown() })
        // `unknown` takes an absent key; a change says what it sets, null included.
        .refine((change) => change.value !== undefined),
    )
    .min(1)
    .max(50),
});

function parseCorrection(raw: unknown) {
  const body = fieldsOf(bodySchema, raw);
  return {
    correctionId: body.correctionId,
    afterCorrectionNo: body.afterCorrectionNo,
    reason: new RejectionReason(body.reason).value,
    changes: body.changes.map((c): RequestedChange => ({ field: c.field, lineNo: c.lineNo ?? null, value: c.value })),
  };
}

type Parsed = ReturnType<typeof parseCorrection>;

/** Whether this request is the one that made the stored correction. */
function isRepeat(
  stored: StoredItemCorrection,
  header: SubmissionHeader,
  actorId: string,
  input: Parsed,
): boolean {
  if (stored.submissionId !== header.submissionId || stored.correctedBy !== actorId) return false;
  const values = asStored(header.type, input.changes);
  return (
    stored.reason === input.reason &&
    values !== null &&
    values.length === stored.changes.length &&
    values.every((change, i) => {
      const was = stored.changes[i]!;
      return change.field === was.field && change.lineNo === was.lineNo && change.value === was.value;
    })
  );
}

export function createItemCorrections(deps: ItemCorrectionDependencies) {
  /** What the item stores of the fields that can be corrected. */
  async function originalOf(uow: UnitOfWork, header: SubmissionHeader): Promise<OriginalContent> {
    const { submissionId } = header;
    if (header.type === "timesheet") {
      const t = (await deps.reviewFacts.findTimesheet(uow, submissionId))!;
      return {
        fields: {
          startedAt: t.startedAt.toISOString(),
          endedAt: t.endedAt.toISOString(),
          breakMinutes: t.breakMinutes,
          workedSeconds: t.workedSeconds,
          notes: t.notes,
        },
        lines: {},
      };
    }
    if (header.type === "expense") {
      const e = (await deps.expenses.findExpense(uow, submissionId))!;
      return {
        fields: {
          amount: e.amount,
          currency: e.currency,
          category: e.category,
          dateIncurred: e.dateIncurred,
          description: e.description,
          billableToClient: e.billableToClient,
        },
        lines: {},
      };
    }
    const report = (await deps.reports.findReport(uow, submissionId))!;
    return {
      fields: { workSummary: report.workSummary },
      lines: {
        observations: report.observations.map((o) => ({ type: o.observationType, description: o.description })),
        stockLines: report.stockLines.map((l) => ({ quantity: l.quantity, notes: l.notes })),
        equipmentLines: report.equipmentLines.map((l) => ({ durationMinutes: l.durationMinutes, notes: l.notes })),
      },
    };
  }

  /** The entry and the event. The entry holds no free text but the reason (§8). */
  async function record(uow: UnitOfWork, header: SubmissionHeader, stored: StoredItemCorrection): Promise<void> {
    const source = sourceOf(header);
    const side = (key: "previous" | "value") =>
      stored.changes.map((change) => ({
        field: change.field,
        lineNo: change.lineNo,
        ...(isFreeText(header.type, change.field) ? {} : { value: change[key] }),
      }));
    await uow.audit.append({
      ...source,
      entryType: AUDIT_CATALOGUE.submissionCorrectedOnTop.type,
      previousValue: { changes: side("previous") },
      newValue: { correctionNo: stored.correctionNo, reason: stored.reason, changes: side("value") },
    });
    await uow.events.record({
      eventType: EVENT_CATALOGUE.submissionCorrected.type,
      sourceObjectType: source.sourceObjectType,
      sourceObjectId: header.submissionId,
      jobId: header.jobId,
      payload: { submissionId: header.submissionId, jobId: header.jobId, correctionId: stored.correctionId },
    });
  }

  return Object.freeze({
    /** UC4-17. A repeat of the id is answered with the stored correction. */
    correct(
      context: ExecutionContext,
      submissionId: string,
      raw: unknown,
    ): Promise<{ readonly created: boolean; readonly correction: ItemCorrectionView }> {
      const actor = reviewerOf(context);
      const input = parseCorrection(raw);
      return command(deps, context, MANAGERS, async (uow) => {
        const { header } = await lockSubmission(deps, uow, submissionId);
        const job = await deps.jobs.getJobContext(uow, header.jobId);
        if (job === null || !inReviewerScope(actor, job.assignedPmId)) throw new RefusedError("NOT_FOUND");
        const answer = async (created: boolean, correction: StoredItemCorrection) => {
          const person = await personRefs(deps.users, uow, [correction.correctedBy]);
          return { created, correction: correctionView(correction, person) };
        };
        const known = await deps.corrections.find(uow, input.correctionId);
        if (known !== null) {
          if (!isRepeat(known, header, actor.userId, input)) throw new RefusedError("SUBMISSION_KEY_REUSED");
          return answer(false, known);
        }
        assertCorrectionAllowed(header, actor.userId, input.changes);
        const earlier = await deps.corrections.listOf(uow, submissionId);
        const last = earlier.at(-1)?.correctionNo ?? 0;
        if (input.afterCorrectionNo !== last) throw new RefusedError("CONTENT_CHANGED");
        if (last >= MAX_CORRECTIONS) throw new RefusedError("CORRECTION_NOT_ALLOWED");
        const changes = planChanges(
          header.type,
          input.changes,
          await originalOf(uow, header),
          earlier.flatMap((correction) => correction.changes),
          await deps.intake.now(uow),
        );
        const inserted = await deps.corrections.insert(uow, {
          correctionId: input.correctionId,
          submissionId,
          correctionNo: last + 1,
          correctedBy: actor.userId,
          reason: input.reason,
          changes,
        });
        // Another item took the id between the read and here: it is not this request.
        if (!inserted) throw new RefusedError("SUBMISSION_KEY_REUSED");
        const stored = (await deps.corrections.find(uow, input.correctionId))!;
        await record(uow, header, stored);
        return answer(true, stored);
      });
    },
  });
}

export type ItemCorrections = ReturnType<typeof createItemCorrections>;
