import type { Request, Router } from "express";
import { z } from "zod";
import { ValidationError, type ModuleDeps } from "../../../platform";
import { SENT_LIST_MAX, UNFINISHED_KINDS, type ClosureUseCases } from "../application/closure";
import { closingOutcome, closurePreview } from "./closure-responses";
import { handle } from "./errors";
import { pathId } from "./review-router";
import { sendOne } from "./responses";
import { noQuery, optionalBody, routerFor } from "./router";

// The CEO's preview of closing a job, and closing it (§6.2).

const uuid = z.string().uuid().transform((id) => id.toLowerCase());
/** The length is checked before any item is read. */
const acknowledgedList = z
  .array(z.unknown())
  .max(SENT_LIST_MAX)
  .pipe(z.array(z.strictObject({ kind: z.enum(UNFINISHED_KINDS), id: uuid })));
// The notes' rule is the use case's, which checks it before any lock.
const closingBody = z.strictObject({ notes: z.unknown(), acknowledged: acknowledgedList.default([]) });

function closingInput(body: unknown) {
  const parsed = closingBody.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.code === "unrecognized_keys" ? "body" : String(issue.path[0] ?? "body");
    details[field] = ["This is not valid."];
  }
  throw new ValidationError(undefined, details);
}

export function createClosureRouter(deps: ModuleDeps, closure: ClosureUseCases): Router {
  const { router, ceoOnly } = routerFor(deps);

  router.get(
    "/jobs/:jobId/closure",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      sendOne(res, closurePreview, await closure.preview(deps.contextOf(req), pathId(req, "jobId")));
    }),
  );

  router.post(
    "/jobs/:jobId/closure",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      const id = pathId(req, "jobId");
      const { notes, acknowledged } = closingInput(optionalBody(req));
      sendOne(res, closingOutcome, await closure.confirm(deps.contextOf(req), id, { notes, acknowledged }));
    }),
  );

  return router;
}
