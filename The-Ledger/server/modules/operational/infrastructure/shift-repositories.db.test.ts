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
import { acceptedClose } from "../domain/held-hours";
import { parseUserId, type UserId } from "../domain/ids";
import { parseJobId, type JobId } from "../domain/job-ids";
import { DeviceId, parseShiftId, ShiftNotes, ShiftReason, type ShiftId } from "../domain/shift";
import type { NewHeldRecord, NewShift, ShiftPosition } from "../domain/shift-repositories";
import { parseAssignmentId, type AssignmentId } from "../domain/assignment";
import { heldShiftRepository as held } from "./held-shift-repository";
import { parseLiftId } from "../domain/ids";
import { limitLiftRepository as lifts } from "./lift-repository";
import { shiftRepository as shifts } from "./shift-repository";

// Part 3.3's repositories inside real units of work, as ledger_app: scopes, paging, the writes and the
// grants. The triggers are tried in shift-schema.db.test.ts.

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

/** A company with a manager and two workers, each assigned to two active jobs. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const user = async () => {
    const id = randomUUID();
    await owner("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, id]);
    return parseUserId("userId", id);
  };
  const [manager, worker, mate] = [await user(), await user(), await user()];
  const clientId = randomUUID();
  const siteId = randomUUID();
  await owner("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'A', $3)", [
    companyId, clientId, manager,
  ]);
  await owner(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by)
     VALUES ($1, $2, $3, 'D', 'S', 'C', 'P', 'GB', 'other', $4)`,
    [companyId, siteId, clientId, manager],
  );
  for (const userId of [worker, mate]) {
    await owner(
      "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)",
      [companyId, userId, manager],
    );
  }
  const assignments = new Map<string, AssignmentId>();
  const job = async () => {
    const jobId = parseJobId(randomUUID());
    await owner(
      `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date,
         created_by, status)
       VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5, 'active')`,
      [companyId, jobId, clientId, siteId, manager],
    );
    for (const userId of [worker, mate]) {
      const assignmentId = parseAssignmentId(randomUUID());
      await owner(
        "INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by) VALUES ($1, $2, $3, $4, $5)",
        [companyId, assignmentId, jobId, userId, manager],
      );
      assignments.set(`${jobId} ${userId}`, assignmentId);
    }
    return jobId;
  };
  const jobId = await job();
  const otherJob = await job();
  const of = (userId: UserId, role: "ceo" | "pm" | "worker") => scopeOf({ role, userId, companyId });
  return {
    companyId, manager, worker, mate, jobId, otherJob, assignments,
    ceo: of(manager, "ceo"),
    self: of(worker, "worker"),
    mates: of(mate, "worker"),
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** `hour` hours after 1 March 2026, 00:00 UTC. */
const at = (hour: number) => new Date(Date.UTC(2026, 2, 1, hour));

interface Hours {
  readonly from: number;
  /** Null for an open shift. */
  readonly to: number | null;
  readonly workerId?: UserId;
  readonly jobId?: JobId;
  readonly recordedBy?: UserId;
}

function record(w: World, { from, to, workerId = w.worker, jobId = w.jobId, recordedBy = workerId }: Hours) {
  return {
    shiftId: parseShiftId(randomUUID()),
    assignmentId: w.assignments.get(`${jobId} ${workerId}`)!,
    jobId,
    workerId,
    recordedBy,
    startedAt: at(from),
    end: to === null ? null : { endedAt: at(to), breakMinutes: 0 },
    notes: null,
    deviceId: null,
    offlineQueued: false,
  };
}

async function shift(w: World, hours: Hours, change: Partial<NewShift> = {}): Promise<ShiftId> {
  const made: NewShift = { ...record(w, hours), pmClose: null, ...change };
  await inUnit(w.companyId, async (uow) => {
    expect(await shifts.insertShiftKey(uow, made.shiftId)).toBe(true);
    await shifts.insertShift(uow, made);
  });
  return made.shiftId;
}

const finish = async (w: World, jobId: JobId) =>
  owner(
    `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $2,
       cancellation_reason = 'No' WHERE job_id = $1`,
    [jobId, w.manager],
  );

/** Held hours on `otherJob`, which is cancelled. */
async function hold(w: World, hours: Hours, change: Partial<NewHeldRecord> = {}): Promise<ShiftId> {
  const made = { ...record(w, { jobId: w.otherJob, ...hours }), entryReason: null, ...change } as NewHeldRecord;
  await inUnit(w.companyId, async (uow) => {
    expect(await shifts.insertShiftKey(uow, made.shiftId)).toBe(true);
    await held.insertHeld(uow, made);
  });
  return made.shiftId;
}

const read = (w: World, shiftId: ShiftId, scope = w.ceo) =>
  inUnit(w.companyId, (uow) => shifts.findShift(uow, scope, shiftId));
const readHeld = (w: World, shiftId: ShiftId, scope = w.ceo) =>
  inUnit(w.companyId, (uow) => held.findHeld(uow, scope, shiftId));

async function accept(w: World, shiftId: ShiftId) {
  return inUnit(w.companyId, async (uow) => {
    expect(await held.lockHeld(uow, shiftId)).toBe(true);
    const found = (await held.findHeld(uow, w.ceo, shiftId))!;
    const clock = await held.readClock(uow);
    await held.insertAcceptedShift(uow, w.ceo, shiftId, acceptedClose(found));
    await held.decideHeld(uow, w.ceo, shiftId, {
      status: "accepted",
      decidedBy: w.manager,
      reason: new ShiftReason("Fine"),
      decidedAt: clock.text,
    });
    return clock;
  });
}

const decline = (w: World, shiftId: ShiftId) =>
  inUnit(w.companyId, (uow) =>
    held.decideHeld(uow, w.ceo, shiftId, { status: "declined", decidedBy: w.manager, reason: new ShiftReason("Not so") }),
  );

describe("shift ids", () => {
  it("are a company's own, each used once", async () => {
    const [w, b] = [await world(), await world()];
    const shiftId = await shift(w, { from: 8, to: 9 });
    expect(await inUnit(w.companyId, (uow) => shifts.insertShiftKey(uow, shiftId))).toBe(false);
    expect(await inUnit(w.companyId, (uow) => shifts.isShiftKeyUsed(uow, shiftId))).toBe(true);
    expect(await inUnit(b.companyId, (uow) => shifts.isShiftKeyUsed(uow, shiftId))).toBe(false);
    expect(await inUnit(b.companyId, (uow) => shifts.insertShiftKey(uow, shiftId))).toBe(true);
    // Another worker's is used, and not found among one's own.
    expect(await read(w, shiftId, w.mates)).toBeNull();
    expect(await read(w, shiftId, w.self)).not.toBeNull();
  });
});

describe("a shift", () => {
  it("starts open, is found, and ends once with the receipt of its end", async () => {
    const w = await world();
    const shiftId = await shift(w, { from: 8, to: null }, { deviceId: new DeviceId("phone"), offlineQueued: true });
    const open = (await read(w, shiftId))!;
    expect(open).toMatchObject({
      status: "in_progress", endedAt: null, endReceivedAt: null, endedAtMicros: null, endReceivedAtMicros: null,
      breakMinutes: 0, deviceId: "phone", offlineQueued: true, pmClosed: false, recordedBy: w.worker,
    });
    expect(open.startedAtMicros).toBe(BigInt(at(8).getTime()) * 1000n);
    expect(open.assignedAt).toBeInstanceOf(Date);
    await expect(shift(w, { from: 9, to: null })).rejects.toMatchObject({ constraint: "shifts_one_open_key" });
    await inUnit(w.companyId, async (uow) => {
      expect((await shifts.findOpenShift(uow, w.self, w.worker))!.shiftId).toBe(shiftId);
      expect(await shifts.findOpenShift(uow, w.mates, w.worker)).toBeNull();
      expect(await shifts.shiftInProgress(uow, w.ceo, w.jobId)).toBe(true);
      expect(await shifts.shiftInProgress(uow, w.ceo, w.jobId, w.worker)).toBe(true);
      expect(await shifts.shiftInProgress(uow, w.ceo, w.jobId, w.mate)).toBe(false);
      expect(await shifts.shiftInProgress(uow, w.ceo, w.otherJob)).toBe(false);
      expect(await shifts.lockShift(uow, shiftId)).toBe(true);
      expect(await shifts.lockShift(uow, parseShiftId(randomUUID()))).toBe(false);
      await shifts.endShift(uow, w.self, shiftId, {
        end: { endedAt: at(12), breakMinutes: 30 },
        notes: new ShiftNotes("Done"),
        deviceId: null,
        offlineQueued: false,
        pmClose: null,
      });
      expect(await shifts.shiftInProgress(uow, w.ceo, w.jobId)).toBe(false);
    });
    const ended = (await read(w, shiftId))!;
    expect(ended).toMatchObject({
      status: "ended", endedAt: at(12), breakMinutes: 30, notes: "Done", deviceId: "phone", offlineQueued: true,
    });
    expect(ended.endReceivedAt).toBeInstanceOf(Date);
    expect(ended.endReceivedAtMicros! > ended.endedAtMicros!).toBe(true);
    await expect(
      inUnit(w.companyId, (uow) =>
        shifts.endShift(uow, w.ceo, shiftId, {
          end: { endedAt: at(13), breakMinutes: 0 }, notes: null, deviceId: null, offlineQueued: false, pmClose: null,
        }),
      ),
    ).rejects.toThrow("wrote 0");
  });

  it("is stored completed, typed by hand, and closed by a PM", async () => {
    const w = await world();
    const typed = await shift(w, { from: 1, to: 2, recordedBy: w.manager }, {
      pmClose: { by: w.manager, reason: new ShiftReason("Phone broke") },
    });
    expect(await read(w, typed)).toMatchObject({
      status: "ended", pmClosed: true, pmClosedBy: w.manager, pmCloseReason: "Phone broke", recordedBy: w.manager,
    });
    const open = await shift(w, { from: 8, to: null }, { notes: null });
    await inUnit(w.companyId, (uow) =>
      shifts.endShift(uow, w.ceo, open, {
        end: { endedAt: at(9), breakMinutes: 0 }, notes: null, deviceId: new DeviceId("web"), offlineQueued: false,
        pmClose: { by: w.manager, reason: new ShiftReason("Forgot") },
      }),
    );
    expect(await read(w, open)).toMatchObject({ pmClosed: true, pmCloseReason: "Forgot", deviceId: "web" });
  });

  it("lists open shifts of jobs or workers, each once", async () => {
    const w = await world();
    const mine = await shift(w, { from: 8, to: null });
    const theirs = await shift(w, { from: 8, to: null, workerId: w.mate, jobId: w.otherJob });
    await shift(w, { from: 1, to: 2 });
    const open = (jobIds: JobId[], workerIds: UserId[]) =>
      inUnit(w.companyId, async (uow) =>
        (await shifts.listOpenShifts(uow, scopeForPublicFunction(w.companyId), { jobIds, workerIds }))
          .map((row) => row.shiftId)
          .sort(),
      );
    expect(await open([w.jobId], [])).toEqual([mine]);
    expect(await open([], [w.mate])).toEqual([theirs]);
    expect(await open([w.jobId], [w.worker, w.mate])).toEqual([mine, theirs].sort());
    expect(await open([], [])).toEqual([]);
  });

  it("is listed for its job, newest start first, in pages", async () => {
    const w = await world();
    const ids = [
      await shift(w, { from: 1, to: 2 }),
      await shift(w, { from: 5, to: 6 }),
      await shift(w, { from: 5, to: 6, workerId: w.mate }),
    ];
    await shift(w, { from: 7, to: 8, jobId: w.otherJob });
    const page = (after: ShiftPosition | null, limit: number) =>
      inUnit(w.companyId, (uow) => shifts.listJobShifts(uow, w.ceo, w.jobId, {}, after, limit));
    const all = await page(null, 10);
    expect(all.map((row) => row.shiftId)).toEqual([...[ids[1]!, ids[2]!].sort().reverse(), ids[0]]);
    const [first] = await page(null, 1);
    const rest = await page({ startedAt: first!.position, shiftId: first!.shiftId }, 10);
    expect(rest.map((row) => row.shiftId)).toEqual(all.slice(1).map((row) => row.shiftId));
  });
});

describe("a record command's reads", () => {
  it("reach a finished job and a removed assignment, for one's own", async () => {
    const w = await world();
    await owner("UPDATE operational.job_assignments SET removed_at = clock_timestamp(), removed_by = $2, items_until = clock_timestamp() WHERE job_id = $1", [
      w.jobId, w.manager,
    ]);
    const shiftId = await shift(w, { from: 1, to: 2 });
    await finish(w, w.jobId);
    await inUnit(w.companyId, async (uow) => {
      expect(await shifts.findRecordJob(uow, w.self, w.jobId)).toMatchObject({
        jobId: w.jobId,
        status: "cancelled", completedAt: null, assignedPmId: w.manager,
      });
      const spans = await shifts.listAssignmentSpans(uow, w.self, w.jobId, w.worker);
      expect(spans).toEqual([
        { assignmentId: w.assignments.get(`${w.jobId} ${w.worker}`), assignedAt: expect.any(Date), removedAt: expect.any(Date) },
      ]);
      expect(await shifts.listAssignmentSpans(uow, w.mates, w.jobId, w.worker)).toEqual([]);
      expect(await shifts.findRecordJob(uow, w.self, parseJobId(randomUUID()))).toBeNull();
    });
    expect(await read(w, shiftId, w.self)).not.toBeNull();
  });
});

describe("held hours", () => {
  it("are held, listed newest received first, and filtered", async () => {
    const w = await world();
    await finish(w, w.otherJob);
    const first = await hold(w, { from: 1, to: 2 }, { notes: new ShiftNotes("Late") });
    const second = await hold(w, { from: 3, to: 4, recordedBy: w.manager }, { entryReason: new ShiftReason("Typed") });
    const list = (filter: Parameters<typeof held.listHeld>[2], after: Parameters<typeof held.listHeld>[3] = null) =>
      inUnit(w.companyId, (uow) => held.listHeld(uow, w.ceo, filter, after, 10));
    const all = await list({});
    expect(all.map((row) => row.shiftId)).toEqual([second, first]);
    expect(all[0]).not.toHaveProperty("decisionReason");
    expect((await list({}, { receivedAt: all[0]!.position, shiftId: second })).map((row) => row.shiftId)).toEqual([first]);
    expect((await list({ jobId: w.jobId }))).toEqual([]);
    await decline(w, first);
    expect((await list({ status: "held" })).map((row) => row.shiftId)).toEqual([second]);
    expect((await list({ status: "declined", jobId: w.otherJob })).map((row) => row.shiftId)).toEqual([first]);
    expect(await readHeld(w, first)).toMatchObject({
      status: "declined", decidedBy: w.manager, decisionReason: "Not so", notes: "Late",
    });
    expect(await readHeld(w, second, w.mates)).toBeNull();
    await expect(decline(w, first)).rejects.toThrow("wrote 0");
  });

  it("become their shift on acceptance, with the receipt time to the microsecond", async () => {
    const w = await world();
    await finish(w, w.otherJob);
    const shiftId = await hold(w, { from: 1, to: 2, recordedBy: w.manager }, { entryReason: new ShiftReason("Typed") });
    const clock = await accept(w, shiftId);
    const record = (await readHeld(w, shiftId))!;
    const accepted = (await read(w, shiftId))!;
    expect(accepted).toMatchObject({
      status: "ended", pmClosed: true, pmClosedBy: w.manager, pmCloseReason: "Typed", recordedBy: w.manager,
      endReceivedAtMicros: record.receivedAtMicros,
    });
    const [times] = await owner(
      `SELECT s.start_received_at = h.received_at AS started, s.end_received_at = h.received_at AS ended,
              to_char(h.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS decided
         FROM operational.shifts s JOIN operational.held_shifts h USING (company_id, shift_id) WHERE s.shift_id = $1`,
      [shiftId],
    );
    expect(times).toEqual({ started: true, ended: true, decided: clock.text });
    await expect(accept(w, shiftId)).rejects.toThrow("wrote 0");
  });
});

describe("My shifts", () => {
  it("is one list over shifts and held hours, an accepted record once, in pages", async () => {
    const w = await world();
    const open = await shift(w, { from: 20, to: null });
    const plain = await shift(w, { from: 1, to: 2 });
    await shift(w, { from: 30, to: 31, workerId: w.mate });
    await finish(w, w.otherJob);
    // Held, declined and accepted, two of them starting at the same moment as the plain shift.
    const waiting = await hold(w, { from: 1, to: 2 });
    const declined = await hold(w, { from: 1, to: 3, recordedBy: w.manager }, { entryReason: new ShiftReason("Typed") });
    const accepted = await hold(w, { from: 10, to: 11 });
    await decline(w, declined);
    await accept(w, accepted);

    const list = (status?: "in_progress" | "ended", after: ShiftPosition | null = null, limit = 20) =>
      inUnit(w.companyId, (uow) => shifts.listOwnShifts(uow, w.self, w.worker, { status }, after, limit));
    const all = await list();
    const together = [plain, waiting, declined].sort().reverse();
    expect(all.map((row) => row.shiftId)).toEqual([open, accepted, ...together]);
    const by = new Map(all.map((row) => [row.shiftId, row]));
    expect(by.get(open)).toMatchObject({ status: "in_progress", endedAt: null, held: null });
    expect(by.get(plain)).toMatchObject({ status: "ended", held: null, pmClosed: false });
    expect(by.get(waiting)).toMatchObject({ status: "ended", held: { status: "held", decisionReason: null } });
    expect(by.get(declined)).toMatchObject({
      status: "ended", pmClosed: true, held: { status: "declined", decisionReason: "Not so" },
    });
    expect(by.get(accepted)).toMatchObject({ status: "ended", endedAt: at(11), held: { status: "accepted" } });

    expect((await list("in_progress")).map((row) => row.shiftId)).toEqual([open]);
    expect((await list("ended")).map((row) => row.shiftId)).toEqual([accepted, ...together]);
    const paged: ShiftId[] = [];
    let after: ShiftPosition | null = null;
    for (;;) {
      const rows = await list(undefined, after, 1);
      if (rows.length === 0) break;
      paged.push(rows[0]!.shiftId);
      after = { startedAt: rows[0]!.position, shiftId: rows[0]!.shiftId };
    }
    expect(paged).toEqual(all.map((row) => row.shiftId));
    expect(await inUnit(w.companyId, (uow) => shifts.listOwnShifts(uow, w.mates, w.worker, {}, null, 20))).toEqual([]);
  });
});

describe("the counts for the record limits (§4.6)", () => {
  it("take each record once, by who typed it, since the moment", async () => {
    const w = await world();
    await shift(w, { from: 1, to: 2 });
    const typed = { pmClose: { by: w.manager, reason: new ShiftReason("Typed") } };
    await shift(w, { from: 3, to: 4, recordedBy: w.manager }, typed);
    await shift(w, { from: 3, to: 4, recordedBy: w.manager, workerId: w.mate }, typed);
    await finish(w, w.otherJob);
    await hold(w, { from: 5, to: 6 });
    await accept(w, await hold(w, { from: 7, to: 8 }));
    await hold(w, { from: 9, to: 10, recordedBy: w.manager }, { entryReason: new ShiftReason("Typed") });
    const read = (kind: "own" | "hand", userId: UserId, withinMs = 60_000) =>
      inUnit(w.companyId, (uow) => shifts.listRecordTimes(uow, w.ceo, { kind, userId }, withinMs));
    const count = async (kind: "own" | "hand", userId: UserId, withinMs?: number) =>
      (await read(kind, userId, withinMs)).times.length;
    expect(await count("own", w.worker)).toBe(3);
    expect(await count("hand", w.manager)).toBe(3);
    expect(await count("own", w.manager)).toBe(0);
    expect(await count("hand", w.worker)).toBe(0);
    expect(await count("own", w.worker, 0)).toBe(0);
    // The window and the times come from the database's clock, which is answered with nothing counted too.
    const { now, times } = await read("own", w.worker);
    for (const time of times) expect(now.getTime() - time.getTime()).toBeLessThan(60_000);
    expect(times.every((time) => time <= now)).toBe(true);
    expect((await read("own", w.manager)).now).toBeInstanceOf(Date);
  });

  it("take only what was received after the account's latest limit lift (D-41)", async () => {
    const w = await world();
    const count = async (kind: "own" | "hand", userId: UserId) =>
      (await inUnit(w.companyId, (uow) => shifts.listRecordTimes(uow, w.ceo, { kind, userId }, 60_000))).times.length;
    const lift = (userId = w.worker) =>
      inUnit(w.companyId, (uow) =>
        lifts.insertLift(uow, { liftId: parseLiftId(randomUUID()), userId, liftedBy: w.manager }),
      );
    const typed = () =>
      shift(w, { from: 11, to: 12, recordedBy: w.manager }, { pmClose: { by: w.manager, reason: new ShiftReason("Typed") } });
    await finish(w, w.otherJob);
    await shift(w, { from: 1, to: 2 });
    await hold(w, { from: 5, to: 6 });
    await shift(w, { from: 3, to: 4, workerId: w.mate });
    expect(await lift()).toBe(true);
    expect([await count("own", w.worker), await count("own", w.mate)]).toEqual([0, 1]);
    await shift(w, { from: 7, to: 8 });
    await hold(w, { from: 9, to: 10 });
    expect(await count("own", w.worker)).toBe(2);
    await lift();
    expect(await count("own", w.worker)).toBe(0);
    // Hours typed by hand count against who typed them, and go by that account's lifts.
    await typed();
    expect(await count("hand", w.manager)).toBe(1);
    await lift(w.manager);
    expect(await count("hand", w.manager)).toBe(0);
    await typed();
    expect(await count("hand", w.manager)).toBe(1);
  });

  it("compare a lift and a record to the microsecond, the record of the lift's own not counted", async () => {
    const w = await world();
    const [second] = await owner<{ t: string }>(
      `SELECT to_char((date_trunc('second', clock_timestamp()) - interval '1 second') AT TIME ZONE 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS') AS t`,
    );
    const moment = (microseconds: string) => `${second!.t}.${microseconds}Z`;
    await owner(
      "INSERT INTO operational.limit_lifts (company_id, lift_id, user_id, lifted_by, lifted_at) VALUES ($1, $2, $3, $4, $5)",
      [w.companyId, randomUUID(), w.worker, w.manager, moment("000500")],
    );
    const received = async (microseconds: string) => {
      const shiftId = randomUUID();
      await owner("INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1, $2)", [w.companyId, shiftId]);
      await owner(
        `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
           ended_at, offline_queued, start_received_at, end_received_at, recorded_by)
         VALUES ($1, $2, $3, $4, $5, 'ended', $6, $7, false, $8, $8, $5)`,
        [w.companyId, shiftId, w.assignments.get(`${w.jobId} ${w.worker}`), w.jobId, w.worker, at(1), at(2), moment(microseconds)],
      );
    };
    const count = async () =>
      (await inUnit(w.companyId, (uow) => shifts.listRecordTimes(uow, w.ceo, { kind: "own", userId: w.worker }, 60_000)))
        .times.length;
    // Earlier in the lift's own millisecond, then the very microsecond: neither counts.
    await received("000100");
    await received("000500");
    expect(await count()).toBe(0);
    // Later in that millisecond: counted.
    await received("000900");
    expect(await count()).toBe(1);
  });
});

type Span = { readonly startedAt: Date; readonly endedAt: Date | null };
/** §6.3, as the query is to read it: each starts before the other ends, or both are identical. */
const spansOverlap = (a: Span, b: Span) =>
  (a.startedAt.getTime() === b.startedAt.getTime() && a.endedAt?.getTime() === b.endedAt?.getTime()) ||
  ((b.endedAt === null || a.startedAt < b.endedAt) && (a.endedAt === null || b.startedAt < a.endedAt));

describe("overlaps of held hours (§6.3)", () => {
  it("are the person's shifts and held records sharing time, as spansOverlap says", async () => {
    const w = await world();
    const spans: [number, number | null][] = [[1, 10], [10, 12], [13, 15], [20, 21], [11, 14]];
    const made: ShiftId[] = [];
    for (const [from, to] of spans.slice(0, 4)) made.push(await shift(w, { from, to }));
    made.push(await shift(w, { from: 11, to: 14 }));
    // An open one that starts before the record ends; another worker's is left out, a declined one is not.
    const open = await shift(w, { from: 13, to: null });
    await shift(w, { from: 11, to: 14, workerId: w.mate });
    await finish(w, w.otherJob);
    const same = await hold(w, { from: 10, to: 14 });
    const other = await hold(w, { from: 12, to: 16 });
    const declined = await hold(w, { from: 10, to: 14 });
    await decline(w, declined);

    const found = await inUnit(w.companyId, (uow) => held.listOverlaps(uow, w.ceo, same));
    const target = { startedAt: at(10), endedAt: at(14) };
    const expected = [
      ...spans.map(([from, to], i) => ({ id: made[i]!, startedAt: at(from), endedAt: to === null ? null : at(to) })),
      { id: open, startedAt: at(13), endedAt: null },
      { id: other, startedAt: at(12), endedAt: at(16) },
      { id: declined, startedAt: at(10), endedAt: at(14) },
    ].filter((span) => spansOverlap(target, span));
    expect(found.truncated).toBe(false);
    expect(found.overlaps.map((row) => row.shiftId).sort()).toEqual(expected.map((span) => span.id).sort());
    expect(found.overlaps.map((row) => row.startedAt)).toEqual(
      found.overlaps.map((row) => row.startedAt).sort((a, b) => b.getTime() - a.getTime()),
    );
    expect(found.overlaps.find((row) => row.shiftId === open)).toMatchObject({ status: "in_progress", endedAt: null });
    expect(found.overlaps.find((row) => row.shiftId === other)).toMatchObject({ status: "held", jobId: w.otherJob });
    expect(found.overlaps.find((row) => row.shiftId === declined)).toMatchObject({ status: "declined" });
  });

  it("are at most 200, the newest, and say there are more", async () => {
    const w = await world();
    for (let i = 0; i < 201; i += 1) await shift(w, { from: i, to: i + 1 });
    await finish(w, w.otherJob);
    const record = await hold(w, { from: 0, to: 300 });
    const found = await inUnit(w.companyId, (uow) => held.listOverlaps(uow, w.ceo, record));
    expect([found.overlaps.length, found.truncated]).toEqual([200, true]);
    expect(found.overlaps.at(-1)!.startedAt).toEqual(at(1));
  });
});
