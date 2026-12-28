import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../../../platform/testing/index";
import { scopeForPublicFunction, scopeOf } from "../domain/access-policy";
import { BillingAddress, ClientName, PaymentTermsDays } from "../domain/client";
import { parseCalendarDate, parseJobDates } from "../domain/calendar-date";
import { EmailAddress, PhoneNumber } from "../domain/contact-details";
import { parseClientId, parseSiteId, parseUserId, type UserId } from "../domain/ids";
import { CancellationReason, ClosureNotes, JobDescription, JobTitle } from "../domain/job";
import { parseJobId, type JobId } from "../domain/job-ids";
import { Rate } from "../domain/rate";
import { RequestNote, parseRequestId } from "../domain/requests";
import { parseScheduleWindow, scheduleBounds } from "../domain/schedule";
import { AccessNotes, Address, SiteName } from "../domain/site";
import { assignmentRepository as assignments } from "./assignment-repository";
import { clientRepository as clients } from "./client-repository";
import { rateRepository as money } from "./rate-repository";
import { jobRepository as jobs } from "./job-repository";
import { workerProfileRepository as workerProfiles } from "./profile-repository";
import { rateRepository as rates } from "./rate-repository";
import { cancellationRequestRepository as cancellations } from "./request-repository";
import { siteRepository as sites } from "./site-repository";

// Part 3.2's repositories inside real units of work, as ledger_app: scopes, paging and the grants.

let pools: TestPools;
let runner: UnitOfWorkRunner;

beforeAll(() => {
  pools = createTestPools();
  runner = createUnitOfWorkRunner({ pool: pools.app });
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

function inUnit<T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T> {
  return runner.run("operational", createSystemContext(companyId, "operational-test"), work);
}

async function user(companyId: string): Promise<UserId> {
  const id = randomUUID();
  await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, id]);
  return parseUserId("userId", id);
}

/** A company with a CEO, two PMs, two workers with profiles, a client and a site. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, otherPm, worker, mate] = [
    await user(companyId), await user(companyId), await user(companyId), await user(companyId), await user(companyId),
  ];
  const clientId = parseClientId(randomUUID());
  const siteId = parseSiteId(randomUUID());
  await inUnit(companyId, async (uow) => {
    await clients.insertClient(uow, {
      clientId,
      name: new ClientName("Acme"),
      email: new EmailAddress("a@example.test"),
      phone: new PhoneNumber("0113 1"),
      billingAddress: new BillingAddress("1 High Street"),
      paymentTermsDays: new PaymentTermsDays(0),
      createdBy: ceo,
    });
    await sites.insertSite(uow, {
      siteId,
      clientId,
      name: new SiteName("Depot"),
      address: new Address({ street: "S", city: "C", postcode: "P", country: "GB" }),
      siteType: "office",
      assignedPmId: pm,
      accessNotes: new AccessNotes("gate"),
      coordinates: null,
      createdBy: ceo,
    });
    for (const userId of [worker, mate]) {
      await workerProfiles.insertWorkerProfile(uow, { userId, classification: "employee", profileLabel: null, createdBy: ceo });
    }
  });
  const as = (role: "ceo" | "pm" | "worker", userId: UserId) => scopeOf({ role, userId, companyId });
  return {
    companyId, ceo, pm, otherPm, worker, mate, clientId, siteId,
    ceoScope: as("ceo", ceo),
    pmScope: as("pm", pm),
    otherPmScope: as("pm", otherPm),
    workerScope: as("worker", worker),
    strangerScope: scopeOf({ role: "portal", userId: worker, companyId }),
    in: <T>(work: (uow: UnitOfWork) => Promise<T>) => inUnit(companyId, work),
  };
}

type World = Awaited<ReturnType<typeof world>>;

async function job(w: World, start = "2026-03-02", end: string | null = null, pmId = w.pm): Promise<JobId> {
  const jobId = parseJobId(randomUUID());
  expect(
    await w.in((uow) =>
      jobs.insertJob(uow, {
        jobId, clientId: w.clientId, siteId: w.siteId, title: new JobTitle("Clean"), description: null,
        assignedPmId: pmId, dates: parseJobDates(start, end), createdBy: w.ceo,
      }),
    ),
  ).toBe(true);
  return jobId;
}

const assign = (w: World, jobId: JobId, workerId = w.worker) =>
  w.in((uow) => assignments.insertAssignment(uow, { jobId, workerId, assignedBy: w.ceo }));

async function move(w: World, jobId: JobId, ...statuses: ("scheduled" | "active" | "pending_closure")[]) {
  for (const status of statuses) await w.in((uow) => jobs.setJobStatus(uow, w.ceoScope, jobId, { status }));
}

const ids = (list: readonly { jobId: JobId }[]) => list.map((row) => row.jobId);

describe("jobs", () => {
  it("tells whether a user manages an open job at a site, in their company only", async () => {
    const [w, b] = [await world(), await world()];
    const has = (scope: World["pmScope"], userId = w.pm, siteId = w.siteId) =>
      w.in((uow) => jobs.hasOpenJobManagedBy(uow, scope, siteId, userId));
    const jobId = await job(w);
    expect(await has(w.pmScope)).toBe(true);
    expect(await has(w.pmScope, w.otherPm)).toBe(false);
    expect(await has(w.pmScope, w.pm, parseSiteId(randomUUID()))).toBe(false);
    expect(await b.in((uow) => jobs.hasOpenJobManagedBy(uow, b.ceoScope, w.siteId, w.pm))).toBe(false);
    await w.in((uow) =>
      jobs.setJobStatus(uow, w.ceoScope, jobId, { status: "cancelled", cancelledBy: w.ceo, reason: null }),
    );
    expect(await has(w.pmScope)).toBe(false);
    const done = await job(w);
    await move(w, done, "scheduled", "active", "pending_closure");
    expect(await has(w.pmScope)).toBe(true);
    await w.in((uow) => jobs.closeJob(uow, w.ceoScope, done, w.ceo, null));
    expect(await has(w.pmScope)).toBe(false);
  });

  it("inserts once, reads with the client's and site's names, and changes", async () => {
    const w = await world();
    const jobId = await job(w);
    const again = await w.in((uow) =>
      jobs.insertJob(uow, {
        jobId, clientId: w.clientId, siteId: w.siteId, title: new JobTitle("Other"), description: null,
        assignedPmId: w.pm, dates: parseJobDates("2026-05-01", null), createdBy: w.ceo,
      }),
    );
    expect(again).toBe(false);
    expect(await w.in((uow) => jobs.findJob(uow, w.pmScope, jobId))).toMatchObject({
      title: "Clean", status: "draft", clientName: "Acme", siteName: "Depot", scheduledDate: "2026-03-02",
      scheduledEndDate: null, siteAddress: { street: "S", city: "C", postcode: "P", country: "GB" },
    });
    await w.in(async (uow) => {
      await jobs.lockJob(uow, jobId, "no_key_update");
      await jobs.updateJob(uow, w.pmScope, jobId, {
        title: new JobTitle("New"), description: new JobDescription("a\nb"), assignedPmId: w.otherPm,
        dates: parseJobDates("2026-03-03", "2026-03-04"),
      });
    });
    await w.in((uow) => jobs.updateJob(uow, w.pmScope, jobId, { description: null }));
    expect(await w.in((uow) => jobs.findJob(uow, w.ceoScope, jobId))).toMatchObject({
      title: "New", description: null, assignedPmId: w.otherPm, scheduledEndDate: "2026-03-04",
    });
  });

  it("writes the columns each status needs", async () => {
    const w = await world();
    const jobId = await job(w);
    const read = () => w.in((uow) => jobs.findJob(uow, w.ceoScope, jobId));
    await move(w, jobId, "scheduled", "active", "pending_closure");
    expect((await read())!.completedAt).toBeInstanceOf(Date);
    await move(w, jobId, "active");
    expect((await read())!.completedAt).toBeNull();
    await move(w, jobId, "pending_closure");
    await w.in((uow) => jobs.closeJob(uow, w.ceoScope, jobId, w.ceo, new ClosureNotes("done")));
    expect(await read()).toMatchObject({ status: "closed", closedBy: w.ceo, closureNotes: "done" });

    const other = await job(w);
    await move(w, other, "scheduled", "active");
    await w.in((uow) =>
      jobs.setJobStatus(uow, w.ceoScope, other, {
        status: "cancelled", cancelledBy: w.ceo, reason: new CancellationReason("weather"),
      }),
    );
    expect(await w.in((uow) => jobs.findJob(uow, w.ceoScope, other))).toMatchObject({
      status: "cancelled", cancelledBy: w.ceo, cancellationReason: "weather",
    });
  });

  it("shows a PM every job, a worker only the open ones they hold, and another company nothing", async () => {
    const [w, b] = [await world(), await world()];
    const [held, draft, removed, notHeld] = [await job(w), await job(w), await job(w), await job(w)];
    for (const jobId of [held, draft]) await assign(w, jobId);
    const gone = await assign(w, removed);
    await w.in((uow) => assignments.removeAssignment(uow, w.ceoScope, gone, w.ceo, 3));
    await assign(w, notHeld, w.mate);
    for (const jobId of [held, removed, notHeld]) await move(w, jobId, "scheduled");

    const list = (scope: World["pmScope"]) => w.in((uow) => jobs.listJobs(uow, scope, {}, null, 50));
    for (const scope of [w.ceoScope, w.otherPmScope, scopeForPublicFunction(w.companyId)]) {
      expect(ids(await list(scope)).sort()).toEqual([held, draft, removed, notHeld].sort());
    }
    expect(ids(await list(w.workerScope))).toEqual([held]);
    expect(await list(w.strangerScope)).toEqual([]);
    for (const jobId of [draft, removed, notHeld]) {
      expect(await w.in((uow) => jobs.findJob(uow, w.workerScope, jobId))).toBeNull();
    }
    expect(await b.in((uow) => jobs.findJob(uow, b.ceoScope, held))).toBeNull();
    expect(await b.in((uow) => jobs.listJobs(uow, b.ceoScope, {}, null, 50))).toEqual([]);
    await expect(w.in((uow) => jobs.findJob(uow, b.ceoScope, held))).rejects.toThrow(/another company/);
    // A write outside the scope writes nothing and is a fault.
    await expect(
      w.in((uow) => jobs.updateJob(uow, w.strangerScope, held, { title: new JobTitle("x") })),
    ).rejects.toThrow(/wrote 0/);
  });

  it("filters, pages over equal dates, and answers the reads of other modules", async () => {
    const w = await world();
    const same = [await job(w), await job(w), await job(w)].sort();
    const later = await job(w, "2026-04-01", null, w.otherPm);
    const first = await w.in((uow) => jobs.listJobs(uow, w.ceoScope, {}, null, 2));
    const last = first[1]!;
    const rest = await w.in((uow) =>
      jobs.listJobs(uow, w.ceoScope, {}, { scheduledDate: last.scheduledDate, jobId: last.jobId }, 10),
    );
    expect(ids([...first, ...rest])).toEqual([...same, later]);

    const filtered = (filter: Parameters<typeof jobs.listJobs>[2]) =>
      w.in(async (uow) => ids(await jobs.listJobs(uow, w.ceoScope, filter, null, 50)));
    await move(w, later, "scheduled");
    expect(await filtered({ status: "scheduled" })).toEqual([later]);
    expect(await filtered({ assignedPmId: w.otherPm })).toEqual([later]);
    expect(await filtered({ clientId: w.clientId, siteId: w.siteId })).toHaveLength(4);
    await w.in((uow) =>
      jobs.setJobStatus(uow, w.ceoScope, same[0]!, { status: "cancelled", cancelledBy: w.ceo, reason: null }),
    );
    expect(await filtered({ unavailablePmIds: [w.pm] })).toEqual(same.slice(1));

    await w.in(async (uow) => {
      expect((await jobs.listJobPmIds(uow, w.ceoScope)).sort()).toEqual([w.pm, w.otherPm].sort());
      expect((await jobs.listManagedJobIds(uow, w.ceoScope, w.pm)).sort()).toEqual(same);
      expect((await jobs.listManagedJobIds(uow, w.ceoScope, w.pm, ["draft"])).sort()).toEqual(same.slice(1));
      expect(await jobs.listManagedJobIds(uow, w.ceoScope, w.pm, [])).toEqual([]);
      expect(await jobs.hasOpenJobAtSite(uow, w.ceoScope, w.siteId)).toBe(true);
      expect(await jobs.hasOpenJobAtSite(uow, w.ceoScope, parseSiteId(randomUUID()))).toBe(false);
      const contexts = await jobs.readJobContexts(uow, w.ceoScope, [later, parseJobId(randomUUID())]);
      expect(contexts).toEqual([
        { jobId: later, title: "Clean", status: "scheduled", siteId: w.siteId, assignedPmId: w.otherPm, completedAt: null },
      ]);
    });
  });

  it("lists the schedule: the window, the overdue with today, each once", async () => {
    const w = await world();
    const inWindow = await job(w, "2026-06-10", "2026-06-12");
    const spanning = await job(w, "2026-05-01", "2026-07-01");
    const overdue = await job(w, "2026-01-05");
    const pending = await job(w, "2026-01-06");
    const draft = await job(w, "2026-06-11");
    const after = await job(w, "2026-06-21");
    for (const jobId of [inWindow, spanning, overdue, pending, after]) await move(w, jobId, "scheduled");
    await move(w, pending, "active", "pending_closure");
    for (const jobId of [inWindow, overdue, draft]) await assign(w, jobId);

    const list = (today: string, filter = {}, position: Parameters<typeof jobs.listSchedule>[4] = null, limit = 50, scope = w.ceoScope) =>
      w.in(async (uow) =>
        ids(
          await jobs.listSchedule(
            uow, scope, scheduleBounds(parseScheduleWindow("2026-06-01", "2026-06-20"), parseCalendarDate("scheduledDate", today)),
            filter, position, limit,
          ),
        ),
      );
    expect(await list("2026-06-10")).toEqual([overdue, spanning, inWindow]);
    // Today outside the window: no overdue job.
    expect(await list("2026-07-10")).toEqual([spanning, inWindow]);
    expect(await list("2026-06-10", { workerId: w.worker })).toEqual([overdue, inWindow]);
    expect(await list("2026-06-10", {}, null, 50, w.workerScope)).toEqual([overdue, inWindow]);
    expect(await list("2026-06-10", { assignedPmId: w.otherPm })).toEqual([]);
    expect(await list("2026-06-10", {}, { scheduledDate: parseCalendarDate("scheduledDate", "2026-01-05"), jobId: overdue }, 1)).toEqual([
      spanning,
    ]);
  });
});

describe("assignments", () => {
  it("reads current and removed ones, crews and the last removal", async () => {
    const w = await world();
    const jobId = await job(w);
    const [mine, theirs] = [await assign(w, jobId), await assign(w, jobId, w.mate)];
    await expect(assign(w, jobId)).rejects.toMatchObject({ constraint: "job_assignments_current_key" });
    const lastRemoval = (workerId: UserId) =>
      w.in((uow) => assignments.findLastRemoval(uow, w.ceoScope, jobId, workerId));
    expect(await lastRemoval(w.worker)).toBeNull();

    await w.in(async (uow) => {
      await assignments.lockAssignment(uow, mine);
      await assignments.removeAssignment(uow, w.pmScope, mine, w.pm, 3);
    });
    await expect(w.in((uow) => assignments.removeAssignment(uow, w.pmScope, mine, w.pm, 3))).rejects.toThrow(/wrote 0/);
    const last = await lastRemoval(w.worker);
    expect(last).toEqual({ removedAt: expect.any(Date), itemsUntil: expect.any(Date) });
    const { removedAt } = last!;
    expect(await lastRemoval(w.ceo)).toBeNull();

    await w.in(async (uow) => {
      expect(await assignments.findAssignment(uow, w.ceoScope, mine)).toMatchObject({ removedBy: w.pm, removedAt });
      expect(await assignments.findCurrentAssignment(uow, w.ceoScope, jobId, w.worker)).toBeNull();
      expect(await assignments.wasEverAssigned(uow, w.ceoScope, jobId, w.worker)).toBe(true);
      expect(await assignments.wasEverAssigned(uow, w.ceoScope, jobId, w.ceo)).toBe(false);
      expect((await assignments.listCrews(uow, w.ceoScope, [jobId])).map((a) => a.assignmentId)).toEqual([theirs]);
      expect(await assignments.listOpenAssignments(uow, w.ceoScope, w.mate, 5)).toEqual([
        expect.objectContaining({
          assignmentId: theirs, jobId, workerId: w.mate, assignedBy: w.ceo,
          assignedAt: expect.any(Date), removedAt: null, removedBy: null,
        }),
      ]);
      expect(await assignments.listOpenAssignments(uow, w.ceoScope, w.worker, 5)).toEqual([]);
    });
    // Assigned again: a second row, both listed, and no last removal.
    const again = await assign(w, jobId);
    expect(await lastRemoval(w.worker)).toBeNull();
    const all = await w.in((uow) => assignments.listAssignments(uow, w.ceoScope, jobId, null, 10));
    expect(all.map((a) => a.assignmentId).sort()).toEqual([mine, theirs, again].sort());
    const paged = await w.in((uow) =>
      assignments.listAssignments(uow, w.ceoScope, jobId, { workerId: all[0]!.workerId, assignmentId: all[0]!.assignmentId }, 10),
    );
    expect(paged).toEqual(all.slice(1));
  });

  it("shows a worker their own current assignment and no crew", async () => {
    const w = await world();
    const jobId = await job(w);
    const mine = await assign(w, jobId);
    await assign(w, jobId, w.mate);
    const crew = () => w.in((uow) => assignments.listCrews(uow, w.workerScope, [jobId]));
    // A draft job is not theirs to see.
    expect(await crew()).toEqual([]);
    await move(w, jobId, "scheduled");
    expect((await crew()).map((a) => a.assignmentId)).toEqual([mine]);
    expect(await w.in((uow) => assignments.listCrews(uow, w.strangerScope, [jobId]))).toEqual([]);
  });

  it("gives a worker, on every read, their own current assignments on jobs of a held status alone", async () => {
    const w = await world();
    const [held, waiting, removedFrom, draft, closed] = [await job(w), await job(w), await job(w), await job(w), await job(w)];
    const mine = await assign(w, held);
    const other = await assign(w, held, w.mate);
    const late = await assign(w, waiting);
    const removed = await assign(w, removedFrom);
    const onDraft = await assign(w, draft);
    const onClosed = await assign(w, closed);
    await w.in((uow) => assignments.removeAssignment(uow, w.ceoScope, removed, w.ceo, 3));
    for (const jobId of [held, removedFrom]) await move(w, jobId, "scheduled");
    for (const jobId of [waiting, closed]) await move(w, jobId, "scheduled", "active", "pending_closure");
    await owner(
      "UPDATE operational.jobs SET status = 'closed', closed_at = now(), closed_by = assigned_pm_id WHERE job_id = $1",
      [closed],
    );
    const jobIds = [held, waiting, removedFrom, draft, closed];
    const pairs = [
      [held, w.worker],
      [held, w.mate],
      [waiting, w.worker],
      [removedFrom, w.worker],
      [draft, w.worker],
      [closed, w.worker],
    ] as const;
    const read = (scope: World["workerScope"]) =>
      w.in(async (uow) => {
        const found: unknown[] = [];
        const current: unknown[] = [];
        const listed: unknown[] = [];
        const ever: boolean[] = [];
        const removals: unknown[] = [];
        for (const id of [mine, other, late, removed, onDraft, onClosed]) {
          found.push((await assignments.findAssignment(uow, scope, id))?.assignmentId ?? null);
        }
        for (const [jobId, workerId] of pairs) {
          current.push((await assignments.findCurrentAssignment(uow, scope, jobId, workerId))?.assignmentId ?? null);
          ever.push(await assignments.wasEverAssigned(uow, scope, jobId, workerId));
          removals.push(await assignments.findLastRemoval(uow, scope, jobId, workerId));
        }
        for (const jobId of jobIds) {
          listed.push(...(await assignments.listAssignments(uow, scope, jobId, null, 10)).map((a) => a.assignmentId));
        }
        const crews = await assignments.listCrews(uow, scope, jobIds);
        const holdings = await assignments.listHoldings(
          uow,
          scope,
          [w.worker, w.mate],
          parseJobDates("2026-03-01", "2026-03-31"),
        );
        const open = [
          ...(await assignments.listOpenAssignments(uow, scope, w.worker, 10)),
          ...(await assignments.listOpenAssignments(uow, scope, w.mate, 10)),
        ];
        return {
          found,
          current,
          ever,
          removals,
          listed: listed.sort(),
          crews: crews.map((a) => a.assignmentId).sort(),
          holdings: holdings.map((a) => `${a.jobId} ${a.workerId}`).sort(),
          open: open.map((a) => a.assignmentId).sort(),
        };
      });

    const own = [mine, late].sort();
    expect(await read(w.workerScope)).toEqual({
      found: [mine, null, late, null, null, null],
      current: [mine, null, late, null, null, null],
      ever: [true, false, true, false, false, false],
      removals: [null, null, null, null, null, null],
      listed: own,
      crews: own,
      // A job waiting for closure holds nobody's days.
      holdings: [`${held} ${w.worker}`],
      open: own,
    });
    const nothing = {
      found: [null, null, null, null, null, null],
      current: [null, null, null, null, null, null],
      ever: [false, false, false, false, false, false],
      removals: [null, null, null, null, null, null],
      listed: [],
      crews: [],
      holdings: [],
      open: [],
    };
    expect(await read(w.strangerScope)).toEqual(nothing);
    const grace = (scope: World["workerScope"]) => w.in((uow) => assignments.listGraceJobs(uow, scope, null, 10));
    expect(await grace(w.strangerScope)).toEqual([]);
    for (const scope of [w.ceoScope, w.pmScope]) await expect(grace(scope)).rejects.toThrow("a worker's own");
    await expect(w.in((uow) => assignments.removeAssignment(uow, w.workerScope, mine, w.worker, 3))).rejects.toThrow(
      "A worker removes no assignment",
    );

    const elsewhere = scopeOf({ role: "worker", userId: w.worker, companyId: randomUUID() });
    for (const call of [
      (uow: UnitOfWork) => assignments.findAssignment(uow, elsewhere, mine),
      (uow: UnitOfWork) => assignments.findCurrentAssignment(uow, elsewhere, held, w.worker),
      (uow: UnitOfWork) => assignments.wasEverAssigned(uow, elsewhere, held, w.worker),
      (uow: UnitOfWork) => assignments.findLastRemoval(uow, elsewhere, held, w.worker),
      (uow: UnitOfWork) => assignments.listGraceJobs(uow, elsewhere, null, 10),
      (uow: UnitOfWork) => assignments.listAssignments(uow, elsewhere, held, null, 10),
      (uow: UnitOfWork) => assignments.listCrews(uow, elsewhere, [held]),
      (uow: UnitOfWork) => assignments.listHoldings(uow, elsewhere, [w.worker], parseJobDates("2026-03-01", "2026-03-31")),
      (uow: UnitOfWork) => assignments.listOpenAssignments(uow, elsewhere, w.worker, 10),
    ]) {
      await expect(w.in<unknown>(call)).rejects.toThrow("another company");
    }
  });

  it("finds the holdings that share a day, on draft, scheduled and active jobs only", async () => {
    const w = await world();
    const long = await job(w, "2026-01-01", "2026-12-31");
    const sameDay = await job(w, "2026-06-10");
    const before = await job(w, "2026-06-09");
    const done = await job(w, "2026-06-10");
    for (const jobId of [long, sameDay, before, done]) await assign(w, jobId);
    await move(w, done, "scheduled", "active", "pending_closure");
    const held = await w.in((uow) =>
      assignments.listHoldings(uow, w.ceoScope, [w.worker, w.mate], parseJobDates("2026-06-10", "2026-06-11")),
    );
    expect(ids(held)).toEqual([long, sameDay]);
    expect(held[1]).toEqual({
      workerId: w.worker, jobId: sameDay, status: "draft", dates: { start: "2026-06-10", end: null },
      removedAt: null, title: "Clean", siteName: "Depot", assignedPmId: w.pm,
    });
  });
});

describe("cancellation requests", () => {
  it("inserts once, pages newest first, counts and decides", async () => {
    const w = await world();
    const [first, second] = [await job(w), await job(w)];
    const request = (jobId: JobId, requestId = parseRequestId(randomUUID()), requestedBy = w.pm) => ({
      requestId, jobId, requestedBy, reason: new CancellationReason("why"),
    });
    const a = request(first);
    const b = request(second);
    const theirs = request(first, undefined, w.otherPm);
    for (const one of [a, b, theirs]) {
      expect(await w.in((uow) => cancellations.insertRequest(uow, one))).toBe(true);
    }
    // A used id and a second pending request for the job both insert nothing and abort nothing.
    await w.in(async (uow) => {
      expect(await cancellations.insertRequest(uow, request(second, a.requestId, w.otherPm))).toBe(false);
      expect(await cancellations.insertRequest(uow, request(first))).toBe(false);
      expect(await cancellations.hasPendingRequest(uow, w.pmScope, w.pm, first)).toBe(true);
      expect(await cancellations.listRequestTimes(uow, w.pmScope, w.pm, new Date(0))).toHaveLength(2);
      expect(await cancellations.listRequestTimes(uow, w.pmScope, w.pm, new Date("2999-01-01"))).toEqual([]);
    });

    const page = await w.in((uow) => cancellations.listRequests(uow, w.ceoScope, {}, null, 2));
    expect(page.map((r) => r.requestId)).toEqual([theirs.requestId, b.requestId]);
    const last = page[1]!;
    const rest = await w.in((uow) =>
      cancellations.listRequests(uow, w.ceoScope, {}, { requestedAt: last.position, requestId: last.requestId }, 10),
    );
    expect(rest.map((r) => r.requestId)).toEqual([a.requestId]);

    expect(await w.in((uow) => cancellations.listRequests(uow, w.pmScope, {}, null, 10))).toHaveLength(2);
    expect(await w.in((uow) => cancellations.findRequest(uow, w.pmScope, theirs.requestId))).toBeNull();
    expect(await w.in((uow) => cancellations.findRequest(uow, w.workerScope, a.requestId))).toBeNull();

    await w.in(async (uow) => {
      await cancellations.lockRequest(uow, a.requestId);
      await cancellations.decideRequest(uow, w.ceoScope, a.requestId, {
        status: "declined", decidedBy: w.ceo, note: new RequestNote("no"),
      });
    });
    expect(await w.in((uow) => cancellations.findRequest(uow, w.pmScope, a.requestId))).toMatchObject({
      status: "declined", decidedBy: w.ceo, decisionNote: "no", decidedAt: expect.any(Date),
    });
    expect(await w.in((uow) => cancellations.listRequests(uow, w.ceoScope, { status: "declined" }, null, 10))).toHaveLength(1);
  });
});

describe("special rates and rate requests", () => {
  it("adds special rates and lists them oldest first, a removal included", async () => {
    const w = await world();
    const jobId = await job(w);
    const set = (rate: Rate | null) =>
      w.in((uow) => money.insertSpecialRate(uow, { jobId, workerId: w.worker, rate, setBy: w.ceo }));
    const first = await set(new Rate("20"));
    const second = await set(null);
    const rows = await w.in((uow) => money.listSpecialRates(uow, jobId, [w.worker, w.mate]));
    expect(rows.map((r) => [r.jobRateId, r.rate?.value ?? null])).toEqual([[first, "20.00"], [second, null]]);
    expect(rows[0]!.setAtMicros).toBeLessThanOrEqual(rows[1]!.setAtMicros);
    expect(await w.in((uow) => money.listSpecialRates(uow, jobId, []))).toEqual([]);
    await expect(w.in((uow) => money.listSpecialRates(uow, jobId, Array(201).fill(w.worker)))).rejects.toThrow(/200/);
  });

  it("inserts a request once, finds its pending twin, and links the rate on approval", async () => {
    const w = await world();
    const [first, second] = [await job(w), await job(w)];
    const request = (kind: "normal" | "special", jobId: JobId) => ({
      requestId: parseRequestId(randomUUID()), kind, jobId, workerId: w.worker, amount: new Rate("21.5"),
      note: new RequestNote("good"), requestedBy: w.pm,
    });
    const normal = request("normal", first);
    const special = request("special", first);
    await w.in(async (uow) => {
      expect(await money.insertRateRequest(uow, normal)).toBe(true);
      expect(await money.insertRateRequest(uow, special)).toBe(true);
      expect(await money.insertRateRequest(uow, { ...request("special", second), requestId: normal.requestId })).toBe(false);
      expect(await money.insertRateRequest(uow, request("normal", second))).toBe(false);
      expect(await money.insertRateRequest(uow, request("special", first))).toBe(false);
      const pending = (kind: "normal" | "special", jobId: JobId) =>
        money.hasPendingRateRequest(uow, w.pmScope, w.pm, { kind, jobId, workerId: w.worker });
      expect(await pending("normal", second)).toBe(true);
      expect(await pending("special", first)).toBe(true);
      expect(await pending("special", second)).toBe(false);
      expect(await money.listRateRequestTimes(uow, w.pmScope, w.pm, new Date(0))).toHaveLength(2);
    });

    const newest = await w.in((uow) => money.listRateRequests(uow, w.pmScope, {}, null, 1));
    expect(newest[0]).toMatchObject({ requestId: special.requestId, currency: "GBP", status: "pending", note: "good" });
    expect(newest[0]!.amount.value).toBe("21.50");
    const older = await w.in((uow) =>
      money.listRateRequests(uow, w.pmScope, {}, { requestedAt: newest[0]!.position, requestId: special.requestId }, 10),
    );
    expect(older.map((r) => r.requestId)).toEqual([normal.requestId]);
    expect(await w.in((uow) => money.listRateRequests(uow, w.otherPmScope, {}, null, 10))).toEqual([]);
    expect(await w.in((uow) => money.findRateRequest(uow, w.workerScope, normal.requestId))).toBeNull();

    await w.in((uow) => rates.insertBaseRate(uow, { workerId: w.worker, rate: new Rate("21.5"), setBy: w.ceo }));
    const [base] = await w.in((uow) => rates.listBaseRates(uow, [w.worker]));
    await w.in(async (uow) => {
      await money.lockRateRequest(uow, normal.requestId);
      await money.decideRateRequest(uow, w.ceoScope, normal.requestId, {
        status: "approved", decidedBy: w.ceo, note: null, rateId: base!.rateId, jobRateId: null,
      });
    });
    expect(await w.in((uow) => money.findRateRequest(uow, w.ceoScope, normal.requestId))).toMatchObject({
      status: "approved", rateId: base!.rateId, jobRateId: null, decisionNote: null,
    });
    expect(await w.in((uow) => money.listRateRequests(uow, w.ceoScope, { status: "pending" }, null, 10))).toHaveLength(1);
  });
});
