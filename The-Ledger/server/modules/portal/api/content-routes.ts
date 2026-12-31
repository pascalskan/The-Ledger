import { Router, type RequestHandler } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import type { ClientContent } from "../application/client-content";
import { may } from "../application/context";
import { handle } from "./errors";
import { noQuery } from "./router";

// `/api/v1/client-portal`, UC6a-06 and UC6a-07 (§6.2), beside the account routes.

export function addContentRoutes(deps: ModuleDeps, router: Router, content: ClientContent): Router {
  const write: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "writeClientText") ? undefined : new ForbiddenError());
  };
  const nameBody = (name: { userId: string; firstName: string; roleLabel: string; updatedAt: Date }) => ({
    userId: name.userId,
    firstName: name.firstName,
    roleLabel: name.roleLabel,
    updatedAt: name.updatedAt,
  });

  router.get(
    "/job-summaries/:jobId",
    write,
    noQuery,
    handle(async (req, res) => {
      const { jobId, summary, updatedAt } = await content.summary(deps.contextOf(req), req.params.jobId);
      res.json({ data: { jobId, summary, updatedAt } });
    }),
  );
  router.put(
    "/job-summaries/:jobId",
    write,
    noQuery,
    handle(async (req, res) => {
      const saved = await content.writeSummary(deps.contextOf(req), req.params.jobId, req.body);
      res.json({ data: { jobId: saved.jobId, summary: saved.summary, updatedAt: saved.updatedAt } });
    }),
  );
  router.get(
    "/crew-names",
    write,
    handle(async (req, res) => {
      const page = await content.crewNames(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(nameBody), pagination: page.pagination });
    }),
  );
  router.put(
    "/crew-names/:userId",
    write,
    noQuery,
    handle(async (req, res) => {
      res.json({ data: nameBody(await content.writeCrewName(deps.contextOf(req), req.params.userId, req.body)) });
    }),
  );
  return router;
}
