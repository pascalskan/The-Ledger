import type { Request, Response, Router } from "express";
import type { z } from "zod";
import type { ExecutionContext, ModuleDeps } from "../../../platform";
import type { ReviewDependencies } from "../application/context";
import type { IntakeResult } from "../application/intake-common";
import { getMyIssue, getMySubmission, listMyIssues, listMySubmissions } from "../application/my-items";
import { RefusedError } from "../application/refusals";
import { submitExpense } from "../application/submit-expense";
import { submitIssue } from "../application/submit-issue";
import { submitReport } from "../application/submit-report";
import { withdrawSubmission } from "../application/withdraw-submission";
import { handle } from "./errors";
import { myIssue, mySubmission } from "./my-responses";
import { sendOne, sendPage } from "./responses";
import { noBody, noQuery, routerFor } from "./router";

// The submitter's own routes, under `/me` (§6.1): the signed-in person only, whatever their role.

export function createSubmitterRouter(
  deps: ModuleDeps,
  shared: ReviewDependencies,
  submitTimesheet: (context: ExecutionContext, body: unknown) => Promise<IntakeResult<unknown>>,
): Router {
  const { router, anyone } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);

  function intake<View>(
    path: string,
    schema: z.ZodTypeAny,
    submit: (shared: ReviewDependencies, context: ExecutionContext, body: unknown) => Promise<IntakeResult<View>>,
  ) {
    router.post(
      path,
      anyone,
      noQuery,
      handle(async (req: Request, res: Response) => {
        const result = await submit(shared, context(req), req.body);
        // Thrown here, after the commit, so the notice of a limit is kept (§4.15).
        if (result.kind === "limited") throw new RefusedError("SUBMISSION_LIMIT_REACHED", result.details);
        sendOne(res, schema, result.view, result.created ? 201 : 200);
      }),
    );
  }
  intake("/me/timesheets", mySubmission, (_shared, from, body) => submitTimesheet(from, body));
  intake("/me/reports", mySubmission, submitReport);
  intake("/me/expenses", mySubmission, submitExpense);
  intake("/me/issues", myIssue, submitIssue);

  router.get(
    "/me/submissions",
    anyone,
    handle(async (req, res) => sendPage(res, mySubmission, await listMySubmissions(shared, context(req), req.query))),
  );
  router.get(
    "/me/submissions/:submissionId",
    anyone,
    noQuery,
    handle(async (req, res) =>
      sendOne(res, mySubmission, await getMySubmission(shared, context(req), req.params.submissionId)),
    ),
  );
  router.post(
    "/me/submissions/:submissionId/withdraw",
    anyone,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      sendOne(res, mySubmission, await withdrawSubmission(shared, context(req), req.params.submissionId));
    }),
  );
  router.get(
    "/me/issues",
    anyone,
    handle(async (req, res) => sendPage(res, myIssue, await listMyIssues(shared, context(req), req.query))),
  );
  router.get(
    "/me/issues/:issueId",
    anyone,
    noQuery,
    handle(async (req, res) => sendOne(res, myIssue, await getMyIssue(shared, context(req), req.params.issueId))),
  );
  return router;
}
