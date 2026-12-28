import type { Request, Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { AssignmentRateUseCases } from "../application/assignment-rate-service";
import type { AssignmentUseCases } from "../application/assignment-service";
import type { OperationalDependencies } from "../application/context";
import {
  changeJobDates,
  changeJobPm,
  createJob,
  declarePendingClosure,
  getJob,
  cancelJob,
  listJobs,
  reopenJob,
  scheduleJob,
  updateJob,
} from "../application/job-service";
import { getSchedule } from "../application/schedule-service";
import { listJobShifts, type ShiftUseCases } from "../application/shift-service";
import type { WorkerShiftQueries } from "../application/worker-shift-query-service";
import type { WorkerShiftUseCases } from "../application/worker-shift-service";
import type { WorkerJobUseCases } from "../application/worker-job-service";
import { handle } from "./errors";
import * as shape from "./responses";
import { noBody, noQuery, optionalBody, routerFor } from "./router";

// `/api/v1/jobs` with their assignments and shifts, `/schedule`, and a worker's own `/me/jobs` and
// `/me/shifts` (§6.1), under the rules at the head of `router.ts`.

export interface JobRoutes {
  readonly shared: OperationalDependencies;
  readonly assignments: AssignmentUseCases;
  readonly assignmentRates: AssignmentRateUseCases;
  readonly shifts: ShiftUseCases;
}

export function createJobRouter(deps: ModuleDeps, routes: JobRoutes): Router {
  const { shared, assignments, assignmentRates, shifts } = routes;
  const { router, managers, ceoOnly } = routerFor(deps);
  const context = (req: Request) => deps.contextOf(req);
  /** The Assignment shape the signed-in role may be sent. */
  const assignmentShape = (req: Request) => {
    const { actor } = context(req);
    return shape.assignmentFor(actor.kind === "user" ? actor.role : "");
  };

  router.get(
    "/",
    managers,
    handle(async (req, res) => shape.sendPage(res, shape.job, await listJobs(shared, context(req), req.query))),
  );
  router.post(
    "/",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { job, created } = await createJob(shared, context(req), req.body);
      shape.sendOne(res, shape.job, job, created ? 201 : 200);
    }),
  );
  router.get(
    "/:jobId",
    managers,
    noQuery,
    handle(async (req, res) => shape.sendOne(res, shape.job, await getJob(shared, context(req), req.params.jobId))),
  );
  router.patch(
    "/:jobId",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.job, await updateJob(shared, context(req), req.params.jobId, req.body)),
    ),
  );
  router.post(
    "/:jobId/dates",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.job, await changeJobDates(shared, context(req), req.params.jobId, req.body)),
    ),
  );
  router.post(
    "/:jobId/schedule",
    managers,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.job, await scheduleJob(shared, context(req), req.params.jobId));
    }),
  );
  router.post(
    "/:jobId/pending-closure",
    managers,
    noQuery,
    handle(async (req, res) => {
      noBody(req);
      shape.sendOne(res, shape.job, await declarePendingClosure(shared, context(req), req.params.jobId));
    }),
  );
  router.post(
    "/:jobId/reopen",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.job, await reopenJob(shared, context(req), req.params.jobId, req.body)),
    ),
  );
  router.post(
    "/:jobId/cancel",
    managers,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.job, await cancelJob(shared, context(req), req.params.jobId, req.body)),
    ),
  );
  router.post(
    "/:jobId/pm",
    ceoOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.job, await changeJobPm(shared, context(req), req.params.jobId, req.body)),
    ),
  );
  router.get(
    "/:jobId/assignments",
    managers,
    handle(async (req, res) =>
      shape.sendPage(
        res,
        assignmentShape(req),
        await assignments.listAssignments(context(req), req.params.jobId, req.query),
      ),
    ),
  );
  router.post(
    "/:jobId/assignments",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { assignment, created } = await assignments.assignWorker(context(req), req.params.jobId, req.body);
      shape.sendOne(res, assignmentShape(req), assignment, created ? 201 : 200);
    }),
  );
  router.post(
    "/:jobId/assignments/:assignmentId/remove",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { jobId, assignmentId } = req.params;
      const removed = await assignments.removeWorker(context(req), jobId, assignmentId, optionalBody(req));
      shape.sendOne(res, assignmentShape(req), removed);
    }),
  );
  router.post(
    "/:jobId/assignments/:assignmentId/rate",
    ceoOnly,
    noQuery,
    handle(async (req, res) => {
      const { jobId, assignmentId } = req.params;
      shape.sendOne(
        res,
        assignmentShape(req),
        await assignmentRates.setSpecialRate(context(req), jobId, assignmentId, req.body),
      );
    }),
  );
  router.get(
    "/:jobId/shifts",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.shift, await listJobShifts(shared, context(req), req.params.jobId, req.query)),
    ),
  );
  router.post(
    "/:jobId/shifts",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { record, created } = await shifts.enterShift(context(req), req.params.jobId, req.body);
      shape.sendOne(res, shape.shiftOrHeld, record, created ? 201 : 200);
    }),
  );
  router.post(
    "/:jobId/shifts/:shiftId/close",
    managers,
    noQuery,
    handle(async (req, res) => {
      const { jobId, shiftId } = req.params;
      shape.sendOne(res, shape.shift, await shifts.closeShift(context(req), jobId, shiftId, req.body));
    }),
  );
  return router;
}

export function createScheduleRouter(deps: ModuleDeps, { shared }: Pick<JobRoutes, "shared">): Router {
  const { router, managers } = routerFor(deps);
  router.get(
    "/",
    managers,
    handle(async (req, res) =>
      shape.sendPage(res, shape.scheduleEntry, await getSchedule(shared, deps.contextOf(req), req.query)),
    ),
  );
  return router;
}

/**
 * Adds `/me/jobs` to the `/workers` router: a namespace holds no mounted router. These handlers are
 * given no use case that holds a rate.
 */
export function addWorkerJobRoutes(
  deps: ModuleDeps,
  { router, workerOnly }: ReturnType<typeof routerFor>,
  workerJobs: WorkerJobUseCases,
): void {
  router.get(
    "/me/jobs",
    workerOnly,
    handle(async (req, res) =>
      shape.sendPage(res, shape.workerJob, await workerJobs.listMyJobs(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/me/grace-jobs",
    workerOnly,
    handle(async (req, res) =>
      shape.sendPage(res, shape.graceJob, await workerJobs.listMyGraceJobs(deps.contextOf(req), req.query)),
    ),
  );
  router.get(
    "/me/jobs/:jobId",
    workerOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.workerJob, await workerJobs.getMyJob(deps.contextOf(req), req.params.jobId)),
    ),
  );
}

/** Adds `/me/shifts`: the worker's own commands and *My shifts*, none given a rate (§4.4). */
export function addWorkerShiftRoutes(
  deps: ModuleDeps,
  { router, workerOnly }: ReturnType<typeof routerFor>,
  queries: WorkerShiftQueries,
  commands: WorkerShiftUseCases,
): void {
  router.get(
    "/me/shifts",
    workerOnly,
    handle(async (req, res) =>
      shape.sendPage(res, shape.workerShift, await queries.listMyShifts(deps.contextOf(req), req.query)),
    ),
  );
  router.post(
    "/me/shifts",
    workerOnly,
    noQuery,
    handle(async (req, res) => {
      const { shift, created } = await commands.recordShift(deps.contextOf(req), req.body);
      shape.sendOne(res, shape.workerShift, shift, created ? 201 : 200);
    }),
  );
  router.post(
    "/me/shifts/:shiftId/end",
    workerOnly,
    noQuery,
    handle(async (req, res) =>
      shape.sendOne(res, shape.workerShift, await commands.endShift(deps.contextOf(req), req.params.shiftId, req.body)),
    ),
  );
}
