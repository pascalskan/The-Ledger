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

/** The jobs and accounts a page's blockers are judged by; `others` are the further people it names. */
async function pageFacts(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly Row[],
  others: readonly (string | null)[],
) {
  const jobIds = [...new Set(rows.map((row) => row.jobId))];
  const jobs = new Map<string, JobContextRecord>(
    (await deps.jobs.readJobContexts(uow, scope, jobIds)).map((job) => [job.jobId, job]),
  );
  const accounts = await userContexts(deps.users, uow, [
    ...rows.map((row) => row.requestedBy),
    ...others.filter((id): id is string => id !== null),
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
  return { accounts, jobOf, factsOf };
}

type PageFacts = Awaited<ReturnType<typeof pageFacts>>;

/** Crews are read only for the jobs of pending rows: a decided one has no blocker. */
async function rateBlockers(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly RateRequestRecord[],
  { accounts, factsOf }: PageFacts,
) {
  const jobIds = [...new Set(rows.filter((row) => row.status === "pending").map((row) => row.jobId))];
  const crews = jobIds.length === 0 ? [] : await deps.assignments.listCrews(uow, scope, jobIds);
  const assigned = new Set(crews.map((crew) => `${crew.jobId} ${crew.workerId}`));
  return (row: RateRequestRecord) =>
    blockerOf({
      ...factsOf(row),
      type: "rate",
      workerAssigned: assigned.has(`${row.jobId} ${row.workerId}`),
      workerDeactivated: accounts.get(row.workerId)?.status === "deactivated",
    });
}

/** What would block the approval of this rate request, read without any name. */
export async function rateRequestBlocker(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  row: RateRequestRecord,
): Promise<Blocker | null> {
  if (row.status !== "pending") return null;
  const facts = await pageFacts(deps, uow, scope, [row], [row.workerId]);
  return (await rateBlockers(deps, uow, scope, [row], facts))(row);
}

export async function cancellationRequestBlocker(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  row: CancellationRequestRecord,
): Promise<Blocker | null> {
  if (row.status !== "pending") return null;
  const { factsOf } = await pageFacts(deps, uow, scope, [row], []);
  return blockerOf({ ...factsOf(row), type: "cancellation" });
}

/** The names of a page's people, from the accounts already read, and what every view holds. */
async function named(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  rows: readonly Row[],
  workerIds: readonly UserId[],
  { accounts, jobOf }: PageFacts,
) {
  const person = await personRefs(
    deps.users,
    uow,
    [...rows.flatMap((row) => [row.requestedBy, row.decidedBy]), ...workerIds],
    accounts,
  );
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
  return { person, view };
}

export async function rateRequestViews(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  rows: readonly RateRequestRecord[],
): Promise<RateRequestView[]> {
  const workerIds = rows.map((row) => row.workerId);
  const facts = await pageFacts(deps, uow, scope, rows, [...workerIds, ...rows.map((row) => row.decidedBy)]);
  const blockerFor = await rateBlockers(deps, uow, scope, rows, facts);
  const { person, view } = await named(deps, uow, rows, workerIds, facts);
  return rows.map((row) => ({
    ...view(row, blockerFor(row)),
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
  const facts = await pageFacts(deps, uow, scope, rows, rows.map((row) => row.decidedBy));
  const { view } = await named(deps, uow, rows, [], facts);
  return rows.map((row) => ({
    ...view(row, blockerOf({ ...facts.factsOf(row), type: "cancellation" })),
    reason: row.reason,
  }));
}
