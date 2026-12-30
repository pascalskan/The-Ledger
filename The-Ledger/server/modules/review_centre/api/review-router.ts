import type { Response, Router } from "express";
import { z } from "zod";
import {
  buildPage,
  decodeCursor,
 
  parsePageQuery,
  ValidationError,
  type ModuleDeps,
} from "../../../platform";
import type { ApprovalCommands } from "../application/approval";
import { directCostRoles, type DirectCosts } from "../application/add-direct-cost";
import { RefusedError } from "../application/refusals";
import type { ItemCorrections } from "../application/item-correction";
import type { ReviewCommands } from "../application/review-commands";
import {
  SUBMISSION_STATUSES,
  SUBMISSION_TYPES,
  type ListFilters,
  type Placed,
  type ReviewReads,
  type SubmissionType,
} from "../application/review-reads";
import { handle } from "./errors";
import { approvalSchema, directCostDetail, download, detailSchema, historyItem, itemCorrection, limitNotice, queueItem } from "./review-responses";
import { sendOne } from "./responses";
import { noBody, noQuery, routerFor, pathId, uuid } from "./router";

// The managers' routes for review, history and closure (§6.2).

export interface ReviewUseCases {
  readonly reads: ReviewReads;
  readonly commands: ReviewCommands;
  readonly approval: ApprovalCommands;
  readonly corrections: ItemCorrections;
  readonly directCosts: DirectCosts;
}

/** A type's place in the paths. */
const PATHS: Readonly<Record<string, SubmissionType>> = {
  timesheets: "timesheet",
  reports: "report",
  expenses: "expense",
};

const listQuery = {
  limit: z.unknown(),
  cursor: z.unknown(),
  type: z.enum(SUBMISSION_TYPES).optional(),
  jobId: uuid.optional(),
  submitterId: uuid.optional(),
};
export const queueQuery = z.strictObject(listQuery);
const historyQuery = z.strictObject({
  ...listQuery,
  status: z.enum([...SUBMISSION_STATUSES, "decided"]).optional(),
});
/** A time to the microsecond that is a real one: PostgreSQL would refuse any other, as a fault of ours. */
const microsecondText = z
  .string()
  .regex(/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/)
  .refine((at) => {
    const toTheMillisecond = `${at.slice(0, 23)}Z`;
    const time = Date.parse(toTheMillisecond);
    return !Number.isNaN(time) && new Date(time).toISOString() === toTheMillisecond;
  });
const cursorKey = z.strictObject({ at: microsecondText, id: z.string().uuid() });
const rejectBody = z.strictObject({ reason: z.unknown() });

export function parsed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const key = issue.code === "unrecognized_keys" ? issue.keys[0]! : String(issue.path[0] ?? "body");
      details[key] = ["This is not valid."];
    }
    throw new ValidationError(undefined, details);
  }
  return result.data;
}

/** The filters and place of a list, from a query already checked. */
export function filtersOf(
  query: Readonly<Record<string, unknown>>,
  { type, jobId, submitterId }: { type?: SubmissionType; jobId?: string; submitterId?: string },
): ListFilters {
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : decodeCursor(cursor, cursorKey);
  return {
    type: type ?? null,
    jobId: jobId ?? null,
    submitterId: submitterId ?? null,
    after: after === null ? null : { position: after.at, id: after.id },
    limit,
  };
}

/** One page of the rows read, one more than it having been asked for. */
export function pageOf<Item>(rows: readonly Placed<Item>[], limit: number) {
  const page = buildPage(rows, limit, ({ key }) => ({ at: key.position, id: key.id }));
  return { data: page.data.map((row) => row.item), pagination: page.pagination };
}

export function createReviewRouter(deps: ModuleDeps, { reads, commands, approval, corrections, directCosts }: ReviewUseCases): Router {
  const { router, allow, managers } = routerFor(deps);

  router.post(
    "/direct-costs",
    allow(...directCostRoles()),
    noQuery,
    handle(async (req, res) => {
      const added = await directCosts.add(deps.contextOf(req), req.body);
      // Over a limit: thrown after the unit committed its notice (§4.15).
      if (added.kind === "limited") throw new RefusedError("SUBMISSION_LIMIT_REACHED", added.details);
      sendOne(res, directCostDetail, added.view, added.created ? 201 : 200);
    }),
  );

  router.get(
    "/queue",
    managers,
    handle(async (req, res) => {
      const filters = filtersOf(req.query, parsed(queueQuery, req.query));
      const { items, approvalAvailable, limitNotices } = await reads.queue(deps.contextOf(req), filters);
      sendList(res, queueItem, pageOf(items, filters.limit), {
        approvalAvailable,
        ...(limitNotices === undefined ? {} : { limitNotices: limitNotices.map((notice) => shaped(limitNotice, notice)) }),
      });
    }),
  );

  router.get(
    "/submissions",
    managers,
    handle(async (req, res) => {
      const query = parsed(historyQuery, req.query);
      const filters = filtersOf(req.query, query);
      const rows = await reads.history(deps.contextOf(req), query.status ?? null, filters);
      sendList(res, historyItem, pageOf(rows, filters.limit), {});
    }),
  );

  for (const [path, type] of Object.entries(PATHS)) {
    router.get(
      `/${path}/:submissionId`,
      managers,
      noQuery,
      handle(async (req, res) => {
        const detail = await reads.detail(deps.contextOf(req), type, pathId(req, "submissionId"));
        sendOne(res, detailSchema(detail), detail);
      }),
    );
    router.post(
      `/${path}/:submissionId/open`,
      managers,
      noQuery,
      handle(async (req, res) => {
        noBody(req);
        const detail = await commands.open(deps.contextOf(req), type, pathId(req, "submissionId"));
        sendOne(res, detailSchema(detail), detail);
      }),
    );
    router.post(
      `/${path}/:submissionId/approve`,
      managers,
      noQuery,
      handle(async (req, res) => {
        const id = pathId(req, "submissionId");
        const detail = await approval.approve(deps.contextOf(req), type, id, req.body);
        sendOne(res, approvalSchema(detail), detail);
      }),
    );
    router.post(
      `/${path}/:submissionId/reject`,
      managers,
      noQuery,
      handle(async (req, res) => {
        const id = pathId(req, "submissionId");
        const { reason } = parsed(rejectBody, req.body);
        const detail = await commands.reject(deps.contextOf(req), type, id, reason);
        sendOne(res, detailSchema(detail), detail);
      }),
    );
  }

  router.post(
    "/submissions/:submissionId/corrections",
    managers,
    noQuery,
    handle(async (req, res) => {
      const id = pathId(req, "submissionId");
      const { created, correction } = await corrections.correct(deps.contextOf(req), id, req.body);
      sendOne(res, itemCorrection, correction, created ? 201 : 200);
    }),
  );

  router.get(
    "/files/:fileId",
    managers,
    noQuery,
    handle(async (req, res) => {
      sendOne(res, download, await reads.download(deps.contextOf(req), pathId(req, "fileId")));
    }),
  );

  return router;
}

/** A body that does not fit its schema is a fault of ours, so a `500`. */
export function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error("A response does not fit its schema");
  return result.data;
}

/** A page with what a list says beside its rows, each row passing its schema. */
export function sendList(
  res: Response,
  schema: z.ZodTypeAny,
  page: { readonly data: readonly unknown[]; readonly pagination: object },
  beside: Readonly<Record<string, unknown>>,
): void {
  const data = page.data.map((item) => shaped(schema, item));
  res.json({ data, pagination: page.pagination, ...beside });
}
