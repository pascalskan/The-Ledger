import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import { billableSeconds, heldFlags, heldValue, type HeldFlags } from "../domain/held-hours";
import type { JobStatus } from "../domain/job";
import type { JobViewRecord } from "../domain/job-records";
import type { RateRepository } from "../domain/rate-repository";
import { pricingMoment } from "../domain/shift";
import type { HeldDetailRecord } from "../domain/shift-records";
import type { RateSource } from "../domain/special-rate";
import type { OperationalDependencies } from "./context";
import { personRefs, type PersonRef } from "./people";
import { rateAt } from "./shift-end";
import { heldViews, type HeldRecordView } from "./shift-view";

// The CEO's read of a held record (§6.3), with the rate and value: for a CEO only (§4.4).

export interface HeldRecordDetailView extends HeldRecordView, HeldFlags {
  readonly decisionReason: string | null;
  readonly jobStatus: JobStatus;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly assignedAt: Date;
  readonly removedAt: Date | null;
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: RateSource;
  readonly value: string;
  readonly overlaps: readonly {
    readonly shiftId: string;
    readonly jobId: string;
    readonly startedAt: Date;
    readonly endedAt: Date | null;
    readonly recordedBy: PersonRef;
    readonly status: string;
  }[];
  readonly overlapsTruncated: boolean;
}

/** `readJob`: the record's job, if the caller has read it under its lock. */
export type HeldDetail = (
  uow: UnitOfWork,
  scope: Scope,
  record: HeldDetailRecord,
  readJob?: JobViewRecord,
) => Promise<HeldRecordDetailView>;

export function createHeldDetail(deps: OperationalDependencies, rates: RateRepository<UnitOfWork>): HeldDetail {
  return async (uow, scope, record, readJob) => {
    if (scope.role !== "ceo") throw new Error("The rate of held hours is for a CEO");
    const [base] = await heldViews(deps.users, uow, [record]);
    const job = readJob ?? (await deps.jobs.findJob(uow, scope, record.jobId))!;
    const assignment = (await deps.assignments.findAssignment(uow, scope, record.assignmentId))!;
    const price = await rateAt(
      rates,
      uow,
      record.jobId,
      record.workerId,
      pricingMoment(record.endedAtMicros, record.receivedAtMicros),
    );
    const { overlaps, truncated } = await deps.heldShifts.listOverlaps(uow, scope, record.shiftId);
    const person = await personRefs(deps.users, uow, overlaps.map((other) => other.recordedBy));
    return {
      ...base!,
      decisionReason: record.decisionReason,
      jobStatus: job.status,
      completedAt: job.completedAt,
      closedAt: job.closedAt,
      cancelledAt: job.cancelledAt,
      assignedAt: record.assignedAt,
      removedAt: assignment.removedAt,
      ...heldFlags({
        startedAt: record.startedAt,
        endedAt: record.endedAt,
        assignedAt: record.assignedAt,
        removedAt: assignment.removedAt,
        completedAt: job.completedAt,
      }),
      rate: price.rate.value,
      rateCurrency: price.currency,
      rateSource: price.source,
      value: heldValue(price.rate, billableSeconds(record.startedAtMicros, record.endedAtMicros, record.breakMinutes)),
      overlaps: overlaps.map((other) => ({ ...other, recordedBy: person(other.recordedBy) })),
      overlapsTruncated: truncated,
    };
  };
}
