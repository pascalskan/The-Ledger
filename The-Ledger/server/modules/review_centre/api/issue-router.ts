import type { Router } from "express";
import { z } from "zod";
import type { ModuleDeps } from "../../../platform";
import type { ReviewDependencies } from "../application/context";
import { createIssueService } from "../application/issue-service";
import { handle } from "./errors";
import { fileRef, maybe, personRef, sendOne, sendPage, text, time } from "./responses";
import { noBody, noQuery, optionalBody, routerFor } from "./router";

// The managers' routes under `/issues` (§6.2).

const stamp = { at: time.nullable(), by: personRef.nullable() };

const issueView = z.strictObject({
  issueId: text,
  job: z.strictObject({ jobId: text, title: text }),
  siteId: text,
  reporter: personRef,
  issueType: text,
  severity: text,
  title: text,
  description: text,
  costRequest: z.boolean(),
  status: text,
  createdAt: time,
  capturedAt: time.nullable(),
  offlineQueued: z.boolean(),
  assignmentRemovedAt: time.nullable(),
  acknowledgedAt: stamp.at,
  acknowledgedBy: stamp.by,
  inProgressAt: stamp.at,
  inProgressBy: stamp.by,
  resolvedAt: stamp.at,
  resolvedBy: stamp.by,
  closedAt: stamp.at,
  closedBy: stamp.by,
  resolutionNote: maybe,
  closeReason: maybe,
  photos: z.array(fileRef),
  expenseSubmissionIds: z.array(text),
  flags: z.array(z.strictObject({ code: text })),
});

export function createIssueRouter(deps: ModuleDeps, shared: ReviewDependencies): Router {
  const { router, managers } = routerFor(deps);
  const issues = createIssueService(shared);

  router.get(
    "/issues",
    managers,
    handle(async (req, res) => {
      sendPage(res, issueView, await issues.list(deps.contextOf(req), req.query));
    }),
  );
  router.get(
    "/issues/:issueId",
    managers,
    noQuery,
    handle(async (req, res) => {
      sendOne(res, issueView, await issues.get(deps.contextOf(req), req.params.issueId));
    }),
  );
  for (const step of ["acknowledge", "start"] as const) {
    router.post(
      `/issues/:issueId/${step}`,
      managers,
      noQuery,
      handle(async (req, res) => {
        noBody(req);
        sendOne(res, issueView, await issues[step](deps.contextOf(req), req.params.issueId));
      }),
    );
  }
  for (const step of ["resolve", "close"] as const) {
    router.post(
      `/issues/:issueId/${step}`,
      managers,
      noQuery,
      handle(async (req, res) => {
        sendOne(res, issueView, await issues[step](deps.contextOf(req), req.params.issueId, optionalBody(req)));
      }),
    );
  }
  return router;
}
