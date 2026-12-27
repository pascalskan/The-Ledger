import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { UserId } from "../domain/ids";
import type { JobContextRecord } from "../domain/job-records";
import {
  blockerOf,
  type Blocker,
  type CancellationRequestRecord,
  type RateRequestKind,
  type RateRequestRecord,
  type RequestStatus,
} from "../domain/requests";
import type { OperationalDependencies } from "./context";
import { personRefs, userContexts, type PersonRef } from "./people";

// The views of requests (§6.3), a page at a time by set reads. A rate request shows the amount
// asked, never a rate in force, and no rate row it was tied to.

interface RequestView {
  readonly requestId: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly requestedBy: PersonRef;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly blocker: Blocker | null;
  readonly decidedBy: PersonRef | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}

export interface RateRequestView extends RequestView {
  readonly kind: RateRequestKind;
  readonly worker: PersonRef;
  readonly amount: string;
  readonly currency: string;
  readonly note: string | null;
}

export interface CancellationRequestView extends RequestView {
  readonly reason: string;
}

type Row = RateRequestRecord | CancellationRequestRecord;

/** What every request's view reads, for one page. */
async function pageFacts(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly Row[],
  workerIds: readonly UserId[],
) {
  const jobIds = [...new Set(rows.map((row) => row.jobId))];
  const jobs = new Map<string, JobContextRecord>(
    (await deps.jobs.readJobContexts(uow, scope, jobIds)).map((job) => [job.jobId, job]),
  );
  const accounts = await userContexts(deps.users, uow, [...rows.map((row) => row.requestedBy), ...workerIds]);
  const person = await personRefs(deps.users, uow, [
    ...rows.flatMap((row) => [row.requestedBy, row.decidedBy]),
    ...workerIds,
  ]);
  const jobOf = (row: Row) => jobs.get(row.jobId)!;
  /** A requester Identity no longer knows counts as inactive. */
  const factsOf = (row: Row) => ({
    status: row.status,
    jobStatus: jobOf(row).status,
    jobPmId: jobOf(row).assignedPmId,
    requestedBy: row.requestedBy,
    requester: accounts.get(row.requestedBy) ?? { status: "deactivated" as const, role: "worker" },
  });
  const view = (row: Row, blocker: Blocker | null) => ({
    requestId: row.requestId,
    jobId: row.jobId,
    jobTitle: jobOf(row).title,
    requestedBy: person(row.requestedBy),
    requestedAt: row.requestedAt,
    status: row.status,
    blocker,
    decidedBy: row.decidedBy === null ? null : person(row.decidedBy),
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
  });
  return { accounts, person, factsOf, view };
}

export async function rateRequestViews(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly RateRequestRecord[],
): Promise<RateRequestView[]> {
  const { accounts, person, factsOf, view } = await pageFacts(
    deps,
    uow,
    scope,
    rows,
    rows.map((row) => row.workerId),
  );
  const crews = await deps.assignments.listCrews(uow, scope, [...new Set(rows.map((row) => row.jobId))]);
  const assigned = new Set(crews.map((crew) => `${crew.jobId} ${crew.workerId}`));
  return rows.map((row) => ({
    ...view(
      row,
      blockerOf({
        ...factsOf(row),
        type: "rate",
        workerAssigned: assigned.has(`${row.jobId} ${row.workerId}`),
        workerDeactivated: accounts.get(row.workerId)?.status === "deactivated",
      }),
    ),
    kind: row.kind,
    worker: person(row.workerId),
    amount: row.amount.value,
    currency: row.currency,
    note: row.note,
  }));
}

export async function cancellationRequestViews(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly CancellationRequestRecord[],
): Promise<CancellationRequestView[]> {
  const { factsOf, view } = await pageFacts(deps, uow, scope, rows, []);
  return rows.map((row) => ({
    ...view(row, blockerOf({ ...factsOf(row), type: "cancellation" })),
    reason: row.reason,
  }));
}
