import { type Router } from "express";
import { type ModuleDeps } from "../../../platform";
import type { PortalDocuments } from "../application/document-portal";
import { clientDocumentBody, clientDocumentDetailBody } from "./document-responses";
import { handle } from "./errors";
import { newRouter, noBody, noQuery } from "./guards";
import { send } from "./portal-send";

// `/portal/v1/documents` (§6.1). The platform has checked the portal token, the account, its session
// and its client before a handler runs.

export function createPortalDocumentRouter(deps: ModuleDeps, documents: PortalDocuments): Router {
  const router = newRouter();

  router.get(
    "/",
    handle(async (req, res) => {
      const page = await documents.list(deps.contextOf(req), req.query);
      send(res, "GET /documents", { data: page.data.map(clientDocumentBody), pagination: page.pagination });
    }),
  );
  router.get(
    "/:shareId",
    noQuery,
    handle(async (req, res) => {
      const document = await documents.get(deps.contextOf(req), req.params.shareId);
      send(res, "GET /documents/:shareId", { data: clientDocumentDetailBody(document) });
    }),
  );
  router.post(
    "/:shareId/download",
    noQuery,
    noBody,
    handle(async (req, res) => {
      const link = await documents.download(deps.contextOf(req), req.params.shareId);
      send(res, "POST /documents/:shareId/download", { data: { url: link.url, expiresAt: link.expiresAt } });
    }),
  );
  return router;
}
