import { Router } from "express";
import { z } from "zod";
import type { ModuleDeps } from "../../../platform";
import { confirmUpload, downloadLink, requestUpload, type FileDependencies } from "../application/files";
import { handle } from "./errors";
import { fileRef, sendOne, text, time } from "./responses";
import { noBody, noQuery, routerFor } from "./router";

// The sender's files (§6.1): an upload URL, its confirm and a download URL.

const upload = z.union([
  z.strictObject({ arrived: z.literal(true) }),
  z.strictObject({
    arrived: z.literal(false),
    url: text,
    method: z.literal("PUT"),
    headers: z.record(z.string(), z.string()),
    expiresAt: time,
  }),
]);
const download = z.strictObject({ url: text, expiresAt: time });

export function createFilesRouter(deps: ModuleDeps, shared: FileDependencies): Router {
  const { router, anyone } = routerFor(deps);

  router.post(
    "/me/files/:fileId/upload",
    anyone,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      sendOne(res, upload, await requestUpload(shared, deps.contextOf(req), req.params.fileId));
    }),
  );
  router.post(
    "/me/files/:fileId/confirm",
    anyone,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      sendOne(res, fileRef, await confirmUpload(shared, deps.contextOf(req), req.params.fileId));
    }),
  );
  router.get(
    "/me/files/:fileId",
    anyone,
    noQuery,
    handle(async (req, res) => {
      sendOne(res, download, await downloadLink(shared, deps.contextOf(req), req.params.fileId));
    }),
  );
  return router;
}
