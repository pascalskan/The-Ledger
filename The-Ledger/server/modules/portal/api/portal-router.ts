import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { ValidationError, type ModuleDeps } from "../../../platform";
import type { ClientReads, JobView } from "../application/client-reads";
import { handle } from "./errors";
import { PORTAL_RESPONSE_SCHEMAS, type PortalRoute } from "./portal-schemas";

// `/portal/v1` for a signed-in client (§6.1). The platform has checked the account and session; each
// answer is built by naming its fields and leaves only if its route's schema takes it.

/** The one way an answer is sent. The error holds nothing of the answer. */
function send(res: Response, route: PortalRoute, body: unknown): void {
  if (!PORTAL_RESPONSE_SCHEMAS[route].safeParse(body).success) {
    throw new Error(`A portal answer does not match the schema of ${route}`);
  }
  res.json(body);
}

const noQuery: RequestHandler = (req: Request, _res, next) => {
  const known = z.strictObject({}).safeParse(req.query).success;
  next(known ? undefined : new ValidationError(undefined, { query: ["This request takes no query."] }));
};

const jobBody = (job: JobView) => ({
  jobId: job.jobId,
  title: job.title,
  site: { siteId: job.siteId, name: job.siteName },
  scheduledDate: job.scheduledDate,
  scheduledEndDate: job.scheduledEndDate,
  status: job.status,
  summary: job.summary,
  managerName: job.managerName,
});

type Site = Awaited<ReturnType<ClientReads["site"]>>;

const siteBody = ({ siteId, name, address, siteType, status }: Site) => ({
  siteId,
  name,
  address: { street: address.street, city: address.city, postcode: address.postcode, country: address.country },
  siteType,
  status,
});

function newRouter(): Router {
  const router = Router();
  // Express would answer these two by itself, and a HEAD would run an audited read.
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));
  return router;
}

/** One router for each namespace under `/portal/v1`. */
export function createPortalRouters(deps: ModuleDeps, reads: ClientReads) {
  const me = newRouter();
  me.get(
    "/",
    noQuery,
    handle(async (req, res) => {
      const { company, client, account } = await reads.me(deps.contextOf(req));
      send(res, "GET /me", {
        data: {
          company: { name: company.name, contactEmail: company.contactEmail, contactPhone: company.contactPhone },
          emergencyAvailable: company.contactPhone !== null,
          account: { email: account.email, contactName: account.contactName },
          client: { name: client.name },
        },
      });
    }),
  );

  const dashboard = newRouter();
  dashboard.get(
    "/",
    noQuery,
    handle(async (req, res) => {
      const { sites, jobs, nextJobs } = await reads.dashboard(deps.contextOf(req));
      const counted = (status: string) => jobs.find((row) => row.status === status)?.count ?? 0;
      send(res, "GET /dashboard", {
        data: {
          sites,
          jobs: {
            scheduled: counted("scheduled"),
            active: counted("active"),
            pending_closure: counted("pending_closure"),
            closed: counted("closed"),
          },
          nextJobs: nextJobs.map(jobBody),
        },
      });
    }),
  );

  const sites = newRouter();
  sites.get(
    "/",
    handle(async (req, res) => {
      const page = await reads.sites(deps.contextOf(req), req.query);
      send(res, "GET /sites", { data: page.data.map(siteBody), pagination: page.pagination });
    }),
  );
  sites.get(
    "/:siteId",
    noQuery,
    handle(async (req, res) => {
      send(res, "GET /sites/:siteId", { data: siteBody(await reads.site(deps.contextOf(req), req.params.siteId)) });
    }),
  );

  const jobs = newRouter();
  jobs.get(
    "/",
    handle(async (req, res) => {
      const page = await reads.jobs(deps.contextOf(req), req.query);
      send(res, "GET /jobs", { data: page.data.map(jobBody), pagination: page.pagination });
    }),
  );
  jobs.get(
    "/:jobId",
    noQuery,
    handle(async (req, res) => {
      const job = await reads.job(deps.contextOf(req), req.params.jobId);
      send(res, "GET /jobs/:jobId", {
        data: {
          ...jobBody(job),
          crew: job.crew.map((member) => ({ name: member.name, role: member.role, onSite: member.onSite })),
          milestones: job.milestones.map((item) => ({
            title: item.title,
            status: item.status,
            targetDate: item.targetDate,
            completedDate: item.completedDate,
          })),
          deliverables: job.deliverables.map((item) => ({
            title: item.title,
            status: item.status,
            issuedDate: item.issuedDate,
          })),
        },
      });
    }),
  );

  return { me, dashboard, sites, jobs };
}
