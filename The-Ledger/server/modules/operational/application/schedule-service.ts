import {
  buildPage,
  decodeCursor,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { HoldingRecord } from "../domain/assignment-repositories";
import { companyDate, lastDay, type CalendarDate, type DateRange } from "../domain/calendar-date";
import { indicatorClashes } from "../domain/conflicts";
import { parseUserId, type UserId } from "../domain/ids";
import { isOverdue, type JobStatus } from "../domain/job";
import type { JobViewRecord } from "../domain/job-records";
import { parseScheduleWindow, scheduleBounds } from "../domain/schedule";
import type { AddressFields } from "../domain/site";
import { clashViews, type ClashView } from "./clashes";
import { actorWith, MANAGERS, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { datesOf, jobCursor } from "./job-common";
import { scheduleQuery } from "./job-inputs";
import { personRefs, type PersonRef } from "./people";

// Q3-13: the schedule, a view over jobs and their crews (§4.5, §4.12). It writes nothing. Crews,
// clashes and names come from one set query each for the page.

export interface ScheduleEntry {
  readonly jobId: string;
  readonly title: string;
  readonly status: JobStatus;
  readonly scheduledDate: string;
  readonly scheduledEndDate: string | null;
  readonly overdue: boolean;
  readonly siteId: string;
  readonly siteName: string;
  readonly siteAddress: AddressFields;
  readonly assignedPm: PersonRef;
  readonly crew: readonly PersonRef[];
  readonly conflicts: readonly ClashView[];
}

/** The days the page's jobs cover, overdue ones far before the window included. */
function spanOf(jobs: readonly JobViewRecord[]): DateRange {
  let start: CalendarDate = jobs[0]!.scheduledDate;
  let end: CalendarDate = lastDay(datesOf(jobs[0]!));
  for (const job of jobs) {
    if (job.scheduledDate < start) start = job.scheduledDate;
    if (lastDay(datesOf(job)) > end) end = lastDay(datesOf(job));
  }
  return { start, end };
}

async function entries(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  jobs: readonly JobViewRecord[],
  today: CalendarDate,
): Promise<ScheduleEntry[]> {
  if (jobs.length === 0) return [];
  const crews = new Map<string, UserId[]>();
  for (const { jobId, workerId } of await deps.assignments.listCrews(uow, scope, jobs.map((job) => job.jobId))) {
    crews.set(jobId, [...(crews.get(jobId) ?? []), workerId]);
  }
  const workerIds = [...new Set([...crews.values()].flat())];
  const holdings: HoldingRecord[] =
    workerIds.length === 0 ? [] : await deps.assignments.listHoldings(uow, scope, workerIds, spanOf(jobs));
  const person = await personRefs(deps.users, uow, [
    ...jobs.map((job) => job.assignedPmId),
    ...workerIds,
    ...holdings.map((held) => held.assignedPmId),
  ]);
  return jobs.map((job) => {
    const crew = [...(crews.get(job.jobId) ?? [])].sort();
    const entry = { jobId: job.jobId, status: job.status, dates: datesOf(job), crew: new Set(crew) };
    return {
      jobId: job.jobId,
      title: job.title,
      status: job.status,
      scheduledDate: job.scheduledDate,
      scheduledEndDate: job.scheduledEndDate,
      overdue: isOverdue(job.status, entry.dates, today),
      siteId: job.siteId,
      siteName: job.siteName,
      siteAddress: job.siteAddress,
      assignedPm: person(job.assignedPmId),
      crew: crew.map(person),
      conflicts: clashViews(indicatorClashes(entry, holdings), person),
    };
  });
}

export async function getSchedule(
  deps: OperationalDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<ScheduleEntry>> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(scheduleQuery, query);
  const window = parseScheduleWindow(fields.from, fields.to);
  const assignedPmId =
    fields.assignedPmId === undefined ? undefined : parseUserId("assignedPmId", fields.assignedPmId);
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : decodeCursor(cursor, jobCursor);
  const today = companyDate(new Date());
  return deps.run(context, async (uow) => {
    const rows = await deps.jobs.listSchedule(
      uow,
      actor.scope,
      scheduleBounds(window, today),
      { assignedPmId },
      after,
      limit + 1,
    );
    const page = buildPage(rows, limit, ({ scheduledDate, jobId }) => ({ scheduledDate, jobId }));
    return { data: await entries(deps, uow, actor.scope, page.data, today), pagination: page.pagination };
  });
}
