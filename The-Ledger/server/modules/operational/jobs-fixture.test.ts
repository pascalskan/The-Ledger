import { describe, expect, it } from "vitest";
import { createAssignmentRateUseCases } from "./application/assignment-rate-service";
import { createAssignmentUseCases } from "./application/assignment-service";
import { createAssignmentViews } from "./application/assignment-view";
import { createClient } from "./application/client-service";
import { addContact, removeContact } from "./application/contact-service";
import * as jobService from "./application/job-service";
import { createSite } from "./application/site-service";
import { createWorkerJobUseCases } from "./application/worker-job-service";
import { rateRepository } from "./infrastructure/rate-repository";
import { operationalHarness, uuid, type Person } from "./use-case-harness.test";

// What the tests of part 3.2 share: a company with a client, a PM's site and two assignable workers.

/** A day of 2031, so that nothing here is overdue. */
export const on = (day: number): string => new Date(Date.UTC(2031, 0, day)).toISOString().slice(0, 10);

export function jobWorld(h: ReturnType<typeof operationalHarness>) {
  const assignments = (deps = h.deps()) =>
    createAssignmentUseCases(deps, createAssignmentViews(deps, rateRepository));
  const rates = () =>
    createAssignmentRateUseCases(h.deps(), rateRepository, createAssignmentViews(h.deps(), rateRepository));

  async function company() {
    const c = await h.company();
    const worker2 = await h.user(c.companyId, "worker", "active", "Bea");
    const clientId = uuid();
    await createClient(h.deps(), h.as(c.ceo), { clientId, name: "Acme" });
    const siteId = await site(c.ceo, clientId, c.pm);
    for (const worker of [c.worker, worker2]) {
      await h.staff().createWorkerProfile(h.as(c.ceo), {
        userId: worker.userId,
        classification: "employee",
        rate: "7391.17",
      });
    }
    return { ...c, worker2, clientId, siteId };
  }

  async function site(who: Person, clientId: string, pm: Person | null, accessNotes: string | null = "Gate code 7") {
    const siteId = uuid();
    await createSite(h.deps(), h.as(who), {
      siteId,
      clientId,
      name: "Depot",
      address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
      siteType: "office",
      assignedPmId: pm?.userId ?? null,
      accessNotes,
    });
    return siteId;
  }

  type Company = Awaited<ReturnType<typeof company>>;

  async function job(c: Company, fields: Record<string, unknown> = {}, who: Person = c.ceo) {
    const jobId = uuid();
    const made = await jobService.createJob(h.deps(), h.as(who), {
      jobId,
      siteId: c.siteId,
      clientId: c.clientId,
      title: "Rewire",
      assignedPmId: c.pm.userId,
      scheduledDate: on(10),
      ...fields,
    });
    return made.job.jobId;
  }

  const assign = (who: Person, jobId: string, workerId: string, overrideConflicts?: unknown) =>
    assignments().assignWorker(h.as(who), jobId, {
      workerId,
      ...(overrideConflicts === undefined ? {} : { overrideConflicts }),
    });

  /** Status changes no command of part 3.2 makes, as the owner. */
  async function force(jobId: string, ...statuses: readonly ("scheduled" | "active" | "pending_closure" | "closed")[]) {
    for (const status of statuses) {
      const more = {
        scheduled: "",
        active: ", completed_at = NULL",
        pending_closure: ", completed_at = now()",
        closed: ", closed_at = now(), closed_by = assigned_pm_id",
      }[status];
      await h.owner(`UPDATE operational.jobs SET status = '${status}'${more}, updated_at = now() WHERE job_id = $1`, [
        jobId,
      ]);
    }
  }

  async function state(c: Company) {
    const rows = [];
    for (const table of ["sites", "jobs", "job_assignments", "job_worker_rates"]) {
      rows.push(await h.owner(`SELECT * FROM operational.${table} WHERE company_id = $1 ORDER BY 1, 2`, [c.companyId]));
    }
    return { rows, audit: h.audit(c.companyId).length, events: h.events(c.companyId).length };
  }

  return { company, site, job, assign, force, state, assignments, rates, addContact, removeContact, createWorkerJobUseCases };
}

describe("the job fixture", () => {
  it("counts days from the start of 2031", () => {
    expect(on(32)).toBe("2031-02-01");
  });
});
