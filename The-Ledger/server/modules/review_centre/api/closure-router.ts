import type { Request, Router } from "express";
import { z } from "zod";
import { NotFoundError, ValidationError, type ModuleDeps } from "../../../platform";
import { SENT_LIST_MAX, UNFINISHED_KINDS, type ClosureUseCases } from "../application/closure";
import { closingOutcome, closurePreview } from "./closure-responses";
import { handle } from "./errors";
import { sendOne } from "./responses";
import { noQuery, optionalBody, routerFor } from "./router";

// The CEO's preview of closing a job, and closing it (§6.2).

const uuid = z.string().uuid().transform((id) => id.toLowerCase());
// The notes' rule is the use case's, which checks it before any lock.
const closingBody = z.strictObject({
  notes: z.unknown(),
  acknowledged: z
    .array(z.strictObject({ kind: z.enum(UNFINISHED_KINDS), id: uuid }))
    .max(SENT_LIST_MAX)
    .default([]),
});

function jobId(req: Request): string {
  const parsed = uuid.safeParse(req.params.jobId);
  if (!parsed.success) throw new NotFoundError();
  return parsed.data;
}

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
      sendOne(res, closurePreview, await closure.preview(deps.contextOf(req), jobId(req)));
    }),
  );

  router.post(
    "/jobs/:jobId/closure",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      const id = jobId(req);
      const { notes, acknowledged } = closingInput(optionalBody(req));
      sendOne(res, closingOutcome, await closure.confirm(deps.contextOf(req), id, { notes, acknowledged }));
    }),
  );

  return router;
}
