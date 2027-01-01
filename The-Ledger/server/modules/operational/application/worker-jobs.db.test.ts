import { describe, expect, it } from "vitest";
import type { UnitOfWork } from "../../../platform";
import { createArchivedWorkProvider } from "../dependencies";
import * as surface from "../index";
import { jobWorld, on } from "../jobs-fixture.test";
import { operationalHarness, refusal, uuid } from "../use-case-harness.test";
import { getJob } from "./job-service";
import { getSchedule } from "./schedule-service";

// Q3-15 and 16, the public functions of §4.9 and the `identity.archivedWork` answer, against the real
// database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

const mine = (c: Company) => w.createWorkerJobUseCases(h.deps());

/** Every key at any depth, to show what a view cannot hold. */
function keysOf(value: unknown): string[] {
  if (value === null || typeof value !== "object" || value instanceof Date) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}
const MONEY = /rate|currency|amount|value|classification|payment|description/i;

async function heldJob(c: Company) {
  const jobId = await w.job(c, { title: "Rewire", description: "MARKER-DESCRIPTION" });
  await w.assign(c.pm, jobId, c.worker.userId);
  await w.assign(c.pm, jobId, c.worker2.userId);
  const add = (name: string) => w.addContact(h.deps(), h.as(c.pm), c.siteId, { contactId: uuid(), kind: "site", name });
  await add("Sam");
  const gone = (await add("Gone")).contact.contactId;
  await w.removeContact(h.deps(), h.as(c.pm), c.siteId, gone);
  return jobId;
}

describe("a worker's jobs", () => {
  it("shows the held job's address, notes and contacts only while the work is not finished", async () => {
    const c = await w.company();
    const jobId = await heldJob(c);
    const get = () => mine(c).getMyJob(h.as(c.worker), jobId);
    const list = () => mine(c).listMyJobs(h.as(c.worker), { from: on(1), to: on(31) });
    expect(await refusal(get())).toBe("NOT_FOUND");
    expect((await list()).data).toEqual([]);
    await w.force(jobId, "scheduled");
    expect(await get()).toEqual({
      jobId, title: "Rewire", status: "scheduled", scheduledDate: on(10), scheduledEndDate: null, overdue: false,
      siteAddress: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
      accessNotes: "Gate code 7",
      siteContacts: [{ kind: "site", name: "Sam", role: null, phone: null, email: null }],
    });
    const page = await list();
    expect(page.data).toEqual([await get()]);
    expect(keysOf(page.data).filter((key) => MONEY.test(key))).toEqual([]);
    expect(JSON.stringify(page)).not.toMatch(/MARKER-DESCRIPTION|(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])|employee/);
    await w.force(jobId, "active", "pending_closure");
    expect(await get()).toMatchObject({ accessNotes: null, siteContacts: [] });
    await w.force(jobId, "closed");
    expect(await refusal(get())).toBe("NOT_FOUND");
  });

  it("is for the worker who holds it now, and a manager has no such route", async () => {
    const c = await w.company();
    const jobId = await heldJob(c);
    await w.force(jobId, "scheduled");
    const other = await h.user(c.companyId, "worker");
    expect(await refusal(mine(c).getMyJob(h.as(other), jobId))).toBe("NOT_FOUND");
    expect(await refusal(mine(c).getMyJob(h.as(c.pm), jobId))).toBe("FORBIDDEN");
    const [held] = await h.owner<{ assignment_id: string }>(
      "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2",
      [jobId, c.worker.userId],
    );
    await w.assignments().removeWorker(h.as(c.pm), jobId, held!.assignment_id);
    expect(await refusal(mine(c).getMyJob(h.as(c.worker), jobId))).toBe("NOT_FOUND");
  });
});

describe("what a PM is shown", () => {
  it("has no rate, classification or payment term in any job, schedule or assignment view", async () => {
    const c = await w.company();
    const jobId = await heldJob(c);
    await w.force(jobId, "scheduled");
    const views = [
      await getJob(h.deps(), h.as(c.pm), jobId),
      (await getSchedule(h.deps(), h.as(c.pm), { from: on(1), to: on(31) })).data,
      (await w.assignments().listAssignments(h.as(c.pm), jobId, {})).data,
    ];
    expect(keysOf(views).filter((key) => /rate|currency|amount|classification|payment/i.test(key))).toEqual([]);
    expect(JSON.stringify(views)).not.toMatch(/(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])|employee/);
  });
});

describe("the public functions", () => {
  const unit = <T>(c: Company, work: (uow: UnitOfWork) => Promise<T>) => h.deps().run(h.as(c.ceo), work);

  it("answer for the company's jobs and treat anything else as unknown", async () => {
    const [c, b] = [await w.company(), await w.company()];
    const jobId = await w.job(c);
    const { assignmentId } = (await w.assign(c.pm, jobId, c.worker.userId)).assignment;
    const context = {
      jobId, title: "Rewire", status: "draft", siteId: c.siteId, assignedPmId: c.pm.userId, completedAt: null,
    };
    await unit(c, async (uow) => {
      expect(await surface.getJobContext(uow, jobId)).toEqual(context);
      expect(await surface.getJobContexts(uow, [jobId, uuid(), "not-an-id"])).toEqual([context]);
      expect(await surface.lockJobForSubmission(uow, jobId)).toBe("draft");
      expect(await surface.lockJobForSubmission(uow, "x")).toBeNull();
      expect(await surface.isJobManager(uow, jobId, c.pm.userId)).toBe(true);
      expect(await surface.isJobManager(uow, jobId, "x")).toBe(false);
      expect(await surface.listManagedJobIds(uow, c.pm.userId)).toEqual([jobId]);
      expect(await surface.listManagedJobIds(uow, c.pm.userId, ["active"])).toEqual([]);
      expect(await surface.wasEverAssigned(uow, jobId, c.worker.userId)).toBe(true);
      expect(await surface.getLastRemoval(uow, jobId, c.worker.userId)).toBeNull();
      await expect(surface.getJobContexts(uow, Array.from({ length: 201 }, uuid))).rejects.toThrow("200");
    });
    await unit(b, async (uow) => {
      expect(await surface.getJobContext(uow, jobId)).toBeNull();
      expect(await surface.lockJobForSubmission(uow, jobId)).toBeNull();
      expect(await surface.wasEverAssigned(uow, jobId, c.worker.userId)).toBe(false);
    });
    await w.assignments().removeWorker(h.as(c.pm), jobId, assignmentId);
    await unit(c, async (uow) => {
      expect(await surface.wasEverAssigned(uow, jobId, c.worker.userId)).toBe(true);
      expect(await surface.getLastRemoval(uow, jobId, c.worker.userId)).toEqual({
        removedAt: expect.any(Date), itemsUntil: expect.any(Date),
      });
    });
  });

  it("tell a CEO what is still connected to a person", async () => {
    const c = await w.company();
    const describeUser = (id: string) => unit(c, (uow) => createArchivedWorkProvider().describe(uow, id));
    const jobId = await w.job(c);
    const { assignmentId } = (await w.assign(c.pm, jobId, c.worker.userId)).assignment;
    await w.rates().setSpecialRate(h.as(c.ceo), jobId, assignmentId, { rate: "9.00" });
    const none = { items: [], truncated: false };
    expect(await describeUser(c.worker.userId)).toEqual({
      profile: { type: "worker", classification: "employee", baseRate: "7391.17" },
      assignments: {
        truncated: false,
        items: [{ assignmentId, jobId, jobName: "Rewire", jobStatus: "draft", overrideRate: "9.00" }],
      },
      managedJobs: none, managedSites: none, openShift: null,
    });
    expect(await describeUser(c.pm.userId)).toEqual({
      profile: null,
      assignments: none,
      managedJobs: { truncated: false, items: [{ jobId, name: "Rewire", status: "draft" }] },
      managedSites: { truncated: false, items: [{ siteId: c.siteId, name: "Depot" }] },
      openShift: null,
    });
    await w.force(jobId, "scheduled", "active", "pending_closure", "closed");
    expect((await describeUser(c.worker.userId)).assignments).toEqual(none);
    expect(await describeUser("not-an-id")).toEqual({
      profile: null, assignments: none, managedJobs: none, managedSites: none, openShift: null,
    });
    // The order of the managed jobs is fixed: the same at every read, however they were written.
    for (const day of [20, 5, 5]) await w.job(c, { scheduledDate: on(day) });
    const order = async () => (await describeUser(c.pm.userId)).managedJobs.items.map((job) => job.jobId);
    expect(await order()).toHaveLength(3);
    expect(await order()).toEqual(await order());
  });

  it("cuts the managed jobs and sites at 200 and says so", async () => {
    const c = await w.company();
    await h.owner(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
       SELECT $1, gen_random_uuid(), $2, $3, 'Job', $4, DATE '2031-01-01', $4 FROM generate_series(1, 201)`,
      [c.companyId, c.clientId, c.siteId, c.pm.userId],
    );
    await h.owner(
      `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
         address_postcode, address_country, site_type, assigned_pm_id, created_by)
       SELECT $1, gen_random_uuid(), $2, 'Depot', 'S', 'C', 'P', 'GB', 'other', $3, $3 FROM generate_series(1, 200)`,
      [c.companyId, c.clientId, c.pm.userId],
    );
    const found = await unit(c, (uow) => createArchivedWorkProvider().describe(uow, c.pm.userId));
    for (const list of [found.managedJobs, found.managedSites]) {
      expect([list.items.length, list.truncated]).toEqual([200, true]);
    }
  });
});
