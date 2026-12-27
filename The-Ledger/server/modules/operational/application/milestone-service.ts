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
  type JobItemStatus,
} from "../domain/job-items";
import type { JobViewRecord } from "../domain/job-records";
import { actorWith, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { fieldsOf, pageQuery } from "./inputs";
import { entityOf, readJob } from "./job-common";

// UC3-34 to 39 and Q3-14 (§5.6): one set of use cases for milestones and for deliverables. The CEO
// or the job's PM writes, while the job is open; every CEO and PM reads. No worker reaches them, and
// neither holds anything about money.

const text = z.string();
const optionalText = text.nullish();

const common = { title: text, description: optionalText, status: text };
const change = { title: text.optional(), description: optionalText, status: text.optional() };

const BODIES = {
  milestone: {
    create: z.strictObject({ milestoneId: text, ...common, targetDate: optionalText, completedDate: optionalText }),
    update: z.strictObject({ ...change, targetDate: optionalText, completedDate: optionalText }),
  },
  deliverable: {
    create: z.strictObject({ deliverableId: text, ...common, issuedDate: optionalText }),
    update: z.strictObject({ ...change, issuedDate: optionalText }),
  },
} as const;

type EntryValues = Record<string, string | boolean | null | string[]>;

type Fields = Readonly<Record<string, string | null | undefined>>;

/** §6.3: `Milestone` or `Deliverable`, by the list's own id and dates. */
export type JobItemView = Readonly<Record<string, unknown>> & {
  readonly jobId: string;
  readonly title: string;
  readonly status: JobItemStatus;
  readonly removedAt: Date | null;
};

export function createJobItemUseCases(deps: OperationalDependencies, kind: JobItemKind) {
  const { idField, dates: dateFields } = JOB_ITEMS[kind];
  const items = () => (kind === "milestone" ? deps.milestones : deps.deliverables);
  const entryType = kind === "milestone" ? AUDIT_TYPES.jobMilestoneChanged : AUDIT_TYPES.jobDeliverableChanged;

  const viewOf = (item: JobItemRecord): JobItemView => ({
    [idField]: item.itemId,
    jobId: item.jobId,
    title: item.title,
    description: item.description,
    status: item.status,
    ...item.dates,
    removedAt: item.removedAt,
  });

  async function itemOf(uow: UnitOfWork, actor: Actor, itemId: JobItemId): Promise<JobItemRecord> {
    const item = await items().find(uow, actor.scope, itemId);
    if (item === null) throw new NotFoundError();
    return item;
  }

  /** The dates the caller sent, each a day or `null`. */
  function datesIn(fields: Fields): JobItemDates {
    const sent: Partial<Record<JobItemDate, CalendarDate | null>> = {};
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
    const itemLocked = await items().lock(uow, itemId);
    if (!jobLocked) throw new NotFoundError();
    const job = await readJob(deps, uow, actor.scope, jobId);
    if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
    if (!itemLocked) throw new NotFoundError();
    const item = await itemOf(uow, actor, itemId);
    if (item.jobId !== jobId) throw new NotFoundError();
    return { job, item };
  }

  const position = z
    .strictObject({ [idField]: text })
    .transform((cursor) => parseJobItemId("cursor", cursor[idField]));

  return Object.freeze({
    async list(
      context: ExecutionContext,
      id: unknown,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<JobItemView>> {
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
    ): Promise<{ readonly item: JobItemView; readonly created: boolean }> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const fields = fieldsOf(BODIES[kind].create, input) as Fields;
      const sent = {
        itemId: parseJobItemId(idField, fields[idField]),
        jobId,
        createdBy: actor.userId,
        title: new JobItemTitle(fields.title),
        description: fields.description == null ? null : new JobItemDescription(fields.description),
        status: parseJobItemStatus(kind, fields.status),
        dates: datesIn(fields),
      };
      return command(deps, context, MANAGERS, async (uow) => {
        const jobLocked = await deps.jobs.lockJob(uow, jobId, "share");
        const find = () => items().find(uow, actor.scope, sent.itemId);
        const repeat = (found: JobItemRecord) => {
          if (found.createdBy !== actor.userId || found.jobId !== jobId) throw new RefusedError("ID_IN_USE");
          return { item: viewOf(found), created: false };
        };
        const existing = await find();
        // An id used for something else is told first (§4.11); then a job that was not there to lock.
        const answer = existing === null ? null : repeat(existing);
        if (!jobLocked) throw new NotFoundError();
        if (answer !== null) return answer;

        const job = await readJob(deps, uow, actor.scope, jobId);
        if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
        openJob(job);
        const inserted = await items().insert(uow, sent);
        const row = await itemOf(uow, actor, sent.itemId);
        if (!inserted) return repeat(row);
        await record(uow, job, null, { [idField]: row.itemId, status: row.status, ...row.dates });
        return { item: viewOf(row), created: true };
      });
    },

    async update(context: ExecutionContext, id: unknown, child: unknown, input: unknown): Promise<JobItemView> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const itemId = parseJobItemId(idField, child);
      const fields = fieldsOf(BODIES[kind].update, input) as Fields;
      const asked = {
        title: fields.title === undefined ? undefined : new JobItemTitle(fields.title),
        description:
          fields.description === undefined
            ? undefined
            : fields.description === null
              ? null
              : new JobItemDescription(fields.description),
        status: fields.status === undefined ? undefined : parseJobItemStatus(kind, fields.status),
        dates: datesIn(fields),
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
        const dates = Object.fromEntries(changedDates.map((field) => [field, asked.dates[field]]));
        await items().update(uow, actor.scope, itemId, { title, description, status, dates });
        const row = await itemOf(uow, actor, itemId);
        const statusAndDates = (of: JobItemRecord) => ({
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
    async remove(context: ExecutionContext, id: unknown, child: unknown): Promise<JobItemView> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const itemId = parseJobItemId(idField, child);
      return command(deps, context, MANAGERS, async (uow) => {
        const { job, item } = await lockedItem(uow, actor, jobId, itemId);
        if (item.removedAt !== null) return viewOf(item);
        openJob(job);
        await items().remove(uow, actor.scope, itemId, actor.userId);
        await record(uow, job, null, { [idField]: itemId, removed: true });
        return viewOf(await itemOf(uow, actor, itemId));
      });
    },
  });
}

export type JobItemUseCases = ReturnType<typeof createJobItemUseCases>;
