import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { may } from "../application/context";
import type { StaffDocuments } from "../application/document-staff";
import { shareableBody, staffShareBody } from "./document-responses";
import { handle } from "./errors";

// Sharing under `/api/v1/client-portal` (§6.2). The wrong role is refused before the path, query or
// body is looked at; the use case confirms the actor again under its locks.

const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

const noBody: RequestHandler = (req: Request, _res, next) => {
  const sent = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const empty = req.body === undefined ? !sent : z.strictObject({}).safeParse(req.body).success;
  next(empty ? undefined : new ValidationError(undefined, { body: ["This request takes no body."] }));
};

export function createStaffDocumentRouter(deps: ModuleDeps, documents: StaffDocuments): Router {
  const allow: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "shareDocuments") ? undefined : new ForbiddenError());
  };

  const router = Router();
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/shareable",
    allow,
    handle(async (req, res) => {
      const found = await documents.shareable(deps.contextOf(req), req.query);
      res.json({ data: shareableBody(found), pagination: found.pagination });
    }),
  );
  router.get(
    "/shares",
    allow,
    handle(async (req, res) => {
      const page = await documents.list(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(staffShareBody), pagination: page.pagination });
    }),
  );
  router.post(
    "/shares",
    allow,
    noQuery,
    handle(async (req, res) => {
      res.status(201).json({ data: staffShareBody(await documents.share(deps.contextOf(req), req.body)) });
    }),
  );
  router.post(
    "/shares/:shareId/revoke",
    allow,
    noQuery,
    noBody,
    handle(async (req, res) => {
      res.json({ data: staffShareBody(await documents.revoke(deps.contextOf(req), req.params.shareId)) });
    }),
  );
  return router;
}
