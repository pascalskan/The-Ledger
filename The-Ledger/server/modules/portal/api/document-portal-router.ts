import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ValidationError, type ModuleDeps } from "../../../platform";
import type { PortalDocuments } from "../application/document-portal";
import { clientDocumentBody, clientDocumentDetailBody } from "./document-responses";
import { handle } from "./errors";

// `/portal/v1/documents` (§6.1). The platform has checked the portal token, the account, its session
// and its client before a handler runs.

const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

const noBody: RequestHandler = (req: Request, _res, next) => {
  const sent = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const empty = req.body === undefined ? !sent : z.strictObject({}).safeParse(req.body).success;
  next(empty ? undefined : new ValidationError(undefined, { body: ["This request takes no body."] }));
};

export function createPortalDocumentRouter(deps: ModuleDeps, documents: PortalDocuments): Router {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));

  router.get(
    "/",
    handle(async (req, res) => {
      const page = await documents.list(deps.contextOf(req), req.query);
      res.json({ data: page.data.map(clientDocumentBody), pagination: page.pagination });
    }),
  );
  router.get(
    "/:shareId",
    noQuery,
    handle(async (req, res) => {
      res.json({ data: clientDocumentDetailBody(await documents.get(deps.contextOf(req), req.params.shareId)) });
    }),
  );
  router.post(
    "/:shareId/download",
    noQuery,
    noBody,
    handle(async (req, res) => {
      const link = await documents.download(deps.contextOf(req), req.params.shareId);
      res.json({ data: { url: link.url, expiresAt: link.expiresAt } });
    }),
  );
  return router;
}
