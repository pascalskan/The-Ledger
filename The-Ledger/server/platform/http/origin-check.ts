import type { RequestHandler } from "express";
import { ForbiddenError } from "../errors/app-error";

// PA2-04, Phase 0 §4.11.4: the Origin rule a public route declares, enforced before its handler
// runs and after the body parse. The value is compared exactly with APP_ORIGIN.

export type OriginRule = "required" | "same_if_sent";

export function withOriginCheck(appOrigin: string, rule: OriginRule, handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    const sent = req.headers.origin;
    const allowed = sent === undefined ? rule === "same_if_sent" : sent === appOrigin;
    if (!allowed) {
      next(new ForbiddenError());
      return;
    }
    return handler(req, res, next);
  };
}
