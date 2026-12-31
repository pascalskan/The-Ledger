import { type Router, type RequestHandler } from "express";
import { ForbiddenError, type ModuleDeps } from "../../../platform";
import { may } from "../application/context";
import type { StaffDocuments } from "../application/document-staff";
import type { StaffUploads } from "../application/document-uploads";
import { shareableBody, staffShareBody, uploadBody, uploadLinkBody } from "./document-responses";
import { handle } from "./errors";
import { newRouter, noBody, noQuery } from "./guards";

// Sharing under `/api/v1/client-portal` (§6.2). The wrong role is refused before the path, query or
// body is looked at; the use case confirms the actor again under its locks.

export function createStaffDocumentRouter(deps: ModuleDeps, documents: StaffDocuments, uploads: StaffUploads): Router {
  const allow: RequestHandler = (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    next(actor.kind === "user" && may(actor.role, "shareDocuments") ? undefined : new ForbiddenError());
  };

  const router = newRouter();

  router.get(
    "/shareable",
    allow,
    handle(async (req, res) => {
      const found = await documents.shareable(deps.contextOf(req), req.query);
      res.json({ data: shareableBody(found), pagination: found.pagination });
    }),
  );
  router.post(
    "/uploads",
    allow,
    noQuery,
    handle(async (req, res) => {
      res.status(201).json({ data: uploadLinkBody(await uploads.ask(deps.contextOf(req), req.body)) });
    }),
  );
  router.post(
    "/uploads/:uploadId/complete",
    allow,
    noQuery,
    noBody,
    handle(async (req, res) => {
      res.json({ data: uploadBody(await uploads.complete(deps.contextOf(req), req.params.uploadId)) });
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
