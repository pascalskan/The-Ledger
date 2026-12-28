import type { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { createAnalytics } from "../application/advisory/analytics";
import type { createPriorities } from "../application/advisory/priorities";
import { analytics, priorityItem } from "./advisory-responses";
import { handle } from "./errors";
import { filtersOf, pageOf, parsed, queueQuery, sendList, shaped } from "./review-router";
import { noQuery, routerFor } from "./router";

// Advice for the managers (§4.14, §6.2): two reads, and no command.

export type AdvisoryUseCases = ReturnType<typeof createPriorities> & ReturnType<typeof createAnalytics>;

export function createAdvisoryRouter(deps: ModuleDeps, advisory: AdvisoryUseCases): Router {
  const { router, managers } = routerFor(deps);

  router.get(
    "/advisory/priorities",
    managers,
    handle(async (req, res) => {
      // Paged and filtered as the queue is, with the same cursor.
      const filters = filtersOf(req.query, parsed(queueQuery, req.query));
      const rows = await advisory.priorities(deps.contextOf(req), filters);
      sendList(res, priorityItem, pageOf(rows, filters.limit), { advisory: true });
    }),
  );

  router.get(
    "/advisory/analytics",
    managers,
    noQuery,
    handle(async (req, res) => {
      const data = shaped(analytics, await advisory.analytics(deps.contextOf(req)));
      // Beside the data, where the list of priorities says it too.
      res.json({ data, advisory: true });
    }),
  );

  return router;
}
