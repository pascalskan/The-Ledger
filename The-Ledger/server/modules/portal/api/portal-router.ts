import { type Router } from "express";
import { type ModuleDeps } from "../../../platform";
import type { ClientReads, JobView } from "../application/client-reads";
import { clientDocumentBody } from "./document-responses";
import { handle } from "./errors";
import { newRouter, noQuery } from "./guards";
import { send } from "./portal-send";

// `/portal/v1` for a signed-in client (§6.1). The platform has checked the account and session; each
// answer is built by naming its fields and leaves only if its route's schema takes it.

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
      const { sites, jobs, openRequests, nextJobs, latestDocuments } = await reads.dashboard(deps.contextOf(req));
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
          openRequests,
          nextJobs: nextJobs.map(jobBody),
          latestDocuments: latestDocuments.map(clientDocumentBody),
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
