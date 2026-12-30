import type { UnitOfWork } from "../../../platform";
import { MAX_LIMIT } from "../../../platform";
import type { StoredExport } from "../domain/payroll-store";
import type { ReadDependencies } from "./context";
import { jobTitles } from "./context";
import { readPeople, type People, type PersonRef } from "./people";

// What an export is answered as (§6.2), by the command that makes one and by the reads of past ones.

export interface ExportView {
  readonly exportId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly createdBy: PersonRef;
  readonly createdAt: Date;
  readonly entryCount: number;
  readonly grossValue: string;
  readonly pendingRequests: number;
  readonly hoursAboveShift: number;
}

export function exportView(stored: StoredExport, people: People): ExportView {
  const { exportId, periodStart, periodEnd, createdAt, entryCount, grossValue, pendingRequests, hoursAboveShift } =
    stored;
  return {
    exportId,
    periodStart,
    periodEnd,
    createdBy: people(stored.createdBy),
    createdAt,
    entryCount,
    grossValue,
    pendingRequests,
    hoursAboveShift,
  };
}

export const viewExport = async (deps: Pick<ReadDependencies, "users">, uow: UnitOfWork, stored: StoredExport) =>
  exportView(stored, await readPeople(deps.users, uow, [stored.createdBy]));

/** The titles of any number of jobs, in blocks of at most 200 (§4.9). */
export async function allJobTitles(
  deps: Pick<ReadDependencies, "jobs">,
  uow: UnitOfWork,
  jobIds: readonly string[],
): Promise<(jobId: string) => string> {
  const ids = [...new Set(jobIds)];
  const blocks: ((jobId: string) => string)[] = [];
  const blockOf = new Map<string, number>();
  for (let start = 0; start < ids.length; start += MAX_LIMIT) {
    const block = ids.slice(start, start + MAX_LIMIT);
    for (const id of block) blockOf.set(id, blocks.length);
    blocks.push(await jobTitles(deps, uow, block));
  }
  return (jobId) => blocks[blockOf.get(jobId)!]!(jobId);
}
