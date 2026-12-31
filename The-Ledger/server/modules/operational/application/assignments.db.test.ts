import { describe, expect, it } from "vitest";
import { jobWorld, on } from "../jobs-fixture.test";
import { operationalHarness, refusal, uuid } from "../use-case-harness.test";
import { changeJobDates, reopenJob, scheduleJob } from "./job-service";

// UC3-25 to 27 and Q3-11, with the races of §4.10, against the real database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await w.state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await w.state(c)).toEqual(before);
}

const remove = (who: Company["ceo"], c: Company, jobId: string, assignmentId: string, body?: unknown) =>
  w.assignments().removeWorker(h.as(who), jobId, assignmentId, body);

/** Compared in the database, to the microsecond. */
const periodIs = async (assignmentId: string, hours: number) =>
  (
    await h.owner<{ exact: boolean }>(
      "SELECT items_until = removed_at + make_interval(hours => $2::int) AS exact FROM operational.job_assignments WHERE assignment_id = $1",
      [assignmentId, hours],
    )
  )[0]!.exact;

describe("assigning a worker", () => {
  it("writes one assignment, its entry and event; again answers it; a PM's view has no rate", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const made = await w.assign(c.pm, jobId, c.worker.userId);
    const { assignmentId } = made.assignment;
    expect(made).toEqual({
      created: true,
      assignment: {
        assignmentId, jobId, worker: { userId: c.worker.userId, displayName: "Ada", archived: false },
        assignedAt: expect.any(Date), removedAt: null, itemsUntil: null,
      },
    });
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "job_worker_assigned", jobId, siteId: c.siteId, clientId: c.clientId, actorId: c.pm.userId,
      newValue: { assignmentId, workerId: c.worker.userId },
    });
    expect(h.events(c.companyId).at(-1)).toEqual({
      eventType: "WorkerAssignedToJob", payload: { jobId, assignmentId, workerId: c.worker.userId },
    });
    const before = await w.state(c);
    const again = await w.assign(c.ceo, jobId, c.worker.userId);
    expect([again.created, again.assignment.assignmentId, again.assignment.overrideRate]).toEqual([false, assignmentId, null]);
    expect(await w.state(c)).toEqual(before);
  });

  it("refuses in order: the right, the person, the status, then eligibility", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const assign = (who: Company["ceo"], workerId: string, id = jobId) => () => w.assign(who, id, workerId);
    await unchanged(c, "NOT_FOUND", assign(c.pm, c.worker.userId, uuid()));
    await unchanged(c, "FORBIDDEN", assign(c.otherPm, uuid()));
    await unchanged(c, "NOT_FOUND", assign(c.pm, uuid()));
    await unchanged(c, "NOT_ELIGIBLE", assign(c.pm, c.otherPm.userId));
    const bare = await h.user(c.companyId, "worker");
    await unchanged(c, "NOT_ELIGIBLE", assign(c.pm, bare.userId));
    await w.assign(c.pm, jobId, c.worker.userId);
    await w.force(jobId, "scheduled", "active", "pending_closure");
    await unchanged(c, "INVALID_TRANSITION", assign(c.pm, c.worker2.userId));
    await w.force(jobId, "closed");
    await unchanged(c, "JOB_NOT_OPEN", assign(c.pm, c.worker2.userId));
    expect((await w.assign(c.pm, jobId, c.worker.userId)).created).toBe(false);
  });

  it("removes one, but not the last of a scheduled job", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const one = (await w.assign(c.pm, jobId, c.worker.userId)).assignment.assignmentId;
    const two = (await w.assign(c.pm, jobId, c.worker2.userId)).assignment.assignmentId;
    await scheduleJob(h.deps(), h.as(c.pm), jobId);
    await unchanged(c, "FORBIDDEN", () => remove(c.otherPm, c, jobId, one));
    await unchanged(c, "NOT_FOUND", () => remove(c.pm, c, jobId, uuid()));
    const other = await w.job(c, { scheduledDate: on(40) });
    await unchanged(c, "NOT_FOUND", () => remove(c.pm, c, other, one));
    const removed = await remove(c.pm, c, jobId, one);
    expect(removed.removedAt).toBeInstanceOf(Date);
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "job_worker_removed", newValue: { assignmentId: one, workerId: c.worker.userId, itemsUntil: removed.itemsUntil!.toISOString() },
    });
    expect(h.events(c.companyId).at(-1)!.eventType).toBe("WorkerRemovedFromJob");
    const before = await w.state(c);
    expect((await remove(c.pm, c, jobId, one)).removedAt).toEqual(removed.removedAt);
    expect(await w.state(c)).toEqual(before);
    await unchanged(c, "LAST_WORKER", () => remove(c.pm, c, jobId, two));
    const list = await w.assignments().listAssignments(h.as(c.pm), jobId, { limit: "1" });
    const rest = await w.assignments().listAssignments(h.as(c.pm), jobId, { cursor: list.pagination.nextCursor! });
    expect([...list.data, ...rest.data].map((a) => a.assignmentId).sort()).toEqual([one, two].sort());
    expect(Object.keys(list.data[0]!).sort()).toEqual(["assignedAt", "assignmentId", "itemsUntil", "jobId", "removedAt", "worker"]);
  });
});

describe("the grace period (D-34)", () => {
  it("is 3 days unless said, from 0 to 30 whole days of 24 hours, and is never changed", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const assigned = async () => (await w.assign(c.pm, jobId, c.worker.userId)).assignment.assignmentId;
    for (const [body, hours] of [[undefined, 72], [{}, 72], [{ graceDays: 0 }, 0], [{ graceDays: 3 }, 72], [{ graceDays: 30 }, 720]] as const) {
      const id = await assigned();
      await remove(c.pm, c, jobId, id, body);
      expect([body, await periodIs(id, hours)]).toEqual([body, true]);
    }
    const id = await assigned();
    for (const graceDays of [-1, 31, 1.5, "3", null]) {
      await unchanged(c, "InvalidValueError graceDays out_of_range", () => remove(c.pm, c, jobId, id, { graceDays }));
    }
    await unchanged(c, "VALIDATION_ERROR", () => remove(c.pm, c, jobId, id, { days: 1 }));
    await unchanged(c, "VALIDATION_ERROR", () => remove(c.pm, c, jobId, id, null));
    const removed = await remove(c.pm, c, jobId, id, { graceDays: 30 });
    const before = await w.state(c);
    expect(await remove(c.pm, c, jobId, id, { graceDays: 1 })).toEqual(removed);
    expect(await w.state(c)).toEqual(before);
  });

  it("lists a worker's own removed jobs while their latest period runs, by end and job, and nothing else", async () => {
    const c = await w.company();
    let day = 9;
    const make = async (...statuses: Parameters<typeof w.force>[1][]) => {
      const jobId = await w.job(c, { title: "Rewire", scheduledDate: on(++day) });
      const { assignmentId } = (await w.assign(c.pm, jobId, c.worker.userId)).assignment;
      const mate = (await w.assign(c.pm, jobId, c.worker2.userId)).assignment.assignmentId;
      if (statuses.length > 0) await w.force(jobId, ...statuses);
      return { jobId, assignmentId, mate };
    };
    const gone = async (graceDays: number | undefined, ...statuses: Parameters<typeof w.force>[1][]) => {
      const made = await make(...statuses);
      await remove(c.pm, c, made.jobId, made.assignmentId, graceDays === undefined ? {} : { graceDays });
      return made;
    };
    const scheduled = await gone(1, "scheduled");
    const active = await gone(2, "scheduled", "active");
    const waiting = await gone(5, "scheduled", "active", "pending_closure");
    await gone(3); // a draft
    await gone(0, "scheduled"); // already over
    const closed = await gone(3, "scheduled");
    await w.force(closed.jobId, "active", "pending_closure", "closed");
    // Back on it: nothing. Then removed again with no period: the earlier one does not count.
    const back = await gone(9, "scheduled");
    const again = (await w.assign(c.pm, back.jobId, c.worker.userId)).assignment.assignmentId;
    const other = await make("scheduled");
    await remove(c.pm, c, other.jobId, other.mate);

    const grace = (query = {}) => w.createWorkerJobUseCases(h.deps()).listMyGraceJobs(h.as(c.worker), query);
    const all = [scheduled.jobId, active.jobId, waiting.jobId];
    const page = await grace();
    expect(page.data.map((row) => row.jobId)).toEqual(all);
    expect(page.data[0]).toEqual({ jobId: scheduled.jobId, title: "Rewire", itemsUntil: expect.any(Date) });
    await remove(c.pm, c, back.jobId, again, { graceDays: 0 });
    expect((await grace()).data.map((row) => row.jobId)).toEqual(all);

    // Two that end at the same moment are told apart by their job.
    const twins = [await make("scheduled"), await make("scheduled")];
    await h.owner(
      `UPDATE operational.job_assignments SET removed_at = clock_timestamp(), removed_by = $2,
         items_until = date_trunc('second', clock_timestamp()) + interval '4 days' WHERE assignment_id = ANY($1::uuid[])`,
      [twins.map((t) => t.assignmentId), c.pm.userId],
    );
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const next: Awaited<ReturnType<typeof grace>> = await grace({ limit: "1", ...(cursor === null ? {} : { cursor }) });
      paged.push(...next.data.map((row) => row.jobId));
      cursor = next.pagination.nextCursor;
    } while (cursor !== null);
    expect(paged).toEqual([scheduled.jobId, active.jobId, ...twins.map((t) => t.jobId).sort(), waiting.jobId]);

    const elsewhere = await w.company();
    expect((await w.createWorkerJobUseCases(h.deps()).listMyGraceJobs(h.as(elsewhere.worker), {})).data).toEqual([]);
    for (const who of [c.pm, c.ceo]) {
      expect(await refusal(w.createWorkerJobUseCases(h.deps()).listMyGraceJobs(h.as(who), {}))).toBe("FORBIDDEN");
    }
  });
});

describe("the special rate", () => {
  it("is the CEO's, writes a row only when it changes, and is read by the CEO alone", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const { assignmentId } = (await w.assign(c.pm, jobId, c.worker.userId)).assignment;
    const set = (who: Company["ceo"], rate: string | null) => () =>
      w.rates().setSpecialRate(h.as(who), jobId, assignmentId, { rate });
    await unchanged(c, "FORBIDDEN", set(c.pm, "10.00"));
    await unchanged(c, "InvalidValueError rate format", set(c.ceo, "1.234"));
    const before = await w.state(c);
    expect(await set(c.ceo, null)()).toMatchObject({ overrideRate: null, rateCurrency: null });
    expect(await w.state(c)).toEqual(before);
    expect(await set(c.ceo, "8.5")()).toMatchObject({ overrideRate: "8.50", rateCurrency: "GBP" });
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "job_assignment_rate_changed", jobId, previousValue: { rate: null, currency: null },
      newValue: { workerId: c.worker.userId, rate: "8.50", currency: "GBP" }, metadata: { assignmentId },
    });
    const same = await w.state(c);
    await set(c.ceo, "8.50")();
    expect(await w.state(c)).toEqual(same);
    await set(c.ceo, null)();
    expect(h.audit(c.companyId).at(-1)).toMatchObject({ previousValue: { rate: "8.50", currency: "GBP" } });
    await set(c.ceo, "9.00")();
    const pm = await w.assignments().listAssignments(h.as(c.pm), jobId, {});
    expect(JSON.stringify(pm)).not.toMatch(/rate|(?<![0-9])9\.00(?![0-9])|(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/i);
    expect((await w.assignments().listAssignments(h.as(c.ceo), jobId, {})).data[0]).toMatchObject({ overrideRate: "9.00" });
    // Their own pay, then the job's state, then the assignment.
    await h.owner("UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1", [c.worker.userId]);
    await unchanged(c, "OWN_PAY", set({ ...c.worker, role: "ceo" }, "11.00"));
    await remove(c.pm, c, jobId, assignmentId);
    await unchanged(c, "NOT_ASSIGNED", set(c.ceo, "11.00"));
    await w.force(jobId, "scheduled", "active", "pending_closure", "closed");
    await unchanged(c, "JOB_NOT_OPEN", set(c.ceo, "11.00"));
  });
});

describe("races", () => {
  it("a profile that appears between the lock and the read counts as none", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const late = await h.user(c.companyId, "worker");
    const real = h.deps();
    const deps = {
      ...real,
      workers: {
        ...real.workers,
        async lockWorkerProfile(...args: Parameters<typeof real.workers.lockWorkerProfile>) {
          const held = await real.workers.lockWorkerProfile(...args);
          // As the owner, on its own connection: a unit cannot open inside this one.
          await h.owner(
            `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by)
             VALUES ($1, $2, 'employee', $3)`,
            [c.companyId, late.userId, c.ceo.userId],
          );
          return held;
        },
      },
    };
    const assignments = w.assignments(deps);
    const before = (await w.state(c)).rows;
    expect(await refusal(assignments.assignWorker(h.as(c.pm), jobId, { workerId: late.userId }))).toBe("NOT_ELIGIBLE");
    expect((await w.state(c)).rows).toEqual(before);
  });

  const outcomes = async (...work: Promise<unknown>[]) => (await Promise.all(work.map(refusal))).sort();

  it("two PMs put one worker on two jobs of one day: the second sees the clash", async () => {
    const c = await w.company();
    const first = await w.job(c);
    const second = await w.job(c);
    expect(await outcomes(w.assign(c.pm, first, c.worker.userId), w.assign(c.ceo, second, c.worker.userId)))
      .toEqual(["SCHEDULING_CONFLICT", "accepted"]);
  });

  it("dates move onto a job while the worker is assigned to another: one is refused", async () => {
    const c = await w.company();
    const first = await w.job(c, { scheduledDate: on(10) });
    const second = await w.job(c, { scheduledDate: on(20) });
    await w.assign(c.pm, first, c.worker.userId);
    expect(
      await outcomes(
        changeJobDates(h.deps(), h.as(c.pm), first, { scheduledDate: on(20), scheduledEndDate: null }),
        w.assign(c.ceo, second, c.worker.userId),
      ),
    ).toEqual(["SCHEDULING_CONFLICT", "accepted"]);
  });

  it("a job is reopened while its worker is assigned to another of that day: one is refused", async () => {
    const c = await w.company();
    const first = await w.job(c);
    await w.assign(c.pm, first, c.worker.userId);
    await w.force(first, "scheduled", "active", "pending_closure");
    const second = await w.job(c);
    expect(await outcomes(reopenJob(h.deps(), h.as(c.pm), first, {}), w.assign(c.ceo, second, c.worker.userId)))
      .toEqual(["SCHEDULING_CONFLICT", "accepted"]);
  });

  it("the two workers of a scheduled job are removed at once: one stays", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const one = (await w.assign(c.pm, jobId, c.worker.userId)).assignment.assignmentId;
    const two = (await w.assign(c.pm, jobId, c.worker2.userId)).assignment.assignmentId;
    await scheduleJob(h.deps(), h.as(c.pm), jobId);
    expect(await outcomes(remove(c.pm, c, jobId, one), remove(c.ceo, c, jobId, two))).toEqual(["LAST_WORKER", "accepted"]);
  });

  it("the same worker is assigned twice at once: one row", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const both = await Promise.all([w.assign(c.pm, jobId, c.worker.userId), w.assign(c.ceo, jobId, c.worker.userId)]);
    expect(both.map((r) => r.created).sort()).toEqual([false, true]);
  });
});
