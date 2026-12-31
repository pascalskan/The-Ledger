import { describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import type { UnitOfWork } from "../../platform/testing/index";
import { companyDate, addDays } from "./domain/calendar-date";
import {
  countClientJobs,
  countClientSites,
  getClientJob,
  getClientNames,
  getJobOwner,
  getSiteNames,
  getSiteOwner,
  getClientSummary,
  listClientJobCrew,
  listClientJobDeliverables,
  listClientJobMilestones,
  listClientJobs,
  listClientSiteRefs,
  listClientSites,
  listManagedJobCrew,
  listManagedSiteIds,
  listUpcomingClientJobs,
  type ClientJobFilter,
} from "./index";
import { jobWorld, on } from "./jobs-fixture.test";
import { marker, operationalHarness, uuid, type Person } from "./use-case-harness.test";

// The reads for the portal module (Phase 6a §4.1, §4.4), inside a unit, as ledger_app.

const h = operationalHarness();
const w = jobWorld(h);
const inUnit = <T>(who: Person, work: (uow: UnitOfWork) => Promise<T>) => h.deps().run(h.as(who), work);

const ALL_SITES = ["active", "inactive", "archived"] as const;
const ALL_JOBS = ["draft", "scheduled", "active", "pending_closure", "closed", "cancelled"] as const;
const FIRST = { after: null, limit: 201 };

/**
 * A client with two sites and three jobs, each column that must not leave holding a marker, and a
 * second client of the same company with a site and a job of its own.
 */
async function world() {
  const c = await w.company();
  const hidden = {
    access: marker("access"),
    description: marker("description"),
    notes: marker("notes"),
    email: `${marker("email")}@example.com`,
    billing: marker("billing"),
    itemText: marker("item"),
  };
  await h.owner("UPDATE operational.clients SET email = $2, billing_address = $3 WHERE client_id = $1", [
    c.clientId, hidden.email, hidden.billing,
  ]);
  await h.owner("UPDATE operational.sites SET access_notes = $2, latitude = 1.5, longitude = 2.5 WHERE site_id = $1", [
    c.siteId, hidden.access,
  ]);
  const second = await w.site(c.ceo, c.clientId, null, hidden.access);
  const done = await w.job(c, { title: "Done", scheduledDate: on(1), description: hidden.description });
  const live = await w.job(c, { title: "Live", scheduledDate: on(2), description: hidden.description });
  const draft = await w.job(c, { title: "Draft", siteId: second, scheduledDate: on(3) });
  for (const workerId of [c.worker.userId, c.worker2.userId]) await w.assign(c.ceo, live, workerId);
  await w.force(done, "scheduled", "active", "pending_closure");
  // A closed job takes no later change, so the notes are written by the statement that closes it.
  await h.owner(
    "UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = assigned_pm_id, closure_notes = $2 WHERE job_id = $1",
    [done, hidden.notes],
  );
  await w.force(live, "scheduled", "active");

  const otherClient = uuid();
  await h.owner("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Other', $3)", [
    c.companyId, otherClient, c.ceo.userId,
  ]);
  const otherSite = await w.site(c.ceo, otherClient, c.pm);
  const otherJob = await w.job(c, { siteId: otherSite, clientId: otherClient });
  await w.assign(c.ceo, otherJob, c.worker.userId);
  return { ...c, second, done, live, draft, otherClient, otherSite, otherJob, hidden };
}

type World = Awaited<ReturnType<typeof world>>;

const jobsOf = (s: World, more: Partial<ClientJobFilter> = {}): ClientJobFilter => ({
  clientId: s.clientId, siteIds: "all", statuses: ALL_JOBS, ...more,
});

async function openShift(s: World, jobId: string, workerId: string) {
  await h.owner(
    `WITH made AS (
       INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, gen_random_uuid()) RETURNING shift_id)
     INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
                                     offline_queued, recorded_by)
     SELECT a.company_id, made.shift_id, a.assignment_id, a.job_id, a.worker_id, 'in_progress', now(), false, a.worker_id
       FROM made, operational.job_assignments a WHERE a.job_id = $2 AND a.worker_id = $3 AND a.removed_at IS NULL`,
    [s.companyId, jobId, workerId],
  );
}

describe("the portal's reads", () => {
  it("answer with exactly these fields, and with none that a client may not see", async () => {
    const s = await world();
    for (const [table, item, title] of [["job_milestones", "milestone_id", "First fix"], ["job_deliverables", "deliverable_id", "Certificate"]] as const) {
      const status = table === "job_milestones" ? "upcoming" : "pending";
      for (const [name, removed] of [[title, false], ["Removed", true]] as const) {
        await h.owner(
          `INSERT INTO operational.${table} (company_id, ${item}, job_id, title, description, status, created_by, removed_at, removed_by)
           VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN $6::uuid END)`,
          [s.companyId, s.live, name, s.hidden.itemText, status, s.ceo.userId, removed],
        );
      }
    }
    // The colleague is also on another job of the client, and their open shift is there, not on this one.
    const elsewhere = await w.job(s, { title: "Elsewhere", scheduledDate: on(4) });
    await w.assign(s.ceo, elsewhere, s.worker2.userId);
    await w.force(elsewhere, "scheduled", "active");
    await openShift(s, s.live, s.worker.userId);
    await openShift(s, elsewhere, s.worker2.userId);
    const read = await inUnit(s.ceo, async (uow) => ({
      client: await getClientSummary(uow, s.clientId),
      sites: await listClientSites(uow, { clientId: s.clientId, siteIds: [s.siteId], statuses: ALL_SITES }, FIRST),
      refs: await listClientSiteRefs(uow, s.clientId, "all"),
      job: await getClientJob(uow, jobsOf(s), s.live),
      crew: await listClientJobCrew(uow, s.clientId, [s.live, s.done, s.otherJob]),
      all: await listClientJobs(uow, jobsOf(s), FIRST),
      milestones: await listClientJobMilestones(uow, s.clientId, s.live),
      deliverables: await listClientJobDeliverables(uow, s.clientId, s.live),
    }));

    expect(read.client).toStrictEqual({ clientId: s.clientId, name: "Acme", status: "active", switchOffs: 0 });
    expect(read.sites).toStrictEqual([
      {
        siteId: s.siteId, name: "Depot", siteType: "office", status: "active",
        address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
      },
    ]);
    expect(read.refs).toStrictEqual(
      [
        { siteId: s.siteId, status: "active", internalManagerUserId: s.pm.userId },
        { siteId: s.second, status: "active", internalManagerUserId: null },
      ].sort((a, b) => a.siteId.localeCompare(b.siteId)),
    );
    expect(read.job).toStrictEqual({
      jobId: s.live, title: "Live", siteId: s.siteId, siteName: "Depot", scheduledDate: on(2), scheduledEndDate: null,
      status: "active", internalManagerUserId: s.pm.userId,
    });
    expect(read.crew).toStrictEqual([
      { jobId: s.live, internalWorkerUserId: s.worker.userId, onSite: true },
      { jobId: s.live, internalWorkerUserId: s.worker2.userId, onSite: false },
    ]);
    expect(read.milestones).toStrictEqual([{ title: "First fix", status: "upcoming", targetDate: null, completedDate: null }]);
    expect(read.deliverables).toStrictEqual([{ title: "Certificate", status: "pending", issuedDate: null }]);
    expect((await inUnit(s.ceo, (uow) => listClientJobCrew(uow, s.clientId, [elsewhere]))).map((m) => m.onSite)).toEqual([true]);
    const [stored] = await h.owner<{ closure_notes: string }>("SELECT closure_notes FROM operational.jobs WHERE job_id = $1", [s.done]);
    expect(stored!.closure_notes).toBe(s.hidden.notes);
    // Items of this job, which are there, asked for under another client and from another company.
    const stranger = await w.company();
    for (const [who, clientId] of [[s.ceo, s.otherClient], [stranger.ceo, s.clientId]] as const) {
      await inUnit(who, async (uow) => {
        expect(await listClientJobMilestones(uow, clientId, s.live)).toEqual([]);
        expect(await listClientJobDeliverables(uow, clientId, s.live)).toEqual([]);
        expect(await listClientJobCrew(uow, clientId, [s.live])).toEqual([]);
      });
    }
    await h.owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [s.clientId]);
    expect(await inUnit(s.ceo, (uow) => getClientSummary(uow, s.clientId))).toStrictEqual({
      clientId: s.clientId, name: "Acme", status: "inactive", switchOffs: 1,
    });
    const sent = JSON.stringify(read);
    for (const text of [...Object.values(s.hidden), "7391.17", "employee"]) expect(sent).not.toContain(text);

    const [assigned] = await h.owner<{ assignment_id: string }>(
      "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2", [s.live, s.worker.userId],
    );
    // Removal is refused while their shift is open, so it is written as the owner.
    await h.owner(
      "UPDATE operational.job_assignments SET removed_at = now(), removed_by = $2, items_until = now() WHERE assignment_id = $1",
      [assigned!.assignment_id, s.ceo.userId],
    );
    const after = await inUnit(s.ceo, (uow) => listClientJobCrew(uow, s.clientId, [s.live]));
    expect(after.map((member) => member.internalWorkerUserId)).toEqual([s.worker2.userId]);
  });

  it("answer nothing of another client or company, or for a selection that names nothing", async () => {
    const [s, b] = [await world(), await world()];
    for (const who of [s.ceo, b.ceo]) {
      const theirs = who === s.ceo ? { clientId: s.otherClient, siteId: s.siteId } : { clientId: s.clientId, siteId: s.siteId };
      await inUnit(who, async (uow) => {
        // Another client's site named with this client, and another company's client altogether.
        const foreign = { clientId: theirs.clientId, siteIds: [theirs.siteId], statuses: ALL_SITES };
        expect(await listClientSites(uow, foreign, FIRST)).toEqual([]);
        expect(await countClientSites(uow, foreign)).toBe(0);
        expect(await listClientSiteRefs(uow, theirs.clientId, [theirs.siteId])).toEqual([]);
        expect(await listClientJobs(uow, jobsOf(s, { clientId: theirs.clientId, siteIds: [theirs.siteId] }), FIRST)).toEqual([]);
        expect(await getClientJob(uow, jobsOf(s, { clientId: theirs.clientId }), s.live)).toBeNull();
        expect(await listClientJobCrew(uow, theirs.clientId, [s.live])).toEqual([]);
        expect(await listClientJobMilestones(uow, theirs.clientId, s.live)).toEqual([]);
        expect(await listClientJobDeliverables(uow, theirs.clientId, s.live)).toEqual([]);
      });
    }
    await inUnit(b.ceo, async (uow) => {
      expect(await getClientSummary(uow, s.clientId)).toBeNull();
      expect(await listManagedSiteIds(uow, s.pm.userId)).toEqual([]);
    });
    await inUnit(s.ceo, async (uow) => {
      for (const siteIds of [[], ["nonsense"]]) {
        const sites = { clientId: s.clientId, siteIds, statuses: ALL_SITES };
        expect(await listClientSites(uow, sites, FIRST)).toEqual([]);
        expect(await countClientSites(uow, sites)).toBe(0);
        expect(await listClientSiteRefs(uow, s.clientId, siteIds)).toEqual([]);
        const none = jobsOf(s, { siteIds });
        expect(await listClientJobs(uow, none, FIRST)).toEqual([]);
        expect(await getClientJob(uow, none, s.live)).toBeNull();
        expect(await listUpcomingClientJobs(uow, none, 5)).toEqual([]);
        expect((await countClientJobs(uow, none)).every((row) => row.count === 0)).toBe(true);
      }
      expect(await listClientJobs(uow, jobsOf(s, { statuses: [] }), FIRST)).toEqual([]);
      expect(await listClientJobs(uow, jobsOf(s, { jobIds: [] }), FIRST)).toEqual([]);
      expect(await listClientSites(uow, { clientId: s.clientId, siteIds: "all", statuses: [] }, FIRST)).toEqual([]);
      expect(await getClientJob(uow, jobsOf(s), "nonsense")).toBeNull();
      expect(await getClientSummary(uow, "nonsense")).toBeNull();
      expect(await listClientJobCrew(uow, s.clientId, [])).toEqual([]);
    });
  });

  it("filter by sites and statuses and page by keyset", async () => {
    const s = await world();
    await inUnit(s.ceo, async (uow) => {
      const ids = (jobs: readonly { readonly jobId: string }[]) => jobs.map((job) => job.jobId);
      expect(ids(await listClientJobs(uow, jobsOf(s), FIRST))).toEqual([s.done, s.live, s.draft]);
      expect(ids(await listClientJobs(uow, jobsOf(s, { siteIds: [s.second] }), FIRST))).toEqual([s.draft]);
      expect(ids(await listClientJobs(uow, jobsOf(s, { statuses: ["active", "closed"] }), FIRST))).toEqual([s.done, s.live]);
      expect(ids(await listClientJobs(uow, jobsOf(s, { jobIds: [s.draft, s.otherJob, s.done] }), FIRST))).toEqual([s.done, s.draft]);
      expect(await getClientJob(uow, jobsOf(s, { statuses: ["scheduled"] }), s.live)).toBeNull();
      expect(await getClientJob(uow, jobsOf(s, { siteIds: [s.second] }), s.live)).toBeNull();

      const [first] = await listClientJobs(uow, jobsOf(s), { after: null, limit: 1 });
      const after = { scheduledDate: first!.scheduledDate, jobId: first!.jobId };
      expect(ids(await listClientJobs(uow, jobsOf(s), { after, limit: 2 }))).toEqual([s.live, s.draft]);

      const sites = { clientId: s.clientId, siteIds: "all", statuses: ALL_SITES } as const;
      const both = [s.siteId, s.second].sort();
      expect((await listClientSites(uow, sites, { after: null, limit: 1 })).map((site) => site.siteId)).toEqual([both[0]]);
      expect((await listClientSites(uow, sites, { after: both[0]!, limit: 5 })).map((site) => site.siteId)).toEqual([both[1]]);
      expect(await countClientSites(uow, sites)).toBe(2);
      expect(await countClientSites(uow, { ...sites, statuses: ["archived"] })).toBe(0);
      expect(await countClientJobs(uow, jobsOf(s, { statuses: ["active", "draft", "cancelled"] }))).toEqual([
        { status: "active", count: 1 }, { status: "draft", count: 1 }, { status: "cancelled", count: 0 },
      ]);
      expect(await listManagedSiteIds(uow, s.pm.userId)).toEqual([s.siteId, s.otherSite].sort());
      expect(await listManagedSiteIds(uow, "nonsense")).toEqual([]);
      await expect(listClientSites(uow, sites, { after: null, limit: 202 })).rejects.toThrow("1 to 201");
      await expect(listClientJobCrew(uow, s.clientId, Array.from({ length: 201 }, uuid))).rejects.toThrow("at most 200");
    });
  });

  it("give a manager's crew by worker, from their own jobs in the statuses asked, and one worker's alone", async () => {
    const s = await world();
    const unfinished = ["draft", "scheduled", "active", "pending_closure"];
    const also = await w.job(s, { title: "Also", scheduledDate: on(4) });
    await w.assign(s.ceo, also, s.worker.userId);
    const stranger = await w.company();
    const both = [s.live, also].sort();
    const expected = [
      { internalWorkerUserId: s.worker.userId, jobIds: [...both, s.otherJob].sort() },
      { internalWorkerUserId: s.worker2.userId, jobIds: [s.live] },
    ].sort((a, b) => a.internalWorkerUserId.localeCompare(b.internalWorkerUserId));
    let sent: Awaited<ReturnType<typeof statementsDuring>> = [];
    await inUnit(s.ceo, async (uow) => {
      sent = await statementsDuring(h.appPool(), async () => {
        expect(await listManagedJobCrew(uow, s.pm.userId, unfinished)).toStrictEqual(expected);
      });
      expect(await listManagedJobCrew(uow, s.pm.userId, unfinished, s.worker2.userId)).toStrictEqual([
        { internalWorkerUserId: s.worker2.userId, jobIds: [s.live] },
      ]);
      expect(await listManagedJobCrew(uow, s.pm.userId, ["active"])).toStrictEqual(
        [s.worker.userId, s.worker2.userId].sort().map((id) => ({ internalWorkerUserId: id, jobIds: [s.live] })),
      );
      for (const [manager, statuses, worker] of [
        [s.ceo.userId, unfinished, undefined],
        [s.pm.userId, [], undefined],
        [s.pm.userId, unfinished, "nonsense"],
        ["nonsense", unfinished, undefined],
      ] as const) {
        expect(await listManagedJobCrew(uow, manager, statuses, worker)).toEqual([]);
      }
    });
    await inUnit(stranger.ceo, async (uow) => {
      expect(await listManagedJobCrew(uow, s.pm.userId, unfinished)).toEqual([]);
    });
    // One statement, and through the indexes of a manager's jobs and of their assignments. The planner
    // needs a company with many jobs of others to choose as it would.
    expect(sent).toHaveLength(1);
    await h.owner(
      `WITH made AS (
         INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
         SELECT $1, gen_random_uuid(), $2, $3, 'Bulk', $4::uuid, date '2031-01-01', $4::uuid FROM generate_series(1, 3000)
         RETURNING job_id)
       INSERT INTO operational.job_assignments (company_id, job_id, worker_id, assigned_by)
       SELECT $1, job_id, $5, $4::uuid FROM made`,
      [s.companyId, s.clientId, s.siteId, s.ceo.userId, s.worker.userId],
    );
    await h.owner("ANALYZE operational.jobs, operational.job_assignments");
    const plan = await h.appPool().withClient(async (client) => {
      const { rows } = await client.query(`EXPLAIN (COSTS OFF) ${sent[0]!.text}`, sent[0]!.values);
      return (rows as Record<string, string>[]).map((row) => row["QUERY PLAN"]).join("\n");
    });
    expect(plan).not.toContain("Seq Scan");
    expect(plan).toMatch(/jobs_company_id_assigned_pm_id_/);
    expect(plan).toMatch(/job_assignments_(current_key|company_id_job_id_worker_id_idx)/);
  });

  it("say whose a job and a site are, and nothing of another company's", async () => {
    const s = await world();
    const stranger = await w.company();
    await inUnit(s.ceo, async (uow) => {
      expect(await getJobOwner(uow, s.live)).toStrictEqual({
        jobId: s.live, siteId: s.siteId, clientId: s.clientId, status: "active", internalManagerUserId: s.pm.userId,
      });
      expect(await getSiteOwner(uow, s.siteId)).toStrictEqual({
        siteId: s.siteId, clientId: s.clientId, status: "active", internalManagerUserId: s.pm.userId,
      });
      for (const id of [uuid(), "nonsense"]) {
        expect(await getJobOwner(uow, id)).toBeNull();
        expect(await getSiteOwner(uow, id)).toBeNull();
      }
    });
    await inUnit(s.ceo, async (uow) => {
      expect(await getClientNames(uow, [s.clientId, uuid(), "nonsense"])).toEqual([{ clientId: s.clientId, name: "Acme" }]);
      expect((await getSiteNames(uow, [s.siteId])).map((site) => site.siteId)).toEqual([s.siteId]);
      await expect(getSiteNames(uow, Array.from({ length: 201 }, uuid))).rejects.toThrow("at most 200");
    });
    await inUnit(stranger.ceo, async (uow) => {
      expect(await getClientNames(uow, [s.clientId])).toEqual([]);
      expect(await getSiteNames(uow, [s.siteId])).toEqual([]);
      expect(await getJobOwner(uow, s.live)).toBeNull();
      expect(await getSiteOwner(uow, s.siteId)).toBeNull();
    });
  });

  it("page two jobs of one day across the break between pages", async () => {
    const s = await world();
    const twin = await w.job(s, { title: "Twin", scheduledDate: on(2) });
    const expected = [s.done, ...[s.live, twin].sort(), s.draft];
    await inUnit(s.ceo, async (uow) => {
      const seen: string[] = [];
      let after: { scheduledDate: string; jobId: string } | null = null;
      for (let pages = 0; pages < 6; pages += 1) {
        const [job] = await listClientJobs(uow, jobsOf(s), { after, limit: 1 });
        if (job === undefined) break;
        seen.push(job.jobId);
        after = { scheduledDate: job.scheduledDate, jobId: job.jobId };
      }
      expect(seen).toEqual(expected);
      for (const scheduledDate of ["2026-02-31", "2025-99-99", "today"]) {
        await expect(listClientJobs(uow, jobsOf(s), { after: { scheduledDate, jobId: twin }, limit: 1 })).rejects.toThrow(
          "Enter a date",
        );
      }
    });
  });

  it("count and give as upcoming only the jobs of the sites and statuses asked for", async () => {
    const s = await world();
    await inUnit(s.ceo, async (uow) => {
      const narrowed = jobsOf(s, { siteIds: [s.second], statuses: ["active", "closed", "draft"] });
      expect(await countClientJobs(uow, narrowed)).toEqual([
        { status: "active", count: 0 }, { status: "closed", count: 0 }, { status: "draft", count: 1 },
      ]);
      expect((await listUpcomingClientJobs(uow, narrowed, 5)).map((job) => job.jobId)).toEqual([s.draft]);
      const active = jobsOf(s, { statuses: ["active"] });
      expect((await listUpcomingClientJobs(uow, active, 5)).map((job) => job.jobId)).toEqual([s.live]);
    });
  });

  it("give as upcoming the jobs that have not finished before today", async () => {
    const s = await world();
    const today = companyDate(new Date());
    const [over, running, todays] = [
      await w.job(s, { title: "Over", scheduledDate: addDays(today, -1) }),
      await w.job(s, { title: "Running", scheduledDate: addDays(today, -1095), scheduledEndDate: today }),
      await w.job(s, { title: "Today", scheduledDate: today }),
    ];
    await inUnit(s.ceo, async (uow) => {
      const ids = (await listUpcomingClientJobs(uow, jobsOf(s), 201)).map((job) => job.jobId);
      // The world's own jobs are in 2031.
      expect(ids).toEqual([running, todays, s.done, s.live, s.draft]);
      expect(ids).not.toContain(over);
      expect((await listUpcomingClientJobs(uow, jobsOf(s), 1)).map((job) => job.jobId)).toEqual([running]);
    });
  });
});
