import { describe, expect, it } from "vitest";
import { createAssignmentRateUseCases } from "./application/assignment-rate-service";
import { createAssignmentViews } from "./application/assignment-view";
import { createHeldHoursUseCases } from "./application/held-hours-service";
import { createHeldDetail } from "./application/held-hours-view";
import * as jobService from "./application/job-service";
import { createJobClosureProvider } from "./dependencies";
import type { ShiftEnded, ShiftEndedInput } from "./application/ports";
import { createArchivedWork } from "./application/reactivation-view";
import { createShiftEnd } from "./application/shift-end";
import { createRequestUseCases } from "./application/request-service";
import { createShiftRecordReader } from "./application/shift-record";
import { createShiftUseCases, listJobShifts } from "./application/shift-service";
import { createWorkerShiftQueries } from "./application/worker-shift-query-service";
import { createWorkerShiftUseCases } from "./application/worker-shift-service";
import { scopeForPublicFunction } from "./domain/access-policy";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { heldShiftRepository } from "./infrastructure/held-shift-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { pmProfileRepository, workerProfileRepository } from "./infrastructure/profile-repository";
import { rateRepository } from "./infrastructure/rate-repository";
import { shiftRepository } from "./infrastructure/shift-repository";
import { siteRepository } from "./infrastructure/site-repository";
import { listOpenShifts } from "./index";
import { jobWorld, on } from "./jobs-fixture.test";
import { operationalHarness, portFakes, refusal, uuid, type Person } from "./use-case-harness.test";

/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const RATE_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;

// UC3-29 to 33, 44 and 45 with their races, against the real database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

const port = { calls: [] as ShiftEndedInput[], failing: false, answered: "" };
const timesheets: ShiftEnded = {
  async onShiftEnded(_uow, shift) {
    if (port.failing) throw new Error("planted port failure");
    port.calls.push(shift);
    return (port.answered = uuid());
  },
};
const limited: string[] = [];
const intake = (hook: ShiftEnded = timesheets) => ({
  deps: h.deps(),
  finish: createShiftEnd(h.deps(), rateRepository, hook),
  limitLog: (userId: string) => limited.push(userId),
});
const own = () => createWorkerShiftUseCases(intake());
const managed = () => createShiftUseCases(intake());
const held = (hook?: ShiftEnded) =>
  createHeldHoursUseCases(h.deps(), createHeldDetail(h.deps(), rateRepository), intake(hook).finish);
const myShifts = (who: Person) => createWorkerShiftQueries(h.deps()).listMyShifts(h.as(who), {});

/** A device's time, some hours ago. */
const ago = (hours: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - hours * 3_600_000).toISOString();

const start = (who: Person, jobId: string, shiftId = uuid(), startedAt = ago(3)) =>
  own().recordShift(h.as(who), { shiftId, jobId, startedAt, offlineQueued: false });
const completed = (who: Person, jobId: string, shiftId: string, startedAt: string, endedAt: string) =>
  own().recordShift(h.as(who), { shiftId, jobId, startedAt, endedAt, breakMinutes: 30, offlineQueued: true });
const end = (who: Person, shiftId: string, endedAt: string, breakMinutes = 0) =>
  own().endShift(h.as(who), shiftId, { endedAt, breakMinutes, offlineQueued: false });
const enter = (who: Person, jobId: string, workerId: string, shiftId: string, startedAt: string, endedAt: string) =>
  managed().enterShift(h.as(who), jobId, {
    shiftId,
    workerId,
    startedAt,
    endedAt,
    breakMinutes: 0,
    reason: "Phone was flat",
  });
const close = (who: Person, jobId: string, shiftId: string, endedAt: string, reason = "Left site") =>
  managed().closeShift(h.as(who), jobId, shiftId, { endedAt, breakMinutes: 0, reason });

let day = 100;
/** A scheduled job of the PM's with the first worker on it. */
async function scene(c: Company, ...statuses: Parameters<typeof w.force>[1][]) {
  port.calls.length = 0;
  port.failing = false;
  const jobId = await w.job(c, { scheduledDate: on((day += 1)) });
  await w.assign(c.pm, jobId, c.worker.userId);
  await w.force(jobId, "scheduled", ...statuses);
  return jobId;
}
const finished = async (c: Company) => scene(c, "active", "pending_closure", "closed");

const statusOf = async (jobId: string) =>
  (await h.owner<{ status: string }>("SELECT status FROM operational.jobs WHERE job_id = $1", [jobId]))[0]!.status;
const shiftRows = (c: Company) =>
  h.owner("SELECT * FROM operational.shifts WHERE company_id = $1 ORDER BY shift_id", [c.companyId]);
const heldRows = (c: Company) =>
  h.owner("SELECT * FROM operational.held_shifts WHERE company_id = $1 ORDER BY shift_id", [c.companyId]);
const state = async (c: Company) => ({
  shifts: await shiftRows(c),
  held: await heldRows(c),
  audit: h.audit(c.companyId).length,
  events: h.events(c.companyId).length,
});
async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
  const before = await state(c);
  expect(await refusal(work())).toBe(expected);
  expect(await state(c)).toEqual(before);
}
const entryTypes = (c: Company, id: string) =>
  h.audit(c.companyId).filter((entry) => entry.sourceObjectId === id).map((entry) => entry.entryType);
const noMoney = (answer: unknown) => expect(JSON.stringify(answer)).not.toMatch(/(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])|"rate/i);

describe("a worker's shift", () => {
  it("starts a scheduled job, is replayed, ends once and takes the port with its rate", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const shiftId = uuid();
    const at = ago(3);
    const made = await start(c.worker, jobId, shiftId, at);
    expect(made).toMatchObject({ created: true, shift: { status: "in_progress", endedAt: null, late: null } });
    noMoney(made);
    expect(await statusOf(jobId)).toBe("active");
    expect(entryTypes(c, shiftId)).toEqual(["shift_started"]);
    expect(entryTypes(c, jobId).slice(-1)).toEqual(["job_activated"]);
    expect(h.events(c.companyId).slice(-2).map((event) => event.eventType)).toEqual(["JobActivated", "ShiftStarted"]);
    const before = await state(c);
    expect((await start(c.worker, jobId, shiftId, at)).created).toBe(false);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "SHIFT_ALREADY_OPEN", () => start(c.worker, jobId));
    await unchanged(c, "SHIFT_KEY_REUSED", () => start(c.worker, jobId, shiftId, ago(2)));
    await unchanged(c, "NOT_FOUND", () => start(c.worker2, jobId, shiftId, at));
    await unchanged(c, "TIME_IN_FUTURE", () => end(c.worker, shiftId, ago(-1)));
    await unchanged(c, "INVALID_INTERVAL", () => end(c.worker, shiftId, at));
    await unchanged(c, "NOT_FOUND", () => end(c.worker2, shiftId, ago(1)));
    port.failing = true;
    await unchanged(c, "Error", () => end(c.worker, shiftId, ago(1)));
    port.failing = false;
    // Hours never end without a timesheet: no id is a fault.
    const none = intake({ onShiftEnded: async () => null as unknown as string });
    const sent = { endedAt: ago(1), breakMinutes: 0, offlineQueued: false };
    await unchanged(c, "Error", () => createWorkerShiftUseCases(none).endShift(h.as(c.worker), shiftId, sent));

    const ended = ago(1);
    const answer = await end(c.worker, shiftId, ended);
    expect(answer).toMatchObject({ status: "ended", endedAt: new Date(ended) });
    noMoney(answer);
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]).toMatchObject({
      shiftId,
      jobId,
      workerId: c.worker.userId,
      rate: "7391.17",
      rateCurrency: "GBP",
      rateSource: "worker_profile",
      rateSetBy: c.ceo.userId,
      removedAt: null,
      pmClosed: false,
      lateAcceptance: null,
    });
    expect(entryTypes(c, shiftId)).toEqual(["shift_started", "shift_ended_timesheet_created"]);
    const entry = h.audit(c.companyId).find((e) => e.sourceObjectId === shiftId && e.entryType === "shift_ended_timesheet_created");
    expect(entry).toMatchObject({ destinationObjectType: "Timesheet", destinationObjectId: port.answered });
    expect(entry).not.toHaveProperty("metadata");
    expect(JSON.stringify([h.audit(c.companyId).filter((e) => e.sourceObjectId === shiftId), h.events(c.companyId)])).not.toMatch(RATE_MARK);
    const after = await state(c);
    await end(c.worker, shiftId, ended);
    expect(await state(c)).toEqual(after);
    await unchanged(c, "SHIFT_ALREADY_ENDED", () => end(c.worker, shiftId, ago(2)));

    const record = createShiftRecordReader(h.deps(), rateRepository);
    const read = await h.deps().run(h.as(c.ceo), (uow) => record(uow, shiftId));
    expect(read).toMatchObject({ rateSource: "worker_profile", rateSetBy: c.ceo.userId, lateAcceptance: null });
    expect(read).not.toHaveProperty("rate");
    const page = await listJobShifts(h.deps(), h.as(c.otherPm), jobId, { status: "ended" });
    expect(page.data.map((shift) => shift.shiftId)).toEqual([shiftId]);
    noMoney(page);
  });

  it("is taken as a completed record: ends the open shift, and after removal lands on the old assignment", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const open = uuid();
    const at = ago(5);
    await start(c.worker, jobId, open, at);
    expect((await completed(c.worker, jobId, open, at, ago(4))).created).toBe(false);
    expect(port.calls).toHaveLength(1);
    expect((await myShifts(c.worker)).data[0]).toMatchObject({ status: "ended", breakMinutes: 30, offlineQueued: true });

    await w.assign(c.pm, jobId, c.worker2.userId);
    const assignment = (await h.owner<{ assignment_id: string }>(
      "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2",
      [jobId, c.worker.userId],
    ))[0]!;
    // Worked while assigned, sent after the removal.
    const worked = (await databaseNow()).toISOString();
    await w.assignments().removeWorker(h.as(c.pm), jobId, assignment.assignment_id);
    await unchanged(c, "NOT_ASSIGNED", () => start(c.worker, jobId));
    const late = uuid();
    const made = await own().recordShift(h.as(c.worker), {
      shiftId: late,
      jobId,
      startedAt: worked,
      endedAt: ago(-0.05),
      offlineQueued: true,
    });
    expect(made.created).toBe(true);
    expect(port.calls[1]).toMatchObject({ assignmentId: assignment.assignment_id, removedAt: expect.any(Date) });
  });
});

describe("a manager's hand entry and close", () => {
  it("is refused for one's own pay, another PM and an unknown worker; repeats must match", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const [shiftId, from, to] = [uuid(), ago(4), ago(2)];
    await unchanged(c, "FORBIDDEN", () => enter(c.otherPm, jobId, c.worker.userId, shiftId, from, to));
    await unchanged(c, "OWN_PAY", () => enter(c.pm, jobId, c.pm.userId, shiftId, from, to));
    await unchanged(c, "NOT_FOUND", () => enter(c.pm, jobId, uuid(), shiftId, from, to));
    await unchanged(c, "NOT_ASSIGNED", () => enter(c.pm, jobId, c.worker2.userId, shiftId, from, to));
    const made = await enter(c.pm, jobId, c.worker.userId, shiftId, from, to);
    expect(made).toMatchObject({ created: true, record: { status: "ended", pmClosed: true, offlineQueued: false } });
    noMoney(made);
    expect(await statusOf(jobId)).toBe("active");
    expect(entryTypes(c, shiftId)).toEqual(["shift_recorded_manually", "shift_ended_timesheet_created"]);
    expect(port.calls[0]).toMatchObject({ pmClosed: true, pmClosedBy: c.pm.userId, pmCloseReason: "Phone was flat" });
    expect((await enter(c.pm, jobId, c.worker.userId, shiftId, from, to)).created).toBe(false);
    await unchanged(c, "SHIFT_KEY_REUSED", () => enter(c.pm, jobId, c.worker.userId, shiftId, from, ago(1)));
    await unchanged(c, "SHIFT_KEY_REUSED", () => enter(c.ceo, jobId, c.worker.userId, shiftId, from, to));
  });

  it("closes an open shift once, and what is open blocks closure and removal", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const shiftId = uuid();
    await start(c.worker, jobId, shiftId);
    await unchanged(c, "SHIFT_IN_PROGRESS", () =>
      jobService.declarePendingClosure(h.deps(), h.as(c.pm), jobId),
    );
    const archived = createArchivedWork(
      {
        jobs: jobRepository,
        assignments: assignmentRepository,
        sites: siteRepository,
        workers: workerProfileRepository,
        pmProfiles: pmProfileRepository,
        shifts: shiftRepository,
      },
      rateRepository,
    );
    const work = await h.deps().run(h.as(c.ceo), (uow) => archived(uow, c.worker.userId));
    expect(work.openShift).toMatchObject({ shiftId });
    await unchanged(c, "FORBIDDEN", () => close(c.otherPm, jobId, shiftId, ago(1)));
    await unchanged(c, "NOT_FOUND", () => close(c.pm, jobId, uuid(), ago(1)));
    const at = ago(1);
    expect(await close(c.pm, jobId, shiftId, at)).toMatchObject({ status: "ended", pmClosed: true });
    expect(entryTypes(c, shiftId)).toEqual(["shift_started", "shift_pm_closed", "shift_ended_timesheet_created"]);
    const after = await state(c);
    await close(c.pm, jobId, shiftId, at);
    expect(await state(c)).toEqual(after);
    await unchanged(c, "SHIFT_ALREADY_ENDED", () => close(c.pm, jobId, shiftId, at, "Another reason"));
    await unchanged(c, "SHIFT_ALREADY_ENDED", () => end(c.worker, shiftId, at));
  });
});

describe("held hours", () => {
  it("are held on a finished job, and nothing accepts them without the port", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const [shiftId, from, to] = [uuid(), ago(4), ago(2)];
    await unchanged(c, "JOB_NOT_OPEN", () => start(c.worker, jobId));
    const made = await completed(c.worker, jobId, shiftId, from, to);
    expect(made).toMatchObject({ created: true, shift: { status: "ended", late: "held", lateDecisionReason: null } });
    noMoney(made);
    expect(await shiftRows(c)).toEqual([]);
    expect(entryTypes(c, shiftId)).toEqual(["late_hours_held"]);
    expect(h.events(c.companyId).filter((event) => event.eventType.startsWith("Shift"))).toEqual([]);
    expect((await completed(c.worker, jobId, shiftId, from, to)).created).toBe(false);
    expect((await end(c.worker, shiftId, to, 30)).late).toBe("held");
    await unchanged(c, "SHIFT_ALREADY_ENDED", () => end(c.worker, shiftId, ago(1)));

    const pmView = await held().getHeldHours(h.as(c.pm), shiftId);
    expect(pmView).not.toHaveProperty("rate");
    expect(pmView).not.toHaveProperty("decisionReason");
    const detail = await held().getHeldHours(h.as(c.ceo), shiftId);
    // Two hours less half an hour.
    expect(detail).toMatchObject({ rate: "7391.17", value: "11086.76", jobStatus: "closed", overlaps: [] });

    const accept = (hook?: ShiftEnded) => held(hook).acceptHeldHours(h.as(c.ceo), shiftId, { reason: "Checked" });
    await unchanged(c, "APPROVAL_UNAVAILABLE", () => accept(portFakes().shiftEnded));
    port.failing = true;
    await unchanged(c, "Error", () => accept());
    port.failing = false;
    // No id is a fault, at an acceptance as at any shift end.
    const none = { onShiftEnded: async () => null as unknown as string };
    await unchanged(c, "Error", () => accept(none));
    await unchanged(c, "FORBIDDEN", () => held().acceptHeldHours(h.as(c.pm), shiftId, { reason: "No" }));

    const other = uuid();
    const overlap = [other];
    const accepted = await held().acceptHeldHours(h.as(c.ceo), shiftId, { reason: "Checked", confirmedOverlaps: overlap });
    expect(accepted).toMatchObject({ status: "accepted", decisionReason: "Checked" });
    const call = port.calls[0]!;
    expect(call.lateAcceptance).toEqual({
      heldShiftId: shiftId,
      acceptedBy: c.ceo.userId,
      acceptedAt: accepted.decidedAt,
      confirmedOverlaps: overlap,
    });
    expect(call.startReceivedAt).toEqual(call.endReceivedAt);
    // The answer is the record as it now reads, and the record names who accepted it.
    expect(await held().getHeldHours(h.as(c.ceo), shiftId)).toEqual(accepted);
    const record = createShiftRecordReader(h.deps(), rateRepository);
    expect((await h.deps().run(h.as(c.ceo), (uow) => record(uow, shiftId)))!.lateAcceptance).toEqual({
      heldShiftId: shiftId,
      acceptedBy: c.ceo.userId,
      acceptedAt: accepted.decidedAt,
    });
    expect(await statusOf(jobId)).toBe("closed");
    expect(entryTypes(c, shiftId)).toEqual([
      "late_hours_held",
      "late_hours_accepted",
      "shift_started",
      "shift_ended_timesheet_created",
    ]);
    const [heldEntry, ...acceptance] = h.audit(c.companyId).filter((entry) => entry.sourceObjectId === shiftId);
    expect(heldEntry!.previousValue ?? null).toBeNull();
    expect(acceptance[0]).toMatchObject({ previousValue: { status: "held" }, newValue: { status: "accepted" } });
    expect(acceptance.map((entry) => entry.metadata)).toEqual(
      acceptance.map(() => ({ recordedBy: c.worker.userId })),
    );
    const after = await state(c);
    await accept();
    expect(await state(c)).toEqual(after);
    expect(port.calls).toHaveLength(1);
    await unchanged(c, "ALREADY_DECIDED", () => held().declineHeldHours(h.as(c.ceo), shiftId, { reason: "No" }));
    expect((await myShifts(c.worker)).data).toEqual([
      expect.objectContaining({ shiftId, late: "accepted", lateDecisionReason: null }),
    ]);
    expect((await completed(c.worker, jobId, shiftId, from, to)).shift.late).toBe("accepted");
  });

  it("show the CEO the declined record of the same hours, asking nothing of it", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const [first, again, startedAt, endedAt] = [uuid(), uuid(), ago(4), ago(2)];
    await enter(c.pm, jobId, c.worker.userId, first, startedAt, endedAt);
    await held().declineHeldHours(h.as(c.ceo), first, { reason: "Not on site" });
    await enter(c.pm, jobId, c.worker.userId, again, startedAt, endedAt);

    const detail = await held().getHeldHours(h.as(c.ceo), again);
    expect(detail).toMatchObject({ overlaps: [{ shiftId: first, status: "declined" }] });
    // Never the record itself, a declined one's included.
    expect(await held().getHeldHours(h.as(c.ceo), first)).toMatchObject({ overlaps: [{ shiftId: again, status: "held" }] });
    expect(await held().acceptHeldHours(h.as(c.ceo), again, { reason: "Checked" })).toMatchObject({ status: "accepted" });
  });

  it("typed by a PM are declined with the reason the worker then reads", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const shiftId = uuid();
    const made = await enter(c.pm, jobId, c.worker.userId, shiftId, ago(4), ago(2));
    expect(made).toMatchObject({ created: true, record: { status: "held", entryReason: "Phone was flat" } });
    noMoney(made);
    const declined = await held().declineHeldHours(h.as(c.ceo), shiftId, { reason: "Not on site" });
    expect(declined).toMatchObject({ status: "declined", decisionReason: "Not on site" });
    expect(h.audit(c.companyId).at(-1)).toMatchObject({
      entryType: "late_hours_declined",
      previousValue: { status: "held" },
      newValue: {
        workerId: c.worker.userId,
        startedAt: expect.any(String),
        endedAt: expect.any(String),
        breakMinutes: 0,
        status: "declined",
      },
      metadata: { recordedBy: c.pm.userId },
    });
    expect(port.calls).toEqual([]);
    expect((await myShifts(c.worker)).data).toEqual([
      expect.objectContaining({ late: "declined", lateDecisionReason: "Not on site", pmClosed: true }),
    ]);
    const list = await held().listHeldHours(h.as(c.pm), { status: "declined", jobId });
    expect(list.data.map((record) => record.shiftId)).toEqual([shiftId]);
    expect(JSON.stringify(list)).not.toMatch(/Not on site|(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/);
  });
});

const assignmentOf = async (jobId: string, workerId: string) =>
  (await h.owner<{ assignment_id: string }>(
    "SELECT assignment_id FROM operational.job_assignments WHERE job_id = $1 AND worker_id = $2",
    [jobId, workerId],
  ))[0]!.assignment_id;
const databaseNow = async () =>
  (await h.owner<{ now: Date }>("SELECT date_trunc('milliseconds', clock_timestamp()) AS now"))[0]!.now;
const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

/** The worker, made a CEO since: the assignment and hours stay theirs. */
async function promoted(c: Company): Promise<Person> {
  await h.owner("UPDATE identity.user_roles SET role = 'ceo' WHERE user_id = $1", [c.worker.userId]);
  return { ...c.worker, role: "ceo" };
}

describe("pricing, activation, overlaps and own pay", () => {
  it("prices a late upload by the special rate in force at its end", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const rates = createAssignmentRateUseCases(h.deps(), rateRepository, createAssignmentViews(h.deps(), rateRepository));
    const assignmentId = await assignmentOf(jobId, c.worker.userId);
    const special = (rate: string) => rates.setSpecialRate(h.as(c.ceo), jobId, assignmentId, { rate });
    await special("9.00");
    await pause();
    const worked = await databaseNow();
    await pause();
    await special("11.00");
    const shiftId = uuid();
    await own().recordShift(h.as(c.worker), {
      shiftId,
      jobId,
      startedAt: new Date(worked.getTime() - 3_600_000).toISOString(),
      endedAt: worked.toISOString(),
      offlineQueued: true,
    });
    const source = { rateSource: "job_assignment_override", rateSetBy: c.ceo.userId };
    expect(port.calls[0]).toMatchObject({ rate: "9.00", ...source });
    const record = createShiftRecordReader(h.deps(), rateRepository);
    expect(await h.deps().run(h.as(c.ceo), (uow) => record(uow, shiftId))).toMatchObject(source);
  });

  it("activates a scheduled job from the record of a worker removed since", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    await w.assign(c.pm, jobId, c.worker2.userId);
    const worked = (await databaseNow()).toISOString();
    await w.assignments().removeWorker(h.as(c.pm), jobId, await assignmentOf(jobId, c.worker.userId));
    await own().recordShift(h.as(c.worker), {
      shiftId: uuid(),
      jobId,
      startedAt: worked,
      endedAt: ago(-0.05),
      offlineQueued: true,
    });
    expect(await statusOf(jobId)).toBe("active");
  });

  it("names who recorded each overlapping record", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const worked = uuid();
    await completed(c.worker, jobId, worked, ago(30), ago(28));
    await w.force(jobId, "pending_closure", "closed");
    const late = uuid();
    await completed(c.worker, jobId, late, ago(29), ago(27));
    const detail = await held().getHeldHours(h.as(c.ceo), late);
    expect(detail).toMatchObject({
      overlapsTruncated: false,
      overlaps: [{ shiftId: worked, status: "ended", recordedBy: { userId: c.worker.userId, archived: false } }],
    });
  });

  it("refuses a close of one's own shift", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const shiftId = uuid();
    await start(c.worker, jobId, shiftId);
    const self = await promoted(c);
    await unchanged(c, "OWN_PAY", () => close(self, jobId, shiftId, ago(1)));
  });

  it("refuses a decision on one's own held hours", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const shiftId = uuid();
    await completed(c.worker, jobId, shiftId, ago(4), ago(2));
    const self = await promoted(c);
    await unchanged(c, "OWN_PAY", () => held().acceptHeldHours(h.as(self), shiftId, { reason: "Mine" }));
    await unchanged(c, "OWN_PAY", () => held().declineHeldHours(h.as(self), shiftId, { reason: "Mine" }));
    expect(port.calls).toEqual([]);
  });
});

describe("another PM's shift, hand entries held and accepted, and what the reads answer", () => {
  it("is not found through one's own job", async () => {
    const c = await w.company();
    const mine = await scene(c);
    const theirs = await w.job(c, { scheduledDate: on((day += 1)), assignedPmId: c.otherPm.userId }, c.ceo);
    await w.assign(c.otherPm, theirs, c.worker2.userId);
    await w.force(theirs, "scheduled");
    const shiftId = uuid();
    await start(c.worker2, theirs, shiftId);
    await unchanged(c, "NOT_FOUND", () => close(c.pm, mine, shiftId, ago(1)));
  });

  it("writes a hand entry's path when its held hours are accepted", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const shiftId = uuid();
    await enter(c.pm, jobId, c.worker.userId, shiftId, ago(4), ago(2));
    await held().acceptHeldHours(h.as(c.ceo), shiftId, { reason: "Checked" });
    expect(entryTypes(c, shiftId)).toEqual([
      "late_hours_held",
      "late_hours_accepted",
      "shift_recorded_manually",
      "shift_ended_timesheet_created",
    ]);
    const entries = h.audit(c.companyId).filter((entry) => entry.sourceObjectId === shiftId);
    expect(entries.map((entry) => entry.metadata)).toEqual(entries.map(() => ({ recordedBy: c.pm.userId })));
    expect(port.calls[0]).toMatchObject({
      pmClosed: true,
      pmClosedBy: c.pm.userId,
      pmCloseReason: "Phone was flat",
      recordedBy: c.pm.userId,
    });
  });

  it("counts held records towards the hand-entry limit and answers a repeat at it", async () => {
    const c = await w.company();
    const done = await finished(c);
    const [typed, from, to] = [uuid(), ago(4), ago(2)];
    await enter(c.pm, done, c.worker.userId, typed, from, to);
    const jobId = await scene(c, "active");
    await h.owner(
      `WITH made AS (
         INSERT INTO operational.shift_keys (company_id, shift_id)
         SELECT $1, gen_random_uuid() FROM generate_series(1, 199) RETURNING shift_id)
       INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
                                       ended_at, offline_queued, recorded_by, end_received_at, pm_closed,
                                       pm_closed_by, pm_close_reason)
       SELECT a.company_id, made.shift_id, a.assignment_id, a.job_id, a.worker_id, 'ended', now() - interval '2 hours',
              now() - interval '1 hour', false, $3, now(), true, $3, 'Typed'
         FROM made, operational.job_assignments a WHERE a.job_id = $2`,
      [c.companyId, jobId, c.pm.userId],
    );
    await unchanged(c, "SHIFT_LIMIT", () => enter(c.pm, jobId, c.worker.userId, uuid(), ago(3), ago(2)));
    expect((await enter(c.pm, done, c.worker.userId, typed, from, to)).created).toBe(false);
  });

  it("gives the second page of each list by its cursor", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const worked = [uuid(), uuid()];
    await completed(c.worker, jobId, worked[0]!, ago(30), ago(29));
    await completed(c.worker, jobId, worked[1]!, ago(20), ago(19));
    await w.force(jobId, "pending_closure", "closed");
    const waiting = [uuid(), uuid()];
    for (const [i, shiftId] of waiting.entries()) await completed(c.worker, jobId, shiftId, ago(9 - i * 2), ago(8 - i * 2));

    const both = async (
      list: (query: Record<string, string>) => Promise<{
        readonly data: readonly { readonly shiftId: string }[];
        readonly pagination: { readonly nextCursor: string | null };
      }>,
    ) => {
      const first = await list({ limit: "1" });
      const second = await list({ limit: "1", cursor: first.pagination.nextCursor! });
      return [first.data[0]!.shiftId, second.data[0]!.shiftId].sort();
    };
    expect(await both((query) => listJobShifts(h.deps(), h.as(c.pm), jobId, query))).toEqual([...worked].sort());
    expect(await both((query) => held().listHeldHours(h.as(c.pm), query))).toEqual([...waiting].sort());
    const mine = await both((query) => createWorkerShiftQueries(h.deps()).listMyShifts(h.as(c.worker), query));
    expect(new Set(mine).size).toBe(2);
  });

  it("counts the open shift for a cancellation and the public list, and lets another worker be removed", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await w.assign(c.pm, jobId, c.worker2.userId);
    const shiftId = uuid();
    await start(c.worker, jobId, shiftId);
    const requests = createRequestUseCases(h.deps(), rateRepository, () => {});
    const requestId = uuid();
    await requests.createCancellationRequest(h.as(c.pm), { requestId, jobId, reason: "Client pulled out" });
    const read = await requests.getCancellationRequest(h.as(c.ceo), requestId);
    expect(read).toMatchObject({ current: { shiftsInProgress: 1 } });
    const listed = await h
      .deps()
      .run(h.as(c.ceo), (uow) => listOpenShifts(uow, { jobIds: [jobId, "x"], workerIds: [] }));
    expect(listed).toEqual([{ shiftId, jobId, workerId: c.worker.userId }]);
    await w.assignments().removeWorker(h.as(c.pm), jobId, await assignmentOf(jobId, c.worker2.userId));
  });
});

describe("late hours of a removed worker", () => {
  it("are refused on an open job and held on a closed or cancelled one, on the latest assignment", async () => {
    for (const ending of ["closed", "cancelled"] as const) {
      const c = await w.company();
      const jobId = await scene(c, "active");
      await w.assign(c.pm, jobId, c.worker2.userId);
      const assignmentId = await assignmentOf(jobId, c.worker.userId);
      await w.assignments().removeWorker(h.as(c.pm), jobId, assignmentId);
      await pause();
      const startedAt = (await databaseNow()).toISOString();
      const send = (shiftId: string) =>
        own().recordShift(h.as(c.worker), { shiftId, jobId, startedAt, endedAt: ago(-0.05), offlineQueued: true });
      await unchanged(c, "NOT_ASSIGNED", () => send(uuid()));
      if (ending === "closed") await w.force(jobId, "pending_closure", "closed");
      else await jobService.cancelJob(h.deps(), h.as(c.ceo), jobId, { reason: "Pulled" });
      const made = await send(uuid());
      expect(made).toMatchObject({ created: true, shift: { late: "held" } });
      expect((await heldRows(c))[0]).toMatchObject({ assignment_id: assignmentId });
    }
  });
});

describe("a shift of held hours", () => {
  it("is refused at commit unless the same unit accepts them, as an ordinary error", async () => {
    const c = await w.company();
    const jobId = await finished(c);
    const shiftId = uuid();
    await completed(c.worker, jobId, shiftId, ago(4), ago(2));
    const alone = h.deps().run(h.as(c.ceo), (uow) =>
      heldShiftRepository.insertAcceptedShift(uow, scopeForPublicFunction(c.companyId as never), shiftId as never, {
        pmClosed: false,
        pmClosedBy: null,
        pmCloseReason: null,
      }),
    );
    await expect(alone).rejects.toMatchObject({ code: "42501" });
    expect(await shiftRows(c)).toEqual([]);
    await held().declineHeldHours(h.as(c.ceo), shiftId, { reason: "No" });
  });
});

describe("the limit on new records", () => {
  it("refuses the 51st own record of a day, with the wait, and not a repeat or an end", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const open = uuid();
    await start(c.worker, jobId, open);
    await h.owner(
      `WITH made AS (
         INSERT INTO operational.shift_keys (company_id, shift_id)
         SELECT $1, gen_random_uuid() FROM generate_series(1, 49) RETURNING shift_id)
       INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
                                       ended_at, offline_queued, recorded_by, end_received_at)
       SELECT a.company_id, made.shift_id, a.assignment_id, a.job_id, a.worker_id, 'ended', now() - interval '2 hours',
              now() - interval '1 hour', false, a.worker_id, now()
         FROM made, operational.job_assignments a WHERE a.job_id = $2`,
      [c.companyId, jobId],
    );
    let caught: { code?: string; details?: { retryAfterSeconds?: number } } = {};
    try {
      await completed(c.worker, jobId, uuid(), ago(3), ago(2));
    } catch (error) {
      caught = error as typeof caught;
    }
    expect(caught.code).toBe("SHIFT_LIMIT");
    expect(caught.details!.retryAfterSeconds).toBeGreaterThan(86_000);
    expect(limited).toContain(c.worker.userId);
    const { startedAt } = (await myShifts(c.worker)).data.find((shift) => shift.shiftId === open)!;
    expect((await start(c.worker, jobId, open, startedAt.toISOString())).created).toBe(false);
    await end(c.worker, open, ago(1));
  });
});

const atTheJob = (_c: Company, jobId: string, first: () => Promise<unknown>, second: () => Promise<unknown>) =>
  h.behind(["SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE", [jobId]], [first, second]);
const atTheWorker = (c: Company, first: () => Promise<unknown>, second: () => Promise<unknown>) =>
  h.behind(
    ["SELECT 1 FROM operational.worker_profiles WHERE user_id = $1 FOR NO KEY UPDATE", [c.worker.userId]],
    [first, second],
  );

describe("races", () => {
  const openShifts = async (jobId: string) =>
    (await h.owner("SELECT 1 FROM operational.shifts WHERE job_id = $1 AND status = 'in_progress'", [jobId])).length;
  const cancel = (c: Company, jobId: string) =>
    jobService.cancelJob(h.deps(), h.as(c.ceo), jobId, { reason: "Pulled" });
  it.each([true, false])("a start against a cancellation (start first: %s)", async (startFirst) => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const [a, b] = [() => start(c.worker, jobId), () => cancel(c, jobId)];
    const outcome = await atTheJob(c, jobId, startFirst ? a : b, startFirst ? b : a);
    expect(outcome).toEqual(startFirst ? ["accepted", "SHIFT_IN_PROGRESS"] : ["accepted", "JOB_NOT_OPEN"]);
    expect(await openShifts(jobId)).toBe(startFirst ? 1 : 0);
  });

  it.each([true, false])("a completed record against closure (record first: %s)", async (recordFirst) => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const shiftId = uuid();
    const closure = createJobClosureProvider();
    const record = () => completed(c.worker, jobId, shiftId, ago(48), ago(47));
    const closing = () => h.deps().run(h.as(c.ceo), (uow) => closure.close(uow, jobId, null, []));
    const outcome = await atTheJob(c, jobId, recordFirst ? record : closing, recordFirst ? closing : record);
    expect(outcome).toEqual(["accepted", "accepted"]);
    expect(await shiftRows(c)).toHaveLength(recordFirst ? 1 : 0);
    expect(await heldRows(c)).toHaveLength(recordFirst ? 0 : 1);
  });

  it("names a job's shifts in progress to the closing, oldest first, and to the CEO alone", async () => {
    const [c, other] = [await w.company(), await w.company()];
    const [jobId, elsewhere] = [await scene(c, "active"), await scene(c, "active")];
    await w.assign(c.pm, jobId, c.worker2.userId);
    const [older, newer] = [uuid(), uuid()];
    await completed(c.worker, jobId, uuid(), ago(9), ago(7));
    await start(c.worker, jobId, newer, ago(2));
    await start(c.worker2, jobId, older, ago(5));
    const closure = createJobClosureProvider();
    const ask = (who: typeof c.ceo, id: string) => h.deps().run(h.as(who), (uow) => closure.shiftsInProgress(uow, id));
    expect((await ask(c.ceo, jobId)).map((row) => [row.shiftId, row.workerId])).toEqual([
      [older, c.worker2.userId],
      [newer, c.worker.userId],
    ]);
    expect(await ask(c.ceo, elsewhere)).toEqual([]);
    await expect(ask(c.pm, jobId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const [who, id] of [[other.ceo, jobId], [c.ceo, uuid()], [c.ceo, "x"]] as const) {
      await expect(ask(who, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it.each([true, false])("a start against closure (start first: %s)", async (startFirst) => {
    const c = await w.company();
    const jobId = await scene(c, "active", "pending_closure");
    const closure = createJobClosureProvider();
    const a = () => start(c.worker, jobId, uuid(), ago(48));
    const b = () => h.deps().run(h.as(c.ceo), (uow) => closure.close(uow, jobId, null, []));
    const outcome = await atTheJob(c, jobId, startFirst ? a : b, startFirst ? b : a);
    expect(outcome).toEqual(startFirst ? ["accepted", "SHIFT_IN_PROGRESS"] : ["accepted", "JOB_NOT_OPEN"]);
    expect(await statusOf(jobId)).toBe(startFirst ? "pending_closure" : "closed");
  });

  it.each([true, false])("a start against removal (start first: %s)", async (startFirst) => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await w.assign(c.pm, jobId, c.worker2.userId);
    const assignmentId = await assignmentOf(jobId, c.worker.userId);
    const a = () => start(c.worker, jobId);
    const b = () => w.assignments().removeWorker(h.as(c.pm), jobId, assignmentId);
    const outcome = await atTheJob(c, jobId, startFirst ? a : b, startFirst ? b : a);
    expect(outcome).toEqual(startFirst ? ["accepted", "SHIFT_IN_PROGRESS"] : ["accepted", "NOT_ASSIGNED"]);
  });

  it.each([true, false])("a start against a change of dates, both happen (start first: %s)", async (startFirst) => {
    const c = await w.company();
    const jobId = await scene(c);
    const a = () => start(c.worker, jobId);
    const b = () =>
      jobService.changeJobDates(h.deps(), h.as(c.pm), jobId, { scheduledDate: on(360), scheduledEndDate: null });
    const outcome = await atTheJob(c, jobId, startFirst ? a : b, startFirst ? b : a);
    expect(outcome).toEqual(["accepted", "accepted"]);
    expect(await statusOf(jobId)).toBe("active");
  });

  it("two starts of one person wait on their user row and leave one open shift", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    const outcome = await atTheJob(c, jobId, () => start(c.worker, jobId), () => start(c.worker, jobId));
    expect(outcome).toEqual(["accepted", "SHIFT_ALREADY_OPEN"]);
    expect(await openShifts(jobId)).toBe(1);
  });

  it("a start and a hand entry for one worker both wait for the worker's lock", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    const outcome = await atTheWorker(
      c,
      () => start(c.worker, jobId),
      () => enter(c.pm, jobId, c.worker.userId, uuid(), ago(30), ago(29)),
    );
    expect(outcome).toEqual(["accepted", "accepted"]);
  });

  it("two people with one new id, held back at the key: one record", async () => {
    const c = await w.company();
    const jobId = await scene(c, "active");
    await w.assign(c.pm, jobId, c.worker2.userId);
    const shiftId = uuid();
    // The holder takes the key and gives it up again, so that both find it free and meet at it.
    const outcome = await h.behind(
      ["INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)", [c.companyId, shiftId]],
      [() => start(c.worker, jobId, shiftId), () => start(c.worker2, jobId, shiftId)],
      [],
      "roll back",
    );
    expect(outcome.sort()).toEqual(["SHIFT_KEY_REUSED", "accepted"]);
    expect(await shiftRows(c)).toHaveLength(1);
  });

  it("the same id twice, and by two people", async () => {
    const c = await w.company();
    const jobId = await scene(c);
    await w.assign(c.pm, jobId, c.worker2.userId);
    const [shiftId, at] = [uuid(), ago(3)];
    const twice = await atTheJob(c, jobId, () => start(c.worker, jobId, shiftId, at), () => start(c.worker, jobId, shiftId, at));
    expect(twice).toEqual(["accepted", "accepted"]);
    expect(await openShifts(jobId)).toBe(1);
    const other = uuid();
    await end(c.worker, shiftId, ago(2));
    const two = await atTheJob(c, jobId, () => start(c.worker, jobId, other), () => start(c.worker2, jobId, other));
    // On an active job both share its lock, so either may be first.
    expect(two.sort()).toEqual(["SHIFT_KEY_REUSED", "accepted"]);
  });

  it.each([true, false])("an end against a PM close (end first: %s)", async (endFirst) => {
    const c = await w.company();
    const jobId = await scene(c);
    const shiftId = uuid();
    await start(c.worker, jobId, shiftId);
    port.calls.length = 0;
    const a = () => end(c.worker, shiftId, ago(1));
    const b = () => close(c.pm, jobId, shiftId, ago(2));
    const outcome = await h.behind(
      ["SELECT 1 FROM operational.shifts WHERE shift_id = $1 FOR NO KEY UPDATE", [shiftId]],
      endFirst ? [a, b] : [b, a],
    );
    expect(outcome).toEqual(["accepted", "SHIFT_ALREADY_ENDED"]);
    expect((await shiftRows(c))[0]).toMatchObject({ pm_closed: !endFirst });
    expect(port.calls).toHaveLength(1);
  });

  it.each([true, false])("an acceptance against a decline of two CEOs (accept first: %s)", async (acceptFirst) => {
    const c = await w.company();
    const second = await h.user(c.companyId, "ceo");
    const jobId = await finished(c);
    const shiftId = uuid();
    await completed(c.worker, jobId, shiftId, ago(4), ago(2));
    const a = () => held().acceptHeldHours(h.as(c.ceo), shiftId, { reason: "Yes" });
    const b = () => held().declineHeldHours(h.as(second), shiftId, { reason: "No" });
    const outcome = await atTheWorker(c, acceptFirst ? a : b, acceptFirst ? b : a);
    expect(outcome).toEqual(["accepted", "ALREADY_DECIDED"]);
    expect((await heldRows(c))[0]).toMatchObject({ status: acceptFirst ? "accepted" : "declined" });
    expect(await shiftRows(c)).toHaveLength(acceptFirst ? 1 : 0);
    expect(port.calls).toHaveLength(acceptFirst ? 1 : 0);
  });
});
