import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ValidationError } from "../../../platform";

// What every router of the module does before a handler runs.

/** Express would answer these two by itself, and a HEAD would run an audited read: neither is served. */
export function newRouter(): Router {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));
  return router;
}

/** A route that takes no query refuses one. Under `/api/v1` it runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

/** A route that takes no body refuses one, one that is not JSON included. */
export const noBody: RequestHandler = (req: Request, _res, next) => {
  const sent = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const empty = req.body === undefined ? !sent : z.strictObject({}).safeParse(req.body).success;
  next(empty ? undefined : new ValidationError(undefined, { body: ["This request takes no body."] }));
};
