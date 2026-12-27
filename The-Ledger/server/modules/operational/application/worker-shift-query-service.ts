import { buildPage, decodeCursor, parsePageQuery, type ExecutionContext, type Page } from "../../../platform";
import { actorWith, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { shiftCursor } from "./shift-cursor";
import { shiftListQuery } from "./shift-inputs";
import { workerShiftView, type WorkerShiftView } from "./shift-view";

// Q3-17, *My shifts*: built from the shared dependencies alone (§4.4).

const WORKERS = ["worker"] as const;

export function createWorkerShiftQueries(deps: OperationalDependencies) {
  return Object.freeze({
    async listMyShifts(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<WorkerShiftView>> {
      const actor = actorWith(context, WORKERS);
      const { status } = fieldsOf(shiftListQuery, query);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, shiftCursor);
      return deps.run(context, async (uow) => {
        const rows = await deps.shifts.listOwnShifts(uow, actor.scope, actor.userId, { status }, after, limit + 1);
        const page = buildPage(rows, limit, ({ position, shiftId }) => ({ startedAt: position, shiftId }));
        return { data: page.data.map(workerShiftView), pagination: page.pagination };
      });
    },
  });
}

export type WorkerShiftQueries = ReturnType<typeof createWorkerShiftQueries>;
