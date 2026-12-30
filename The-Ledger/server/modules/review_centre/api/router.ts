import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";

// What every router of the module starts from (§6). Each route refuses the wrong role before it looks
// at its path or body; the use case confirms the actor again under its locks.

type Role = "ceo" | "pm" | "worker";

export const uuid = z.string().uuid().transform((id) => id.toLowerCase());

/** Every id of a path is a UUID, else `400` (Phase 3 §6). */
export function pathId(req: Request, name: string): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw new ValidationError(undefined, { [name]: ["This is not valid."] });
  return parsed.data;
}

export function routerFor(deps: ModuleDeps) {
  const allow =
    (...roles: readonly Role[]): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && roles.includes(actor.role) ? undefined : new ForbiddenError());
    };
  const router = Router();
  // Express would answer these two by itself.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));
  return { router, allow, anyone: allow("ceo", "pm", "worker"), managers: allow("ceo", "pm"), ceoOnly: allow("ceo") };
}

/** A body that was sent and not parsed, as text or a form is: the parser leaves nothing of it. */
function isUnread(req: Request): boolean {
  const sent = Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] !== undefined;
  return req.body === undefined && sent;
}

/** A route that takes nothing refuses anything sent but an empty JSON object. */
export function noBody(req: Request): void {
  const body: unknown = req.body;
  if (isUnread(req)) {
    throw new ValidationError(undefined, { body: ["This request takes no details."] });
  }
  if (body !== undefined && !z.strictObject({}).safeParse(body).success) {
    throw new ValidationError(undefined, { body: ["This request takes no details."] });
  }
}

/**
 * The body of a route that may take none. One that was sent and not parsed, as text or a form is, is
 * refused: read as absent, what it asked for would be replaced by the defaults.
 */
export function optionalBody(req: Request): unknown {
  if (isUnread(req)) {
    throw new ValidationError(undefined, { body: ["Send the details as JSON."] });
  }
  return req.body;
}

/** Only a list takes a query: elsewhere a key is unknown, so `400`. It runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};
