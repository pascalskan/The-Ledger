import type { Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { may, type Act } from "../application/context";
import { toRouteError } from "./errors";

// What every route of the module does before and around its use case.

/** Refuses the wrong role before the path, query or body is looked at; who that is, `access-policy.ts` says. */
export const allowing =
  (deps: ModuleDeps) =>
  (act: Act): RequestHandler =>
  (req, _res, next) => {
    const { actor } = deps.contextOf(req);
    const allowed = actor.kind === "user" && may(actor.role, act);
    next(allowed ? undefined : new ForbiddenError());
  };

/** A route that takes no query refuses one. It runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

export const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      next(toRouteError(error));
    }
  };
