import { describe, expect, it } from "vitest";
import { companyDate } from "../domain/calendar-date";
import { jobWorld, on } from "../jobs-fixture.test";
import { operationalHarness, refusal, uuid } from "../use-case-harness.test";
import {
  cancelJob,
  changeJobDates,
  changeJobPm,
  createJob,
  declarePendingClosure,
  getJob,
  listJobs,
  reopenJob,
  scheduleJob,
  updateJob,
} from "./job-service";
import { getSchedule } from "./schedule-service";
import { archiveSite, setSiteStatus } from "./site-service";

// UC3-08, 17 to 22 and 24, Q3-09, 10 and 13, against the real database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await w.state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await w.state(c)).toEqual(before);
}

/** The entries and events written by `work`, their values left as written. */
async function written(c: Company, work: () => Promise<unknown>) {
  const [audit, events] = [h.audit(c.companyId).length, h.events(c.companyId).length];
  await work();
  return {
    audit: h.audit(c.companyId).slice(audit).map((entry) => [entry.entryType, entry.previousValue, entry.newValue]),
    events: h.events(c.companyId).slice(events),
  };
}

const body = (c: Company, fields: Record<string, unknown> = {}) => ({
  jobId: uuid(),
  siteId: c.siteId,
  clientId: c.clientId,
  title: "Rewire",
  assignedPmId: c.pm.userId,
  scheduledDate: on(10),
  ...fields,
});

describe("creating a job", () => {
  it("writes a draft, two entries and one event, and answers a repeat with the job as it is", async () => {
    const c = await w.company();
    const sent = body(c, { description: "Both floors" });
    let created: unknown;
    const made = await written(c, async () => {
      created = await createJob(h.deps(), h.as(c.pm), sent);
    });
    expect(created).toMatchObject({
      created: true,
      job: {
        jobId: sent.jobId, status: "draft", scheduledDate: on(10), scheduledEndDate: null, siteName: "Depot",
        clientName: "Acme", assignedPm: { userId: c.pm.userId, archived: false }, closedBy: null,
      },
    });
    expect(made.audit).toEqual([
      ["job_created", undefined, { status: "draft", assignedPmId: c.pm.userId, scheduledDate: on(10), scheduledEndDate: null }],
      ["job_created_at_site", undefined, { siteId: c.siteId }],
    ]);
    expect(made.events).toEqual([
      {
        eventType: "JobCreated",
        payload: {
          jobId: sent.jobId, siteId: c.siteId, clientId: c.clientId, assignedPmId: c.pm.userId, scheduledDate: on(10),
        },
      },
    ]);
    await updateJob(h.deps(), h.as(c.ceo), sent.jobId, { title: "Renamed" });
    const before = await w.state(c);
    const repeat = await createJob(h.deps(), h.as(c.pm), sent);
    expect([repeat.created, repeat.job.title]).toEqual([false, "Renamed"]);
    expect(await w.state(c)).toEqual(before);
    await unchanged(c, "ID_IN_USE", () => createJob(h.deps(), h.as(c.ceo), sent));
  });

  it("refuses in the order of the plan", async () => {
    const c = await w.company();
    const otherClient = uuid();
    await h.owner(
      "INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Other', $3)",
      [c.companyId, otherClient, c.ceo.userId],
    );
    const make = (who: typeof c.ceo, fields: Record<string, unknown>) => () =>
      createJob(h.deps(), h.as(who), body(c, fields));
    await unchanged(c, "FORBIDDEN", make(c.worker, {}));
    await unchanged(c, "InvalidValueError scheduledEndDate out_of_range", make(c.ceo, { scheduledEndDate: on(9) }));
    await unchanged(c, "InvalidValueError scheduledEndDate out_of_range", make(c.ceo, { scheduledEndDate: on(10 + 1096) }));
    await unchanged(c, "NOT_FOUND", make(c.ceo, { siteId: uuid() }));
    await unchanged(c, "NOT_FOUND", make(c.otherPm, { clientId: otherClient }));
    // Not their site and no job there: before the site's state and the PM named.
    await setSiteStatus(h.deps(), h.as(c.ceo), c.siteId, { status: "inactive" });
    await unchanged(c, "FORBIDDEN", make(c.otherPm, { assignedPmId: uuid() }));
    await unchanged(c, "SITE_NOT_ACTIVE", make(c.pm, { assignedPmId: uuid() }));
    await setSiteStatus(h.deps(), h.as(c.ceo), c.siteId, { status: "active" });
    await h.owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [c.clientId]);
    await unchanged(c, "NOT_ELIGIBLE", make(c.pm, {}));
    await h.owner("UPDATE operational.clients SET status = 'active' WHERE client_id = $1", [c.clientId]);
    await unchanged(c, "NOT_FOUND", make(c.pm, { assignedPmId: uuid() }));
    await unchanged(c, "NOT_ELIGIBLE", make(c.pm, { assignedPmId: c.worker.userId }));
    const gone = await h.user(c.companyId, "pm", "deactivated");
    await unchanged(c, "NOT_ELIGIBLE", make(c.ceo, { assignedPmId: gone.userId }));
  });

  it("lets a PM open one at their site or where they manage an open job, and nowhere else", async () => {
    const c = await w.company();
    await unchanged(c, "FORBIDDEN", () => createJob(h.deps(), h.as(c.otherPm), body(c)));
    await createJob(h.deps(), h.as(c.pm), body(c, { assignedPmId: c.otherPm.userId }));
    expect((await createJob(h.deps(), h.as(c.otherPm), body(c, { assignedPmId: c.otherPm.userId }))).created).toBe(true);
  });

  it.each(["draft", "scheduled", "active", "pending_closure"] as const)(
    "counts a %s job of theirs, but no finished one and none passed on (D-42)",
    async (status) => {
      const c = await w.company();
      const finished = await w.job(c, { assignedPmId: c.otherPm.userId });
      await w.force(finished, "scheduled", "active", "pending_closure", "closed");
      const dropped = await w.job(c, { assignedPmId: c.otherPm.userId });
      await cancelJob(h.deps(), h.as(c.ceo), dropped, {});
      // For the other PM, so that the job made never counts for the next refusal.
      const open = () => createJob(h.deps(), h.as(c.otherPm), body(c));
      await unchanged(c, "FORBIDDEN", open);

      const jobId = await w.job(c, { assignedPmId: c.otherPm.userId });
      if (status !== "draft") {
        const path = ["scheduled", "active", "pending_closure"] as const;
        await w.force(jobId, ...path.slice(0, path.indexOf(status) + 1));
      }
      expect((await open()).created).toBe(true);

      await changeJobPm(h.deps(), h.as(c.ceo), jobId, { assignedPmId: c.pm.userId });
      await unchanged(c, "FORBIDDEN", open);
      expect((await createJob(h.deps(), h.as(c.ceo), body(c))).created).toBe(true);
    },
  );
});

describe("changing a job", () => {
  it("edits what differs, for its PM or the CEO", async () => {
    const c = await w.company();
    const jobId = await w.job(c, { description: "Old" });
    await unchanged(c, "FORBIDDEN", () => updateJob(h.deps(), h.as(c.otherPm), jobId, { title: "Theirs" }));
    await unchanged(c, "NOT_FOUND", () => updateJob(h.deps(), h.as(c.pm), uuid(), { title: "Theirs" }));
    const none = await written(c, () => updateJob(h.deps(), h.as(c.pm), jobId, { title: "Rewire" }));
    expect(none).toEqual({ audit: [], events: [] });
    const edit = await written(c, () => updateJob(h.deps(), h.as(c.pm), jobId, { title: "New", description: null }));
    expect(edit).toEqual({ audit: [["job_updated", undefined, { changedFields: ["title", "description"] }]], events: [] });
    await w.force(jobId, "scheduled", "active", "pending_closure", "closed");
    await unchanged(c, "JOB_NOT_OPEN", () => updateJob(h.deps(), h.as(c.ceo), jobId, { title: "Late" }));
    // The same value again is not a change, in any state.
    expect((await updateJob(h.deps(), h.as(c.ceo), jobId, { title: "New" })).status).toBe("closed");
  });

  it("changes the PM, the CEO's alone", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const move = (who: typeof c.ceo, assignedPmId: string) => () =>
      changeJobPm(h.deps(), h.as(who), jobId, { assignedPmId });
    await unchanged(c, "FORBIDDEN", move(c.pm, c.otherPm.userId));
    await unchanged(c, "NOT_FOUND", move(c.ceo, uuid()));
    await unchanged(c, "NOT_ELIGIBLE", move(c.ceo, c.worker.userId));
    expect(await written(c, move(c.ceo, c.pm.userId))).toEqual({ audit: [], events: [] });
    expect((await written(c, move(c.ceo, c.otherPm.userId))).audit).toEqual([
      ["job_pm_reassigned", { assignedPmId: c.pm.userId }, { assignedPmId: c.otherPm.userId }],
    ]);
    await unchanged(c, "FORBIDDEN", () => updateJob(h.deps(), h.as(c.pm), jobId, { title: "Mine" }));
  });

  it("schedules with a worker, declares pending closure and reopens", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    await unchanged(c, "NO_ASSIGNED_WORKER", () => scheduleJob(h.deps(), h.as(c.pm), jobId));
    await unchanged(c, "INVALID_TRANSITION", () => declarePendingClosure(h.deps(), h.as(c.pm), jobId));
    await w.assign(c.pm, jobId, c.worker.userId);
    const scheduled = await written(c, () => scheduleJob(h.deps(), h.as(c.pm), jobId));
    expect(scheduled.audit).toEqual([
      ["job_scheduled", { status: "draft" }, { status: "scheduled", scheduledDate: on(10), scheduledEndDate: null, workerIds: [c.worker.userId] }],
    ]);
    expect(await written(c, () => scheduleJob(h.deps(), h.as(c.pm), jobId))).toEqual({ audit: [], events: [] });
    await w.force(jobId, "active");
    let completedAt: Date | null = null;
    const pending = await written(c, async () => {
      completedAt = (await declarePendingClosure(h.deps(), h.as(c.pm), jobId)).completedAt;
    });
    expect(pending.events).toEqual([
      { eventType: "JobPendingClosure", payload: { jobId, completedAt: completedAt!.toISOString() } },
    ]);
    const reopened = await written(c, () => reopenJob(h.deps(), h.as(c.pm), jobId, {}));
    expect(reopened.audit).toEqual([["job_reopened", { status: "pending_closure" }, { status: "active" }]]);
    expect((await getJob(h.deps(), h.as(c.otherPm), jobId)).completedAt).toBeNull();
  });
});

describe("dates, reopening and the schedule with a clash", () => {
  async function clash(c: Company) {
    const first = await w.job(c, { title: "First", scheduledDate: on(10), scheduledEndDate: on(12) });
    const second = await w.job(c, { title: "Second", scheduledDate: on(20) });
    await w.assign(c.pm, first, c.worker.userId);
    await w.assign(c.pm, second, c.worker.userId);
    return { first, second };
  }

  it("refuses dates that clash until the clash is named, then records the override", async () => {
    const c = await w.company();
    const { first, second } = await clash(c);
    const move = (more: Record<string, unknown> = {}) => () =>
      changeJobDates(h.deps(), h.as(c.pm), second, { scheduledDate: on(12), scheduledEndDate: null, ...more });
    await unchanged(c, "SCHEDULING_CONFLICT", move());
    const refused = await move()().catch((error: { details: unknown }) => error.details);
    expect(refused).toEqual({
      clashes: [
        {
          workerId: c.worker.userId, jobId: first, title: "First", siteName: "Depot", scheduledDate: on(10),
          scheduledEndDate: on(12), assignedPm: { userId: c.pm.userId, displayName: "Ada", archived: false },
        },
      ],
    });
    const done = await written(c, move({ overrideConflicts: [{ workerId: c.worker.userId, jobId: first }] }));
    expect(done.audit).toEqual([
      ["job_schedule_updated", { scheduledDate: on(20), scheduledEndDate: null }, { scheduledDate: on(12), scheduledEndDate: null, workerIds: [c.worker.userId] }],
      ["scheduling_conflict_override", undefined, { workerId: c.worker.userId, conflictingJobIds: [first] }],
    ]);
    expect(done.events.map((event) => event.eventType)).toEqual(["SchedulingConflictDetected", "SchedulingConflictOverridden"]);
    expect(await written(c, move())).toEqual({ audit: [], events: [] });
  });

  it("checks a reopened job against the clashes a pending one did not count", async () => {
    const c = await w.company();
    const first = await w.job(c, { title: "First" });
    await w.assign(c.pm, first, c.worker.userId);
    await w.force(first, "scheduled", "active", "pending_closure");
    const second = await w.job(c, { title: "Second" });
    await w.assign(c.pm, second, c.worker.userId);
    await unchanged(c, "SCHEDULING_CONFLICT", () => reopenJob(h.deps(), h.as(c.pm), first, {}));
    const done = await reopenJob(h.deps(), h.as(c.pm), first, {
      overrideConflicts: [{ workerId: c.worker.userId, jobId: second }],
    });
    expect(done.status).toBe("active");
  });

  it("shows crews, indicators and overdue jobs, one entry per job", async () => {
    const c = await w.company();
    const { first, second } = await clash(c);
    await changeJobDates(h.deps(), h.as(c.pm), second, {
      scheduledDate: on(11),
      scheduledEndDate: null,
      overrideConflicts: [{ workerId: c.worker.userId, jobId: first }],
    });
    await w.force(second, "scheduled");
    const old = await w.job(c, { title: "Old", scheduledDate: "2020-01-01" });
    await w.assign(c.pm, old, c.worker2.userId);
    await w.force(old, "scheduled");
    const window = (from: string, to: string, more = {}) => getSchedule(h.deps(), h.as(c.otherPm), { from, to, ...more });

    const seen = await window(on(1), on(31));
    // The draft has no entry of its own but is among the clashes of the other.
    expect(seen.data.map((entry) => [entry.jobId, entry.overdue, entry.crew.length, entry.conflicts.map((x) => x.jobId)]))
      .toEqual([[second, false, 1, [first]]]);
    // From yesterday to tomorrow, so that a change of day during the test does not matter.
    const day = (offset: number) => companyDate(new Date(Date.now() + offset * 86_400_000));
    expect((await window(day(-1), day(1))).data.map((entry) => [entry.jobId, entry.overdue])).toEqual([[old, true]]);
    expect((await window(on(1), on(31), { assignedPmId: c.otherPm.userId })).data).toEqual([]);
    expect(await refusal(window(on(1), on(63)))).toBe("InvalidValueError to out_of_range");
    expect(await refusal(getSchedule(h.deps(), h.as(c.worker), { from: on(1), to: on(2) }))).toBe("FORBIDDEN");
  });
});

describe("lists", () => {
  it("filters, pages by date and finds jobs without an active manager", async () => {
    const c = await w.company();
    const later = await w.job(c, { scheduledDate: on(20) });
    const sooner = await w.job(c, { scheduledDate: on(5) });
    const list = (query: Record<string, unknown>, who = c.ceo) => listJobs(h.deps(), h.as(who), query);
    const first = await list({ limit: "1" });
    expect(first.data.map((job) => job.jobId)).toEqual([sooner]);
    const next = await list({ limit: "1", cursor: first.pagination.nextCursor! });
    expect(next.data.map((job) => job.jobId)).toEqual([later]);
    const cursor = Buffer.from(JSON.stringify({ scheduledDate: "0000-01-01", jobId: later })).toString("base64url");
    expect(await refusal(list({ cursor }))).toBe("VALIDATION_ERROR");
    expect(await refusal(list({ managerUnavailable: "true" }, c.pm))).toBe("FORBIDDEN");
    expect((await list({ managerUnavailable: "true" })).data).toEqual([]);
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [c.pm.userId]);
    expect((await list({ managerUnavailable: "true", status: "draft" })).data).toHaveLength(2);
    expect((await list({ siteId: uuid() })).data).toEqual([]);
  });
});

describe("archiving a site", () => {
  it("waits for every job to be finished, and is the CEO's", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const archive = (who = c.ceo) => () => archiveSite(h.deps(), h.as(who), c.siteId);
    await unchanged(c, "FORBIDDEN", archive(c.pm));
    await unchanged(c, "SITE_HAS_OPEN_JOBS", archive());
    await w.force(jobId, "scheduled", "active", "pending_closure", "closed");
    const done = await written(c, archive());
    expect(done).toEqual({
      audit: [["site_archived", { status: "active" }, { status: "archived" }]],
      events: [{ eventType: "SiteArchived", payload: { siteId: c.siteId, clientId: c.clientId } }],
    });
    expect(await written(c, archive())).toEqual({ audit: [], events: [] });
  });
});
