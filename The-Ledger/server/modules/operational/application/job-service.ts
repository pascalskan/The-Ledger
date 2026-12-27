import {
  buildPage,
  decodeCursor,
  ForbiddenError,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { mayOpenJobAtSite } from "../domain/access-policy";
import { parseJobDates } from "../domain/calendar-date";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { parseClientId, parseSiteId, parseUserId, type UserId } from "../domain/ids";
import {
  CancellationReason,
  isEligibleManager,
  JobDescription,
  JobTitle,
  parseJobStatus,
  planCreation,
  planDateChange,
  planDetailsChange,
  planManagerChange,
  planPendingClosure,
  planReopen,
  planSchedule,
  requireJobRepeat,
} from "../domain/job";
import { parseJobId, type JobId } from "../domain/job-ids";
import type { JobChange, JobFilter, JobStatusChange } from "../domain/job-repositories";
import type { JobViewRecord } from "../domain/job-records";
import { cancelLockedJob } from "./cancellation";
import { overriddenClashes, recordOverride } from "./clashes";
import { actorWith, CEO_ONLY, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { crewOf, datesOf, entityOf, jobCursor, lockedJob, namedPairs, readJob } from "./job-common";
import { cancelJobBody, createJobBody, jobDatesBody, jobListQuery, jobPmBody, reopenBody, updateJobBody } from "./job-inputs";
import { jobView, jobViews, type JobView } from "./job-view";
import { shiftInProgress } from "./open-shifts";
import { userContexts } from "./people";

// UC3-17 to 22 and 24, Q3-09 and 10. A PM changes the jobs assigned to them (§4.3).

export async function createJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  input: unknown,
): Promise<{ readonly job: JobView; readonly created: boolean }> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(createJobBody, input);
  const job = {
    jobId: parseJobId(fields.jobId),
    siteId: parseSiteId(fields.siteId),
    clientId: parseClientId(fields.clientId),
    title: new JobTitle(fields.title),
    description: fields.description == null ? null : new JobDescription(fields.description),
    assignedPmId: parseUserId("assignedPmId", fields.assignedPmId),
    dates: parseJobDates(fields.scheduledDate, fields.scheduledEndDate ?? null),
    createdBy: actor.userId,
  };
  return command(deps, context, MANAGERS, async (uow) => {
    const clientHeld = await deps.clients.lockClient(uow, job.clientId, "share");
    const siteHeld = await deps.sites.lockSite(uow, job.siteId, "share");
    const find = () => deps.jobs.findJob(uow, actor.scope, job.jobId);
    /** §4.11: the same creator, client and site is a repeat, answered with the row as it now is. */
    const repeat = async (found: JobViewRecord) => {
      requireJobRepeat(found, job);
      return { job: await jobView(deps, uow, found), created: false };
    };
    const existing = await find();
    // An id used for something else is told first (§4.11); then a row that was not there to lock.
    const answer = existing === null ? null : await repeat(existing);
    if (!clientHeld || !siteHeld) throw new NotFoundError();
    if (answer !== null) return answer;

    const site = await deps.sites.findSite(uow, actor.scope, job.siteId);
    const own = site !== null && site.clientId === job.clientId ? site : null;
    const client = own === null ? null : await deps.clients.findClient(uow, actor.scope, job.clientId);
    const hasJobOfActor =
      own !== null &&
      actor.role === "pm" &&
      (await deps.jobs.listJobs(uow, actor.scope, { siteId: job.siteId, assignedPmId: actor.userId }, null, 1))
        .length > 0;
    const manager = await deps.users.getUserContext(uow, job.assignedPmId);
    planCreation(actor.role, {
      site: client === null ? null : own,
      mayOpenHere:
        own !== null && mayOpenJobAtSite(actor.scope, { assignedPmId: own.assignedPmId, hasJobOfActor }),
      clientStatus: client?.status ?? "inactive",
      // A user nobody knows is `404`, after the refusals that come first.
      managerEligible: manager === null || isEligibleManager(manager),
    });
    if (manager === null) throw new NotFoundError();

    const inserted = await deps.jobs.insertJob(uow, job);
    const row = await find();
    // Nothing was inserted and nothing can be read: the id is taken.
    if (row === null) throw new Error("The job just written cannot be read");
    if (!inserted) return repeat(row);
    const about = entityOf(row);
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.jobCreated,
      newValue: {
        status: row.status,
        assignedPmId: row.assignedPmId,
        scheduledDate: row.scheduledDate,
        scheduledEndDate: row.scheduledEndDate,
      },
    });
    await uow.audit.append({ ...about, entryType: AUDIT_TYPES.jobCreatedAtSite, newValue: { siteId: row.siteId } });
    await uow.events.record({
      eventType: EVENT_TYPES.jobCreated,
      sourceObjectType: about.sourceObjectType,
      sourceObjectId: row.jobId,
      jobId: row.jobId,
      payload: {
        jobId: row.jobId,
        siteId: row.siteId,
        clientId: row.clientId,
        assignedPmId: row.assignedPmId,
        scheduledDate: row.scheduledDate,
      },
    });
    return { job: await jobView(deps, uow, row), created: true };
  });
}

/** The job as it now is, after a write. */
const written = async (deps: OperationalDependencies, uow: UnitOfWork, actor: Actor, jobId: JobId) =>
  jobView(deps, uow, await readJob(deps, uow, actor.scope, jobId));

export async function updateJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  const fields = fieldsOf(updateJobBody, input);
  const title = fields.title === undefined ? undefined : new JobTitle(fields.title);
  const description =
    fields.description === undefined
      ? undefined
      : fields.description === null
        ? null
        : new JobDescription(fields.description);
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    const change: JobChange = {
      ...(title !== undefined && title.value !== job.title ? { title } : {}),
      ...(description !== undefined && (description?.value ?? null) !== job.description ? { description } : {}),
    };
    const { changed } = planDetailsChange(
      actor.role,
      job.status,
      job,
      {
        ...(title === undefined ? {} : { title: title.value }),
        ...(description === undefined ? {} : { description: description?.value ?? null }),
      },
    );
    if (!changed) return jobView(deps, uow, job);
    await deps.jobs.updateJob(uow, actor.scope, jobId, change);
    await uow.audit.append({
      ...entityOf(job),
      entryType: AUDIT_TYPES.jobUpdated,
      newValue: { changedFields: Object.keys(change) },
    });
    return written(deps, uow, actor, jobId);
  });
}

/** The crew, locked in ascending order (§4.10). Call after the job's lock. */
async function lockedCrew(deps: OperationalDependencies, uow: UnitOfWork, actor: Actor, jobId: JobId) {
  const workerIds = await crewOf(deps, uow, actor.scope, jobId);
  for (const workerId of workerIds) {
    if (!(await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update"))) throw new NotFoundError();
  }
  return workerIds;
}

export async function changeJobDates(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  const fields = fieldsOf(jobDatesBody, input);
  const dates = parseJobDates(fields.scheduledDate, fields.scheduledEndDate);
  const named = namedPairs(fields.overrideConflicts);
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    if (!planDateChange(actor.role, job.status, datesOf(job), dates).changed) return jobView(deps, uow, job);
    const workerIds = await lockedCrew(deps, uow, actor, jobId);
    const clashes = await overriddenClashes(deps, uow, actor.scope, { jobId, dates }, workerIds, named);
    await deps.jobs.updateJob(uow, actor.scope, jobId, { dates });
    await uow.audit.append({
      ...entityOf(job),
      entryType: AUDIT_TYPES.jobScheduleUpdated,
      previousValue: { scheduledDate: job.scheduledDate, scheduledEndDate: job.scheduledEndDate },
      newValue: { scheduledDate: dates.start, scheduledEndDate: dates.end, workerIds },
    });
    await recordOverride(uow, job, clashes);
    return written(deps, uow, actor, jobId);
  });
}

/** A change of status and its one audit entry. */
async function moveJob(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  job: JobViewRecord,
  change: JobStatusChange,
  entryType: string,
  more: { readonly [key: string]: string | readonly string[] | null } = {},
): Promise<void> {
  await deps.jobs.setJobStatus(uow, actor.scope, job.jobId, change);
  await uow.audit.append({
    ...entityOf(job),
    entryType,
    previousValue: { status: job.status },
    newValue: { status: change.status, ...more },
  });
}

export async function scheduleJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    const workerIds = await crewOf(deps, uow, actor.scope, jobId);
    if (!planSchedule(actor.role, job.status, workerIds.length).changed) return jobView(deps, uow, job);
    await moveJob(deps, uow, actor, job, { status: "scheduled" }, AUDIT_TYPES.jobScheduled, {
      scheduledDate: job.scheduledDate,
      scheduledEndDate: job.scheduledEndDate,
      workerIds,
    });
    return written(deps, uow, actor, jobId);
  });
}

export async function declarePendingClosure(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    if (!planPendingClosure(actor.role, job.status, await shiftInProgress()).changed) {
      return jobView(deps, uow, job);
    }
    await deps.jobs.setJobStatus(uow, actor.scope, jobId, { status: "pending_closure" });
    const after = await readJob(deps, uow, actor.scope, jobId);
    const completedAt = after.completedAt!.toISOString();
    await uow.audit.append({
      ...entityOf(job),
      entryType: AUDIT_TYPES.jobPendingClosure,
      previousValue: { status: job.status },
      newValue: { status: after.status, completedAt },
    });
    await uow.events.record({
      eventType: EVENT_TYPES.jobPendingClosure,
      sourceObjectType: "Job",
      sourceObjectId: jobId,
      jobId,
      payload: { jobId, completedAt },
    });
    return jobView(deps, uow, after);
  });
}

export async function reopenJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  const named = namedPairs(fieldsOf(reopenBody, input ?? {}).overrideConflicts);
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    if (!planReopen(actor.role, job.status).changed) return jobView(deps, uow, job);
    const workerIds = await lockedCrew(deps, uow, actor, jobId);
    const clashes = await overriddenClashes(
      deps,
      uow,
      actor.scope,
      { jobId, dates: datesOf(job) },
      workerIds,
      named,
    );
    await moveJob(deps, uow, actor, job, { status: "active" }, AUDIT_TYPES.jobReopened);
    await recordOverride(uow, job, clashes);
    return written(deps, uow, actor, jobId);
  });
}

export async function cancelJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  const fields = fieldsOf(cancelJobBody, input ?? {});
  const reason = fields.reason == null ? null : new CancellationReason(fields.reason);
  const acknowledgedLosses = (fields.acknowledgedLosses ?? []).map(
    (raw) => parseUserId("acknowledgedLosses", raw) as string,
  );
  return command(deps, context, MANAGERS, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    const changed = await cancelLockedJob(deps, uow, actor, job, { reason, acknowledgedLosses });
    return changed ? written(deps, uow, actor, jobId) : jobView(deps, uow, job);
  });
}

export async function changeJobPm(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<JobView> {
  const actor = actorWith(context, CEO_ONLY);
  const jobId = parseJobId(id);
  const assignedPmId = parseUserId("assignedPmId", fieldsOf(jobPmBody, input).assignedPmId);
  return command(deps, context, CEO_ONLY, async (uow) => {
    const job = await lockedJob(deps, uow, actor, jobId);
    // The PM already named is not asked about (§4.12).
    if (assignedPmId === job.assignedPmId) return jobView(deps, uow, job);
    const manager = await deps.users.getUserContext(uow, assignedPmId);
    planManagerChange(
      actor.role,
      job.status,
      job.assignedPmId,
      assignedPmId,
      manager === null || isEligibleManager(manager),
    );
    if (manager === null) throw new NotFoundError();
    await deps.jobs.updateJob(uow, actor.scope, jobId, { assignedPmId });
    await uow.audit.append({
      ...entityOf(job),
      entryType: AUDIT_TYPES.jobPmReassigned,
      previousValue: { assignedPmId: job.assignedPmId },
      newValue: { assignedPmId },
    });
    return written(deps, uow, actor, jobId);
  });
}

export async function getJob(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<JobView> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  return deps.run(context, async (uow) => jobView(deps, uow, await readJob(deps, uow, actor.scope, jobId)));
}

export async function listJobs(
  deps: OperationalDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<JobView>> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(jobListQuery, query);
  if (fields.managerUnavailable !== undefined && actor.role !== "ceo") throw new ForbiddenError();
  const filter: JobFilter = {
    status: fields.status === undefined ? undefined : parseJobStatus(fields.status),
    clientId: fields.clientId === undefined ? undefined : parseClientId(fields.clientId),
    siteId: fields.siteId === undefined ? undefined : parseSiteId(fields.siteId),
    assignedPmId:
      fields.assignedPmId === undefined ? undefined : parseUserId("assignedPmId", fields.assignedPmId),
  };
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : decodeCursor(cursor, jobCursor);
  return deps.run(context, async (uow) => {
    let unavailablePmIds: UserId[] | undefined;
    if (fields.managerUnavailable === "true") {
      // §5.7: named PMs who are not active, or are no longer a PM or CEO.
      const named = await deps.jobs.listJobPmIds(uow, actor.scope);
      const contexts = await userContexts(deps.users, uow, named);
      unavailablePmIds = named.filter((userId) => {
        const user = contexts.get(userId);
        return user === undefined || user.status !== "active" || (user.role !== "pm" && user.role !== "ceo");
      });
    }
    const rows = await deps.jobs.listJobs(uow, actor.scope, { ...filter, unavailablePmIds }, after, limit + 1);
    const page = buildPage(rows, limit, ({ scheduledDate, jobId }) => ({ scheduledDate, jobId }));
    return { data: await jobViews(deps, uow, page.data), pagination: page.pagination };
  });
}
