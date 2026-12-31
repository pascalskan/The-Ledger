import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { ForbiddenError, ValidationError, type ModuleDeps } from "../../../platform";
import { may, type Act } from "../application/context";
import type { ProviderUseCases } from "../application/providers";
import type { SettingsUseCases } from "../application/settings";
import { providerSchema, sendList, sendOne, settingsSchema } from "./responses";

// `/api/v1/accounting` (§6), the CEO's alone. The wrong role is refused before the path, query or body is
// looked at; credentials are refused and the input is read by the use case.

/** A route that takes no query refuses one. It runs after the role check. */
export const noQuery: RequestHandler = (req, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      next(error);
    }
  };

export function createRouter(deps: ModuleDeps, settings: SettingsUseCases, providers: ProviderUseCases): Router {
  const router = Router();
  const allow =
    (act: Act): RequestHandler =>
    (req, _res, next) => {
      const { actor } = deps.contextOf(req);
      next(actor.kind === "user" && may(actor.role, act) ? undefined : new ForbiddenError());
    };

  router.get(
    "/settings",
    allow("readAccounting"),
    noQuery,
    handle(async (req, res) => sendOne(res, settingsSchema, await settings.read(deps.contextOf(req)))),
  );
  router.put(
    "/settings",
    allow("changeSettings"),
    noQuery,
    handle(async (req, res) => sendOne(res, settingsSchema, await settings.change(deps.contextOf(req), req.body))),
  );
  router.get(
    "/providers",
    allow("readAccounting"),
    noQuery,
    handle(async (req, res) => sendList(res, providerSchema, await providers.list(deps.contextOf(req)))),
  );
  for (const [path, act] of [
    ["enable", providers.enable],
    ["disable", providers.disable],
    ["default", providers.setDefault],
  ] as const) {
    router.post(
      `/providers/:provider/${path}`,
      allow("switchProvider"),
      noQuery,
      handle(async (req, res) =>
        sendOne(res, providerSchema, await act(deps.contextOf(req), req.params.provider, req.body)),
      ),
    );
  }
  return router;
}
