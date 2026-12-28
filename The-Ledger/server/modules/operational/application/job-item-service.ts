import { z } from "zod";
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
import { mayChangeJob } from "../domain/access-policy";
import { parseCalendarDate, type CalendarDate } from "../domain/calendar-date";
import { AUDIT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { isOpenJob } from "../domain/job";
import { parseJobId, type JobId } from "../domain/job-ids";
import {
  JOB_ITEMS,
  JobItemDescription,
  JobItemTitle,
  parseJobItemId,
  parseJobItemStatus,
  type JobItemDate,
  type JobItemDates,
  type JobItemId,
  type JobItemKind,
  type JobItemRecord,
  type JobItemRepository,
  type JobItemStatus,
} from "../domain/job-items";
import type { JobViewRecord } from "../domain/job-records";
import { actorWith, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf, pageQuery } from "./inputs";
import { JOB_ITEM_BODIES } from "./job-item-inputs";
import { entityOf, readJob } from "./job-common";

// UC3-34 to 39 and Q3-14 (§5.6): one set of use cases for milestones and for deliverables. The CEO
// or the job's PM writes, while the job is open; every CEO and PM reads. No worker reaches them, and
// neither holds anything about money.

type EntryValues = Record<string, string | boolean | null | string[]>;

/** §6.3: `Milestone` or `Deliverable`, by the list's own id and dates. */
export type JobItemView<K extends JobItemKind = JobItemKind> = Readonly<
  Record<(typeof JOB_ITEMS)[K]["idField"], string>
> &
  JobItemDates<K> & {
    readonly jobId: string;
    readonly title: string;
    readonly description: string | null;
    readonly status: JobItemStatus<K>;
    readonly removedAt: Date | null;
  };

export function createJobItemUseCases<K extends JobItemKind>(deps: OperationalDependencies, kind: K) {
  const { idField } = JOB_ITEMS[kind];
  const dateFields = JOB_ITEMS[kind].dates as readonly JobItemDate<K>[];
  const repositories: { readonly [P in JobItemKind]: () => JobItemRepository<UnitOfWork, P> } = {
    milestone: () => deps.milestones,
    deliverable: () => deps.deliverables,
  };
  const items: () => JobItemRepository<UnitOfWork, K> = repositories[kind];
  const entryType = kind === "milestone" ? AUDIT_TYPES.jobMilestoneChanged : AUDIT_TYPES.jobDeliverableChanged;

  const viewOf = (item: JobItemRecord<K>) =>
    ({
      [idField]: item.itemId,
      jobId: item.jobId,
      title: item.title,
      description: item.description,
      status: item.status,
      ...item.dates,
      removedAt: item.removedAt,
    }) as unknown as JobItemView<K>;

  /** The dates the caller sent, each a day or `null`. */
  function datesIn(
    fields: Readonly<Partial<Record<JobItemDate<K>, string | null | undefined>>>,
  ): Partial<JobItemDates<K>> {
    const sent: Partial<Record<JobItemDate<K>, CalendarDate | null>> = {};
    for (const field of dateFields) {
      const raw = fields[field];
      if (raw !== undefined) sent[field] = raw === null ? null : parseCalendarDate(field, raw);
    }
    return sent;
  }

  /** An entry names the item and holds its status and dates, never its text (§8). */
  function record(
    uow: UnitOfWork,
    job: JobViewRecord,
    previous: EntryValues | null,
    next: EntryValues,
  ) {
    return uow.audit.append({
      ...entityOf(job),
      entryType,
      ...(previous === null ? {} : { previousValue: previous }),
      newValue: next,
    });
  }

  const openJob = (job: JobViewRecord) => {
    if (!isOpenJob(job.status)) throw new RefusedError("JOB_NOT_OPEN");
  };

  /** For a child (§5): the job `S`, the row `NKU`; then the job, the right on it, the item under it. */
  async function lockedItem(uow: UnitOfWork, actor: Actor, jobId: JobId, itemId: JobItemId) {
    const jobLocked = await deps.jobs.lockJob(uow, jobId, "share");
    const item = await items().lock(uow, actor.scope, itemId);
    if (!jobLocked) throw new NotFoundError();
    const job = await readJob(deps, uow, actor.scope, jobId);
    if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
    if (item === null || item.jobId !== jobId) throw new NotFoundError();
    return { job, item };
  }

  const position = z
    .strictObject({ [idField]: z.string() })
    .transform((cursor) => parseJobItemId("cursor", cursor[idField]));

  return Object.freeze({
    async list(
      context: ExecutionContext,
      id: unknown,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<JobItemView<K>>> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      fieldsOf(pageQuery, query);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, position);
      return deps.run(context, async (uow) => {
        await readJob(deps, uow, actor.scope, jobId);
        const rows = await items().list(uow, actor.scope, jobId, after, limit + 1);
        const page = buildPage(rows, limit, (row) => ({ [idField]: row.itemId }));
        return { data: page.data.map(viewOf), pagination: page.pagination };
      });
    },

    /** A caller-made id (§4.11): the same creator and job is a repeat. */
    async create(
      context: ExecutionContext,
      id: unknown,
      input: unknown,
    ): Promise<{ readonly item: JobItemView<K>; readonly created: boolean }> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const fields = fieldsOf(JOB_ITEM_BODIES[kind].create, input);
      const sent = {
        itemId: parseJobItemId(idField, fields.itemId),
        jobId,
        createdBy: actor.userId,
        title: new JobItemTitle(fields.title),
        description: fields.description == null ? null : new JobItemDescription(fields.description),
        status: parseJobItemStatus(kind, fields.status),
        // A date not sent is empty.
        dates: {
          ...(Object.fromEntries(dateFields.map((field) => [field, null])) as JobItemDates<K>),
          ...datesIn(fields.dates),
        },
      };
      return command(deps, context, MANAGERS, async (uow) => {
        const jobLocked = await deps.jobs.lockJob(uow, jobId, "share");
        const find = () => items().find(uow, actor.scope, sent.itemId);
        const repeat = (found: JobItemRecord<K>) => {
          if (found.createdBy !== actor.userId || found.jobId !== jobId) throw new RefusedError("ID_IN_USE");
          return { item: viewOf(found), created: false };
        };
        const existing = await find();
        // A repeat comes before what may be asked of the job (§4.11). A job that was not there holds
        // no item, so an id in use is told before the 404.
        if (existing !== null) return repeat(existing);
        if (!jobLocked) throw new NotFoundError();

        const job = await readJob(deps, uow, actor.scope, jobId);
        if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
        openJob(job);
        const inserted = await items().insert(uow, sent);
        const row = await find();
        if (row === null) throw new Error("The item just written cannot be read");
        if (!inserted) return repeat(row);
        await record(uow, job, null, { [idField]: row.itemId, status: row.status, ...row.dates });
        return { item: viewOf(row), created: true };
      });
    },

    async update(context: ExecutionContext, id: unknown, child: unknown, input: unknown): Promise<JobItemView<K>> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const itemId = parseJobItemId(idField, child);
      const fields = fieldsOf(JOB_ITEM_BODIES[kind].update, input);
      const asked = {
        title: fields.title === undefined ? undefined : new JobItemTitle(fields.title),
        description:
          fields.description === undefined
            ? undefined
            : fields.description === null
              ? null
              : new JobItemDescription(fields.description),
        status: fields.status === undefined ? undefined : parseJobItemStatus(kind, fields.status),
        dates: datesIn(fields.dates),
      };
      return command(deps, context, MANAGERS, async (uow) => {
        const { job, item } = await lockedItem(uow, actor, jobId, itemId);
        const title = asked.title?.value === item.title ? undefined : asked.title;
        const description =
          asked.description === undefined || (asked.description?.value ?? null) === item.description
            ? undefined
            : asked.description;
        const status = asked.status === item.status ? undefined : asked.status;
        const changedDates = dateFields.filter(
          (field) => asked.dates[field] !== undefined && asked.dates[field] !== item.dates[field],
        );
        const changedFields = [
          ...(title === undefined ? [] : ["title"]),
          ...(description === undefined ? [] : ["description"]),
          ...(status === undefined ? [] : ["status"]),
          ...changedDates,
        ];
        // What the item already holds is left as it is, whatever the job's state (§5).
        if (changedFields.length === 0) return viewOf(item);
        openJob(job);
        if (item.removedAt !== null) throw new RefusedError("INVALID_TRANSITION");
        const dates = Object.fromEntries(changedDates.map((field) => [field, asked.dates[field]])) as Partial<JobItemDates<K>>;
        const row = await items().update(uow, actor.scope, itemId, { title, description, status, dates });
        const statusAndDates = (of: JobItemRecord<K>) => ({
          status: of.status,
          ...Object.fromEntries(changedDates.map((field) => [field, of.dates[field]])),
        });
        await record(uow, job, statusAndDates(item), {
          [idField]: itemId,
          ...statusAndDates(row),
          changedFields,
        });
        return viewOf(row);
      });
    },

    /** Kept, and marked once; a removed item answers as it is. */
    async remove(context: ExecutionContext, id: unknown, child: unknown): Promise<JobItemView<K>> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const itemId = parseJobItemId(idField, child);
      return command(deps, context, MANAGERS, async (uow) => {
        const { job, item } = await lockedItem(uow, actor, jobId, itemId);
        if (item.removedAt !== null) return viewOf(item);
        openJob(job);
        const row = await items().remove(uow, actor.scope, itemId, actor.userId);
        await record(uow, job, null, { [idField]: itemId, removed: true });
        return viewOf(row);
      });
    },
  });
}

export type JobItemUseCases<K extends JobItemKind> = ReturnType<typeof createJobItemUseCases<K>>;
