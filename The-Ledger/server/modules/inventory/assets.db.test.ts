import { describe, expect, it } from "vitest";
import { inventoryFixture, uuid, type Person } from "./api-fixture.test";

// Part 4a.2 over HTTP: the equipment use cases, their refusals, scope, requests, lists and races.

const f = inventoryFixture();
type Company = Awaited<ReturnType<typeof f.company>>;

const fields = (over: object = {}) => ({ name: "Scrubber", type: "cleaning_machine", ...over });
const newAsset = (over: object = {}) => ({
  assetId: uuid(), ...fields(), costModel: "per_hour", costRate: "4.5", ...over,
});
async function create(c: Company, over: object = {}) {
  return (await f.ok(c.ceo, "post", "/assets", newAsset(over))).assetId as string;
}

const get = (who: Person, path: string) => f.call(who, "get", path);
const post = (who: Person, path: string, body?: object) => f.call(who, "post", path, body);

const assign = (who: Person, assetId: string, target: object, over: object = {}) =>
  post(who, `/assets/${assetId}/assignments`, { assignmentId: uuid(), ...target, ...over });
const toWorker = (workerId: string) => ({ targetType: "worker", workerId });
const toJob = (jobId: string) => ({ targetType: "job", jobId });
const toSite = (siteId: string) => ({ targetType: "site", siteId });
const end = (who: Person, assetId: string, assignmentId: string) =>
  post(who, `/assets/${assetId}/assignments/${assignmentId}/end`);
const repair = (who: Person, assetId: string, over: object = {}) =>
  post(who, `/assets/${assetId}/maintenance`, { maintenanceId: uuid(), ...over });
const complete = (who: Person, assetId: string, maintenanceId: string, body?: object) =>
  post(who, `/assets/${assetId}/maintenance/${maintenanceId}/complete`, body);
const retire = (who: Person, assetId: string) => post(who, `/assets/${assetId}/retire`);

const closeJob = async (c: Company, jobId: string) => {
  await f.owner(
    `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $3
      WHERE company_id = $1 AND job_id = $2`,
    [c.companyId, jobId, c.ceo.userId],
  );
};

/** A shift in progress for the worker on the job. */
async function shift(c: Company, jobId: string, workerId: string) {
  const [assignmentId, shiftId] = [uuid(), uuid()];
  await f.owner(
    "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)",
    [c.companyId, workerId, c.ceo.userId],
  );
  await f.owner(
    "INSERT INTO operational.job_assignments (company_id, assignment_id, job_id, worker_id, assigned_by) VALUES ($1,$2,$3,$4,$5)",
    [c.companyId, assignmentId, jobId, workerId, c.ceo.userId],
  );
  await f.owner("INSERT INTO operational.shift_keys (company_id, shift_id) VALUES ($1,$2)", [c.companyId, shiftId]);
  await f.owner(
    `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at,
       offline_queued, recorded_by) VALUES ($1,$2,$3,$4,$5,'in_progress', now(), false, $5)`,
    [c.companyId, shiftId, assignmentId, jobId, workerId],
  );
}

/** The reactivation check is of an account with a sign-in address. */
const signsIn = (who: Person) =>
  f.owner("INSERT INTO identity.sign_in_addresses (company_id, user_id, email) VALUES ($1, $2, $3)", [
    who.companyId,
    who.userId,
    `${who.userId}@example.invalid`,
  ]);

const data = (answer: { body: any }) => answer.body.data; // eslint-disable-line
const ids = (answer: { body: any }) => data(answer).map((row: { assetId: string }) => row.assetId); // eslint-disable-line

describe("the register (UC4a-13 to 16, 21, Q4a-08)", () => {
  it("is the CEO's to write, once for its id, with its rate and purchase cost", async () => {
    const c = await f.company();
    const body = newAsset({ purchaseCost: "120", purchaseDate: "2026-02-28", serialNumber: "S-1" });
    for (const who of [c.pm, c.worker]) expect(f.said(await post(who, "/assets", body))).toBe("403 FORBIDDEN");
    const made = await post(c.ceo, "/assets", body);
    expect(f.said(made)).toBe("201");
    expect(data(made)).toMatchObject({
      status: "available",
      rate: { costModel: "per_hour", costRate: "4.50", currency: "GBP" },
      purchaseCost: { purchaseCost: "120.00" },
      purchaseDate: "2026-02-28",
      assignment: null,
      shiftOpen: false,
    });
    expect(f.said(await post(c.ceo, "/assets", body))).toBe("200");
    const other = await f.company();
    expect(f.said(await post(other.ceo, "/assets", body))).toBe("201");
    expect((await f.audit(c, "asset_created")).map((entry) => entry.new_value)).toEqual([
      { type: "cleaning_machine", status: "available", costModel: "per_hour", costRate: "4.50", purchaseCost: "120.00" },
    ]);
    expect(await f.events(c)).toEqual([
      { event_type: "AssetCreated", payload: { assetId: body.assetId, assetType: "cleaning_machine" } },
    ]);
    expect(data(await get(c.pm, `/assets/${body.assetId}`)).rate.costRate).toBe("4.50");
    expect(f.said(await get(c.worker, "/assets"))).toBe("403 FORBIDDEN");
    expect(f.said(await get(c.ceo, `/assets/${uuid()}`))).toBe("404 NOT_FOUND");
  });

  it("refuses a bad asset", async () => {
    const c = await f.company();
    for (const over of [
      { type: "other" },
      { type: "boat" },
      { costRate: "1.234" },
      { costRate: "-1" },
      { costRate: 4 },
      { purchaseDate: "2026-02-30" },
      { locationId: "x" },
      { extra: 1 },
    ]) {
      expect(f.said(await post(c.ceo, "/assets", newAsset(over))), JSON.stringify(over)).toBe("400 VALIDATION_ERROR");
    }
    expect(f.said(await post(c.ceo, "/assets", newAsset({ locationId: uuid() })))).toBe("422 LOCATION_NOT_AVAILABLE");
  });

  it("changes, prices and retires, writing nothing for what is already so", async () => {
    const c = await f.company();
    const depotId = await f.depot(c);
    const assetId = await create(c);
    const path = `/assets/${assetId}`;
    await f.ok(c.ceo, "patch", path, { name: "Scrubber" });
    await f.ok(c.ceo, "post", `${path}/rate`, { costModel: "per_hour", costRate: "4.50" });
    expect(await f.audit(c, "asset_updated")).toEqual([]);
    expect(await f.audit(c, "asset_cost_changed")).toEqual([]);
    expect(f.said(await f.call(c.pm, "patch", path, { name: "Mine" }))).toBe("403 FORBIDDEN");
    expect(f.said(await f.call(c.ceo, "patch", path, { type: "other" }))).toBe("400 VALIDATION_ERROR");
    await f.ok(c.ceo, "patch", path, { name: "Big scrubber", locationId: depotId });
    expect((await f.audit(c, "asset_updated"))[0]).toMatchObject({
      previous_value: { name: "Scrubber", locationId: null },
      new_value: { name: "Big scrubber", locationId: depotId },
    });
    await f.ok(c.ceo, "post", `${path}/rate`, { costModel: "per_use", costRate: "9" });
    await f.ok(c.ceo, "post", `${path}/purchase-cost`, { purchaseCost: "200.5" });
    await f.ok(c.ceo, "post", `${path}/purchase-cost`, { purchaseCost: "200.50" });
    expect((await f.audit(c, "asset_cost_changed")).map((entry) => entry.new_value)).toEqual([
      { costModel: "per_use", costRate: "9.00" },
      { purchaseCost: "200.50" },
    ]);

    const rates = await get(c.pm, `${path}/rates?limit=1`);
    expect(data(rates).map((row: { costRate: string }) => row.costRate)).toEqual(["9.00"]);
    const older = await get(c.pm, `${path}/rates?cursor=${rates.body.pagination.nextCursor}`);
    expect(data(older).map((row: { costRate: string }) => row.costRate)).toEqual(["4.50"]);
    expect(data(await get(c.pm, `${path}/purchase-costs`))).toHaveLength(1);
    expect(f.said(await get(c.pm, "/assets/rate-changes"))).toBe("403 FORBIDDEN");
    expect(data(await get(c.ceo, "/assets/rate-changes"))[0]).toMatchObject({
      assetId,
      assetName: "Big scrubber",
      costRate: "9.00",
      previous: { costRate: "4.50" },
    });

    // A held asset is not retired; one in maintenance is, its record completed with it.
    await assign(c.ceo, assetId, toWorker(c.worker.userId));
    expect(f.said(await retire(c.ceo, assetId))).toBe("409 ASSIGNMENT_OPEN");
    await repair(c.ceo, assetId);
    expect(f.said(await retire(c.pm, assetId))).toBe("403 FORBIDDEN");
    const retired = await retire(c.ceo, assetId);
    expect(data(retired)).toMatchObject({ status: "retired", openMaintenance: null });
    expect(f.said(await retire(c.ceo, assetId))).toBe("200");
    expect((await f.audit(c, "asset_retired"))).toHaveLength(1);
    expect((await f.audit(c, "asset_maintenance_completed"))).toHaveLength(1);

    expect(f.said(await assign(c.ceo, assetId, toWorker(c.worker.userId)))).toBe("422 ASSET_RETIRED");
    expect(f.said(await repair(c.ceo, assetId))).toBe("422 ASSET_RETIRED");
    expect(f.said(await f.call(c.ceo, "patch", path, { name: "X" }))).toBe("422 ASSET_RETIRED");
    expect(f.said(await post(c.ceo, `${path}/rate`, { costModel: "per_use", costRate: "1" }))).toBe("422 ASSET_RETIRED");
    expect(f.said(await post(c.ceo, `${path}/purchase-cost`, { purchaseCost: "1" }))).toBe("422 ASSET_RETIRED");
  });

  it("lists by status or by one target, in pages", async () => {
    const c = await f.company();
    const jobId = await f.job(c, c.pm);
    const made = [await create(c), await create(c), await create(c)];
    await assign(c.ceo, made[0]!, toJob(jobId));
    await assign(c.ceo, made[2]!, toJob(jobId));
    const first = await get(c.pm, "/assets?limit=2");
    expect(ids(first)).toEqual(made.slice(0, 2));
    expect(ids(await get(c.pm, `/assets?cursor=${first.body.pagination.nextCursor}`))).toEqual([made[2]]);
    expect(ids(await get(c.pm, "/assets?status=available"))).toEqual([made[1]]);
    const held = [made[0]!, made[2]!].sort();
    const one = await get(c.pm, `/assets?jobId=${jobId}&limit=1`);
    expect(ids(one)).toEqual([held[0]]);
    expect(ids(await get(c.pm, `/assets?jobId=${jobId}&cursor=${one.body.pagination.nextCursor}`))).toEqual([held[1]]);
    expect(f.said(await get(c.pm, `/assets?jobId=${jobId}&siteId=${uuid()}`))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await get(c.pm, `/assets?jobId=${uuid()}`))).toBe("404 NOT_FOUND");
    expect(f.said(await get(c.pm, "/assets?status=in_use"))).toBe("400 VALIDATION_ERROR");
  });
});

/** Every row of a list, one a page, by its cursor. */
async function walk(who: Person, path: string) {
  const found: any[] = []; // eslint-disable-line
  let cursor: string | null = null;
  do {
    const query = `${path.includes("?") ? "&" : "?"}limit=1${cursor === null ? "" : `&cursor=${cursor}`}`;
    const answer = await get(who, path + query);
    expect(f.said(answer), path).toBe("200");
    found.push(...data(answer));
    cursor = answer.body.pagination.nextCursor as string | null;
  } while (cursor !== null && found.length < 20);
  return found;
}

describe("pages", () => {
  it("follows the cursor through each equipment list and history", async () => {
    const c = await f.company();
    const jobId = await f.job(c, c.pm);
    const { siteId } = await f.site(c, c.pm);
    const leaver = await f.user(c.companyId, "worker");
    const made: string[] = [];
    for (let i = 0; i < 6; i += 1) made.push(await create(c));
    for (const [i, target] of [toJob(jobId), toWorker(leaver.userId), toSite(siteId)].entries()) {
      for (const assetId of made.slice(i * 2, i * 2 + 2)) await assign(c.ceo, assetId, target);
    }
    // Its history's records are made while the job is open: a report is of a shift, and a closed job takes none.
    const used = [await f.usedAsset(c, made[0]!, jobId, 1), await f.usedAsset(c, made[0]!, jobId, 2)];
    await closeJob(c, jobId);
    await f.archiveSite(c, siteId);
    await f.owner(
      "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE company_id = $1 AND user_id = $2",
      [c.companyId, leaver.userId],
    );
    for (const [i, list] of ["job-over", "holder-inactive", "site-archived"].entries()) {
      const rows = await walk(c.pm, `/assets/attention/${list}`);
      expect(rows.map((row) => row.assetId).sort(), list).toEqual(made.slice(i * 2, i * 2 + 2).sort());
    }

    const assetId = made[0]!;
    for (const costRate of ["5", "6"]) {
      await f.ok(c.ceo, "post", `/assets/${assetId}/rate`, { costModel: "per_hour", costRate });
      await f.ok(c.ceo, "post", `/assets/${assetId}/purchase-cost`, { purchaseCost: costRate });
    }
    for (let i = 0; i < 2; i += 1) {
      const maintenanceId = uuid();
      await repair(c.ceo, assetId, { maintenanceId });
      await complete(c.ceo, assetId, maintenanceId);
      await f.owner(
        `INSERT INTO inventory.asset_usage (company_id, equipment_record_id, asset_id, job_id, worker_id,
           submission_id, duration_minutes) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [c.companyId, used[i]!.recordId, assetId, jobId, c.worker.userId, used[i]!.submissionId, i + 1],
      );
      await post(c.pm, "/assets/requests", {
        requestId: uuid(), kind: "new_asset", ...fields(), costModel: "per_use", costRate: String(i + 1),
      });
    }
    await assign(c.ceo, assetId, toWorker(c.worker.userId));

    expect((await walk(c.pm, "/assets/requests")).map((row) => row.costRate)).toEqual(["2.00", "1.00"]);
    const changes = (await walk(c.ceo, "/assets/rate-changes")).filter((row) => row.assetId === assetId);
    expect(changes.map((row) => row.costRate)).toEqual(["6.00", "5.00", "4.50"]);
    expect((await walk(c.pm, `/assets/${assetId}/assignments`)).map((row) => row.targetType)).toEqual([
      "worker",
      "job",
    ]);
    expect(await walk(c.pm, `/assets/${assetId}/maintenance`)).toHaveLength(2);
    expect((await walk(c.pm, `/assets/${assetId}/usage`)).map((row) => row.durationMinutes)).toEqual([2, 1]);
    expect((await walk(c.pm, `/assets/${assetId}/purchase-costs`)).map((row) => row.purchaseCost)).toEqual([
      "6.00",
      "5.00",
    ]);
  });
});

describe("assignment and maintenance (UC4a-17 to 20)", () => {
  it("assigns once, to a target that is open, within the manager's scope", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const own = await f.job(c, c.pm);
    const theirs = await f.job(c, c.otherPm);
    const { siteId: theirSite } = await f.site(c, c.otherPm);
    const { siteId: archived } = await f.site(c, c.pm);
    await f.archiveSite(c, archived);
    const closed = await f.job(c, c.pm);
    await closeJob(c, closed);
    const closing = await f.job(c, c.pm);
    for (const status of ["scheduled", "active", "pending_closure"]) {
      await f.owner("UPDATE operational.jobs SET status = $2, completed_at = CASE WHEN $2 = 'pending_closure' THEN now() END WHERE job_id = $1", [closing, status]);
    }
    const gone = await f.user(c.companyId, "worker", "deactivated");

    expect(f.said(await assign(c.worker, assetId, toWorker(c.worker.userId)))).toBe("403 FORBIDDEN");
    expect(f.said(await assign(c.pm, assetId, toJob(theirs)))).toBe("403 FORBIDDEN");
    expect(f.said(await assign(c.pm, assetId, toSite(theirSite)))).toBe("403 FORBIDDEN");
    for (const target of [toJob(uuid()), toSite(uuid()), toWorker(uuid())]) {
      expect(f.said(await assign(c.ceo, assetId, target))).toBe("404 TARGET_NOT_FOUND");
    }
    expect(f.said(await assign(c.ceo, uuid(), toWorker(c.worker.userId)))).toBe("404 NOT_FOUND");
    for (const jobId of [closed, closing]) {
      expect(f.said(await assign(c.ceo, assetId, toJob(jobId)))).toBe("422 JOB_NOT_OPEN");
    }
    expect(f.said(await assign(c.ceo, assetId, toSite(archived)))).toBe("422 SITE_ARCHIVED");
    for (const holder of [gone.userId, c.pm.userId]) {
      expect(f.said(await assign(c.ceo, assetId, toWorker(holder)))).toBe("422 HOLDER_NOT_ALLOWED");
    }
    expect(f.said(await assign(c.ceo, assetId, { ...toJob(own), siteId: uuid() }))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await assign(c.ceo, assetId, { targetType: "job" }))).toBe("400 VALIDATION_ERROR");

    const assignmentId = uuid();
    const made = await assign(c.pm, assetId, toJob(own), { assignmentId });
    expect(f.said(made)).toBe("201");
    expect(data(made)).toMatchObject({
      status: "assigned",
      assignment: { assignmentId, targetType: "job", jobId: own, managerId: c.pm.userId, jobOver: false },
    });
    expect(f.said(await assign(c.pm, assetId, toJob(own), { assignmentId }))).toBe("200");
    expect(f.said(await assign(c.ceo, assetId, toJob(own), { assignmentId }))).toBe("409 ID_IN_USE");
    expect(f.said(await assign(c.pm, assetId, toJob(own)))).toBe("200");
    const refused = await assign(c.ceo, assetId, toWorker(c.worker.userId));
    expect(f.said(refused)).toBe("409 ASSET_ALREADY_ASSIGNED");
    expect(refused.body.error.details).toEqual({ targetType: "job", jobId: own, managerId: c.pm.userId });
    expect(await f.audit(c, "asset_assigned_to_job")).toHaveLength(1);
    expect((await f.events(c)).filter((event) => event.event_type === "AssetAssigned")).toEqual([
      { event_type: "AssetAssigned", payload: { assetId, assignmentId, targetType: "job", jobId: own } },
    ]);
  });

  it("moves and ends only what is the manager's, and takes back what a finished job holds (D-45)", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const theirs = await f.job(c, c.otherPm);
    const own = await f.job(c, c.pm);
    const first = uuid();
    await assign(c.otherPm, assetId, toJob(theirs), { assignmentId: first });

    expect(f.said(await assign(c.pm, assetId, toJob(own), { replaces: first }))).toBe("403 NOT_YOUR_ASSIGNMENT");
    expect(f.said(await end(c.pm, assetId, first))).toBe("403 NOT_YOUR_ASSIGNMENT");
    expect(f.said(await assign(c.ceo, assetId, toJob(own), { replaces: uuid() }))).toBe("404 NOT_FOUND");
    expect(f.said(await end(c.ceo, assetId, uuid()))).toBe("404 NOT_FOUND");

    // Left on a finished job: any manager may take it back, and a new assignment ends it by itself.
    await closeJob(c, theirs);
    const moved = await assign(c.pm, assetId, toJob(own));
    expect(f.said(moved)).toBe("201");
    expect(data(await get(c.pm, `/assets/${assetId}/assignments`)).map((row: { endReason: string }) => row.endReason))
      .toEqual([null, "job_over"]);

    const current = data(moved).assignment.assignmentId as string;
    const second = uuid();
    const replaced = await assign(c.pm, assetId, toWorker(c.worker.userId), { assignmentId: second, replaces: current });
    expect(f.said(replaced)).toBe("201");
    expect(f.said(await assign(c.pm, assetId, toJob(own), { replaces: current }))).toBe("409 ASSIGNMENT_CHANGED");
    expect(f.said(await assign(c.pm, assetId, toWorker(c.worker.userId), { replaces: second }))).toBe("200");
    // Any manager for a person's (D-45).
    expect(f.said(await end(c.otherPm, assetId, second))).toBe("200");
    expect(f.said(await end(c.otherPm, assetId, second))).toBe("200");
    expect(data(await get(c.ceo, `/assets/${assetId}`))).toMatchObject({ status: "available", assignment: null });
    expect((await f.audit(c, "asset_assignment_ended")).map((entry) => entry.new_value.endReason)).toEqual([
      "job_over",
      "moved",
      "returned",
    ]);
    // A move stays `assigned`: the stored status changed twice.
    // A job's assignment and its end show in the job's trail; a person's does not.
    expect((await f.audit(c, "asset_status_changed")).map((entry) => [entry.new_value.status, entry.job_id])).toEqual([
      ["assigned", theirs],
      ["available", undefined],
    ]);

    const third = uuid();
    await assign(c.otherPm, assetId, toWorker(c.worker.userId), { assignmentId: third });
    const stale = await f.job(c, c.otherPm);
    const fourth = uuid();
    await assign(c.ceo, assetId, toJob(stale), { assignmentId: fourth, replaces: third });
    await closeJob(c, stale);
    expect(f.said(await end(c.pm, assetId, fourth))).toBe("200");
    expect((await f.audit(c, "asset_status_changed")).at(-1)).toMatchObject({
      job_id: stale,
      external_reference: stale,
    });
  });

  it("sends to maintenance whoever holds it, and does not let it be taken that way", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const theirs = await f.job(c, c.otherPm);
    await assign(c.otherPm, assetId, toJob(theirs));
    const maintenanceId = uuid();
    const started = await repair(c.pm, assetId, { maintenanceId, notes: "Belt\nsnapped" });
    expect(f.said(started)).toBe("201");
    expect(data(started)).toMatchObject({
      status: "maintenance",
      assignment: null,
      openMaintenance: { maintenanceId, notes: "Belt\nsnapped", endedAssignment: { jobId: theirs } },
    });
    expect((await f.audit(c, "asset_status_changed")).at(-1)).toMatchObject({ job_id: theirs });
    expect(f.said(await repair(c.pm, assetId, { maintenanceId }))).toBe("200");
    expect(f.said(await repair(c.ceo, assetId, { maintenanceId }))).toBe("409 ID_IN_USE");
    expect(f.said(await repair(c.ceo, assetId))).toBe("409 ALREADY_IN_MAINTENANCE");
    expect(f.said(await assign(c.ceo, assetId, toJob(theirs)))).toBe("422 ASSET_IN_MAINTENANCE");
    expect(f.said(await complete(c.pm, assetId, maintenanceId))).toBe("403 NOT_YOUR_ASSIGNMENT");
    expect(f.said(await complete(c.ceo, assetId, uuid()))).toBe("404 NOT_FOUND");
    const done = await complete(c.otherPm, assetId, maintenanceId, { notes: "Fixed" });
    expect(data(done)).toMatchObject({ status: "available", openMaintenance: null });
    expect(f.said(await complete(c.otherPm, assetId, maintenanceId))).toBe("200");
    expect(data(await get(c.pm, `/assets/${assetId}/maintenance`))).toMatchObject([
      { maintenanceId, completionNotes: "Fixed", completedBy: { userId: c.otherPm.userId } },
    ]);
    expect(await f.audit(c, "asset_maintenance_completed")).toHaveLength(1);

    // One that ended nothing is anyone's to complete; a finished job's too.
    const again = uuid();
    await repair(c.pm, assetId, { maintenanceId: again });
    expect(f.said(await complete(c.otherPm, assetId, again))).toBe("200");
    await assign(c.otherPm, assetId, toJob(theirs));
    const last = uuid();
    await repair(c.otherPm, assetId, { maintenanceId: last });
    await closeJob(c, theirs);
    expect(f.said(await complete(c.pm, assetId, last))).toBe("200");
  });

  it("reads `in_use` from a shift, and says so on the command that ends it", async () => {
    const c = await f.company();
    const [onJob, held, atSite] = [await create(c), await create(c), await create(c)];
    const jobId = await f.job(c, c.pm);
    const { siteId } = await f.site(c, c.pm);
    await assign(c.ceo, onJob, toJob(jobId));
    await assign(c.ceo, held, toWorker(c.worker.userId));
    await assign(c.ceo, atSite, toSite(siteId));
    expect(data(await get(c.ceo, `/assets/${onJob}`))).toMatchObject({ status: "assigned", shiftOpen: false });
    await shift(c, jobId, c.worker.userId);
    const all = data(await get(c.ceo, "/assets"));
    expect(all.map((row: { status: string }) => row.status)).toEqual(["in_use", "in_use", "assigned"]);
    const assignmentId = data(await get(c.ceo, `/assets/${held}`)).assignment.assignmentId as string;
    expect(data(await end(c.ceo, held, assignmentId))).toMatchObject({ status: "available", shiftOpen: true });
    expect(data(await repair(c.ceo, onJob))).toMatchObject({ status: "maintenance", shiftOpen: true });
  });

  it("shows another manager's job usage without whose it was (D-46)", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const jobId = await f.job(c, c.otherPm);
    const { recordId, submissionId } = await f.usedAsset(c, assetId, jobId, 90);
    await f.owner(
      `INSERT INTO inventory.asset_usage (company_id, equipment_record_id, asset_id, job_id, worker_id, submission_id,
         duration_minutes) VALUES ($1,$2,$3,$4,$5,$6,90)`,
      [c.companyId, recordId, assetId, jobId, c.worker.userId, submissionId],
    );
    const shown = { equipmentRecordId: recordId, durationMinutes: 90 };
    for (const who of [c.otherPm, c.ceo]) {
      expect(data(await get(who, `/assets/${assetId}/usage`))).toMatchObject([
        { ...shown, jobId, jobTitle: "Clean", worker: { userId: c.worker.userId, displayName: "worker person" }, submissionId },
      ]);
    }
    expect(data(await get(c.pm, `/assets/${assetId}/usage`))).toMatchObject([
      { ...shown, jobId: null, jobTitle: null, worker: null, submissionId: null },
    ]);
    expect(f.said(await get(c.pm, `/assets/${uuid()}/usage`))).toBe("404 NOT_FOUND");
  });
});

describe("lists, catalogue and holdings (Q4a-09, 10, 12, F4a-6)", () => {
  it("lists equipment left on a finished job, an archived site or a person no longer working", async () => {
    const c = await f.company();
    const [a, b, d, e] = [await create(c), await create(c), await create(c), await create(c)];
    const jobId = await f.job(c, c.pm);
    const open = await f.job(c, c.pm);
    const { siteId } = await f.site(c, c.pm);
    const leaver = await f.user(c.companyId, "worker");
    await signsIn(leaver);
    await assign(c.ceo, a, toJob(jobId));
    await assign(c.ceo, b, toWorker(leaver.userId));
    await assign(c.ceo, d, toSite(siteId));
    await assign(c.ceo, e, toJob(open));
    await closeJob(c, jobId);
    await f.archiveSite(c, siteId);
    await f.owner(
      "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE company_id = $1 AND user_id = $2",
      [c.companyId, leaver.userId],
    );
    for (const [list, assetId] of [["job-over", a], ["holder-inactive", b], ["site-archived", d]] as const) {
      const answer = await get(c.pm, `/assets/attention/${list}`);
      expect(ids(answer), list).toEqual([assetId]);
      expect(answer.body.pagination.nextCursor).toBeNull();
    }
    expect(f.said(await get(c.worker, "/assets/attention/job-over"))).toBe("403 FORBIDDEN");

    const held = await get(c.ceo, `/auth/users/${leaver.userId}/reactivation`);
    expect(data(held).equipment).toMatchObject({
      available: true,
      assetAssignments: { items: [{ assetId: b, name: "Scrubber" }], truncated: false },
      vans: { items: [], truncated: false },
    });
  });

  it("shows a returning worker their van", async () => {
    const c = await f.company();
    const holder = await f.user(c.companyId, "worker");
    await signsIn(holder);
    const van = await f.ok(c.ceo, "post", "/locations", {
      locationId: uuid(), type: "vehicle", name: "Van 2", holderWorkerId: holder.userId,
    });
    await f.owner(
      "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE company_id = $1 AND user_id = $2",
      [c.companyId, holder.userId],
    );
    const answer = await get(c.ceo, `/auth/users/${holder.userId}/reactivation`);
    expect(f.said(answer), JSON.stringify(answer.body)).toBe("200");
    expect(data(answer).equipment).toMatchObject({
      assetAssignments: { items: [] },
      vans: { items: [{ locationId: van.locationId, name: "Van 2" }] },
    });
  });

  it("gives a worker the catalogue with no money, place or other holder", async () => {
    const c = await f.company();
    const [mine, free, broken] = [await create(c), await create(c), await create(c)];
    await assign(c.ceo, mine, toWorker(c.worker.userId));
    await repair(c.ceo, broken);
    const row = (assetId: string, over: object) => ({
      assetId, name: "Scrubber", type: "cleaning_machine", serialNumber: null, mine: false, active: true, ...over,
    });
    expect(data(await get(c.worker, "/assets/catalogue"))).toEqual([row(mine, { mine: true }), row(free, {})]);
    expect(data(await get(c.worker, `/assets/catalogue?ids=${broken}`))).toEqual([row(broken, { active: false })]);
  });
});

describe("requests (UC4a-24 to 26, Q4a-14, D-43)", () => {
  const ask = (who: Person, body: object) => post(who, "/assets/requests", { requestId: uuid(), ...body });
  const askNew = (who: Person, over: object = {}) =>
    ask(who, { kind: "new_asset", ...fields(), costModel: "per_use", costRate: "7", ...over });
  const approve = (who: Person, requestId: string) => post(who, `/assets/requests/${requestId}/approve`);

  it("makes nothing until the CEO approves, then what the CEO's command makes", async () => {
    const c = await f.company();
    const requestId = uuid();
    expect(f.said(await askNew(c.ceo))).toBe("403 FORBIDDEN");
    const asked = await askNew(c.pm, { requestId, purchaseCost: "50" });
    expect(f.said(asked)).toBe("201");
    expect(data(asked)).toMatchObject({ status: "pending", assetId: null, costRate: "7.00", purchaseCost: "50.00" });
    expect(data(asked)).not.toHaveProperty("newAssetId");
    expect(f.said(await askNew(c.pm, { requestId, purchaseCost: "50.00" }))).toBe("200");
    expect(f.said(await askNew(c.pm, { requestId }))).toBe("409 ID_IN_USE");
    expect(f.said(await askNew(c.otherPm, { requestId, purchaseCost: "50" }))).toBe("409 ID_IN_USE");

    const [row] = await f.owner<{ new_asset_id: string }>(
      "SELECT new_asset_id FROM inventory.asset_requests WHERE request_id = $1",
      [requestId],
    );
    const reserved = row!.new_asset_id;
    expect(f.said(await get(c.ceo, `/assets/${reserved}`))).toBe("404 NOT_FOUND");
    expect(f.said(await assign(c.ceo, reserved, toWorker(c.worker.userId)))).toBe("404 NOT_FOUND");
    expect(ids(await get(c.ceo, "/assets"))).toEqual([]);
    expect(data(await get(c.ceo, `/assets/requests/${requestId}`)).current).toBeNull();

    expect(f.said(await approve(c.pm, requestId))).toBe("403 FORBIDDEN");
    const approved = await approve(c.ceo, requestId);
    expect(data(approved)).toMatchObject({ status: "approved", assetId: reserved, decidedBy: { userId: c.ceo.userId } });
    expect(f.said(await approve(c.ceo, requestId))).toBe("200");
    expect(data(await get(c.pm, `/assets/${reserved}`))).toMatchObject({
      rate: { costRate: "7.00", setBy: { userId: c.ceo.userId } },
      purchaseCost: { purchaseCost: "50.00" },
    });
    expect(await f.audit(c, "asset_created")).toMatchObject([
      { metadata: { assetRequestId: requestId, requestedBy: c.pm.userId } },
    ]);
    expect(await f.audit(c, "asset_request_approved")).toHaveLength(1);
    expect(await f.audit(c, "asset_requested")).toMatchObject([{ new_value: { kind: "new_asset", status: "pending" } }]);
  });

  it("asks against the figure it saw, and refuses one that has moved", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const rateId = data(await get(c.pm, `/assets/${assetId}`)).rate.id as string;
    const rate = (over: object = {}) => ({
      kind: "rate", assetId, costModel: "per_hour", costRate: "6", againstRateId: rateId, ...over,
    });
    const cost = (over: object = {}) => ({
      kind: "purchase_cost", assetId, purchaseCost: "10", againstPurchaseCostId: null, ...over,
    });
    expect(f.said(await ask(c.pm, rate({ costRate: "4.50" })))).toBe("422 REQUEST_NOT_NEEDED");
    expect(f.said(await ask(c.pm, rate({ againstRateId: uuid() })))).toBe("409 RATE_CHANGED");
    expect(f.said(await ask(c.pm, rate({ assetId: uuid() })))).toBe("404 NOT_FOUND");
    expect(f.said(await ask(c.pm, rate({ name: "x" })))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await ask(c.pm, cost({ againstPurchaseCostId: undefined })))).toBe("400 VALIDATION_ERROR");
    const requestId = uuid();
    expect(f.said(await ask(c.pm, { requestId, ...rate() }))).toBe("201");
    expect(f.said(await ask(c.pm, rate()))).toBe("409 REQUEST_PENDING");
    expect(f.said(await ask(c.otherPm, rate()))).toBe("201");
    const costRequest = uuid();
    expect(f.said(await ask(c.pm, { requestId: costRequest, ...cost() }))).toBe("201");
    expect(data(await get(c.ceo, `/assets/requests/${requestId}`))).toMatchObject({
      name: "Scrubber",
      current: { assetStatus: "available", rate: { costRate: "4.50" }, purchaseCost: null },
    });
    expect(data(await get(c.pm, `/assets/requests/${requestId}`))).not.toHaveProperty("current");

    await f.ok(c.ceo, "post", `/assets/${assetId}/rate`, { costModel: "per_hour", costRate: "5" });
    expect(f.said(await approve(c.ceo, requestId))).toBe("409 RATE_CHANGED");
    expect(f.said(await approve(c.ceo, costRequest))).toBe("200");
    await f.ok(c.pm, "post", `/assets/requests/${requestId}/withdraw`);
    expect(data(await get(c.ceo, `/assets/${assetId}`)).purchaseCost.purchaseCost).toBe("10.00");

    // A purchase cost asked against a row that has been replaced.
    const stale = uuid();
    const costId = data(await get(c.pm, `/assets/${assetId}`)).purchaseCost.id as string;
    await ask(c.pm, { requestId: stale, ...cost({ purchaseCost: "12", againstPurchaseCostId: costId }) });
    await f.ok(c.ceo, "post", `/assets/${assetId}/purchase-cost`, { purchaseCost: "11" });
    expect(f.said(await approve(c.ceo, stale))).toBe("409 RATE_CHANGED");

    await retire(c.ceo, assetId);
    expect(f.said(await ask(c.pm, rate()))).toBe("422 ASSET_RETIRED");
  });

  it("is declined with a reason or withdrawn, each by its own person", async () => {
    const c = await f.company();
    const [one, two] = [uuid(), uuid()];
    await askNew(c.pm, { requestId: one });
    await askNew(c.otherPm, { requestId: two });
    expect(data(await get(c.pm, "/assets/requests")).map((r: { requestId: string }) => r.requestId)).toEqual([one]);
    expect(data(await get(c.ceo, "/assets/requests?status=pending"))).toHaveLength(2);
    expect(f.said(await get(c.pm, `/assets/requests/${two}`))).toBe("404 NOT_FOUND");
    expect(f.said(await post(c.pm, `/assets/requests/${two}/withdraw`))).toBe("404 NOT_FOUND");
    expect(f.said(await post(c.ceo, `/assets/requests/${one}/withdraw`))).toBe("403 FORBIDDEN");
    expect(f.said(await post(c.ceo, `/assets/requests/${one}/decline`, {}))).toBe("400 VALIDATION_ERROR");
    expect(f.said(await post(c.ceo, `/assets/requests/${one}/decline`, { note: "No" }))).toBe("200");
    expect(f.said(await post(c.ceo, `/assets/requests/${one}/decline`, { note: "No" }))).toBe("200");
    expect(f.said(await approve(c.ceo, one))).toBe("409 REQUEST_NOT_PENDING");
    expect(f.said(await post(c.otherPm, `/assets/requests/${two}/withdraw`))).toBe("200");
    expect(await f.audit(c, "asset_request_declined")).toHaveLength(1);
    expect(await f.audit(c, "asset_request_withdrawn")).toHaveLength(1);
    expect(await f.audit(c, "asset_created")).toEqual([]);
  });

  it("refuses an approval whose place has gone, leaving the request waiting", async () => {
    const c = await f.company();
    await f.depot(c);
    // The first depot is the company's default, which is never inactive.
    const depotId = await f.depot(c, "Second");
    const requestId = uuid();
    await askNew(c.pm, { requestId, locationId: depotId });
    await f.owner("UPDATE inventory.stock_locations SET status = 'inactive' WHERE location_id = $1", [depotId]);
    expect(f.said(await approve(c.ceo, requestId))).toBe("422 LOCATION_NOT_AVAILABLE");
    expect(data(await get(c.ceo, `/assets/requests/${requestId}`)).status).toBe("pending");
    expect(ids(await get(c.ceo, "/assets"))).toEqual([]);
  });

  it("counts both kinds of request towards one limit", async () => {
    const c = await f.company();
    const depotId = await f.depot(c);
    const itemId = await f.item(c);
    await f.receive(c.ceo, itemId, depotId, "5");
    await f.owner(
      `INSERT INTO inventory.asset_requests (company_id, request_id, kind, new_asset_id, name, asset_type, cost_model,
         cost_rate, currency, requested_by)
       SELECT $1, gen_random_uuid(), 'new_asset', gen_random_uuid(), 'X', 'power_tool', 'per_use', 1, 'GBP', $2
         FROM generate_series(1, 49)`,
      [c.companyId, c.pm.userId],
    );
    const writeOff = () =>
      post(c.pm, "/write-off-requests", {
        requestId: uuid(), itemId, locationId: depotId, quantity: "1", reason: "Lost",
      });
    expect(f.said(await writeOff())).toBe("201");
    const refused = await askNew(c.pm);
    expect(f.said(refused)).toBe("429 REQUEST_LIMIT");
    expect(refused.headers["retry-after"]).toBeDefined();
    expect(f.said(await askNew(c.otherPm))).toBe("201");
  });
});

describe("closing a job (D-39, F4a-7)", () => {
  const closure = (jobId: string) => `/review-centre/jobs/${jobId}/closure`;
  const close = (who: Person, jobId: string, items: readonly object[]) =>
    post(who, closure(jobId), { acknowledged: items });
  /** A job completed and waiting to be closed. */
  async function finished(c: Company, jobId: string) {
    for (const change of ["status = 'scheduled'", "status = 'active'", "status = 'pending_closure', completed_at = now()"]) {
      await f.owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [jobId]);
    }
  }
  async function held(c: Company, target: object) {
    const assetId = await create(c);
    const assignmentId = uuid();
    expect(f.said(await assign(c.ceo, assetId, target, { assignmentId }))).toBe("201");
    return { assetId, assignmentId };
  }
  const named = (assignmentId: string) => ({ kind: "asset_assignment", id: assignmentId });
  const rows = (c: Company) =>
    f.owner(
      `SELECT to_jsonb(a)::text AS row FROM inventory.asset_assignments a WHERE company_id = $1
        UNION ALL SELECT to_jsonb(s)::text FROM inventory.assets s WHERE company_id = $1 ORDER BY 1`,
      [c.companyId],
    );

  it("lists everything still assigned to the job, and closes only when all of it is named", async () => {
    const c = await f.company();
    const jobId = await f.job(c, c.pm);
    const otherJob = await f.job(c, c.pm);
    const { siteId } = await f.site(c, c.pm);
    const both = [await held(c, toJob(jobId)), await held(c, toJob(jobId))].sort((a, b) =>
      a.assetId < b.assetId ? -1 : 1,
    );
    const returned = await held(c, toJob(jobId));
    expect(f.said(await end(c.pm, returned.assetId, returned.assignmentId))).toBe("200");
    for (const target of [toWorker(c.worker.userId), toSite(siteId), toJob(otherJob)]) await held(c, target);
    // Something of Operational's own, unfinished: it is listed first, in the order of the kinds.
    const milestoneId = uuid();
    await f.owner(
      `INSERT INTO operational.job_milestones (company_id, milestone_id, job_id, title, status, created_by)
       VALUES ($1, $2, $3, 'Floors', 'upcoming', $4)`,
      [c.companyId, milestoneId, jobId, c.ceo.userId],
    );
    await finished(c, jobId);
    const items = [{ kind: "milestone", id: milestoneId }, ...both.map((one) => named(one.assignmentId))];
    const before = await rows(c);

    expect(data(await get(c.ceo, closure(jobId))).unfinished).toEqual(items);
    for (const acknowledged of [[], items.slice(1), items.slice(0, -1)]) {
      const refused = await close(c.ceo, jobId, acknowledged);
      expect(f.said(refused)).toBe("409 UNFINISHED_ITEMS");
      expect(refused.body.error.details).toEqual({ items });
    }
    expect(f.closed(jobId)).toEqual([]);

    expect(data(await close(c.ceo, jobId, items))).toEqual({ outcome: "closed" });
    // What is recorded on the closed job: both, and not the one returned.
    expect(f.closed(jobId)).toEqual([items]);
    // Nothing is returned or moved: nobody has confirmed where the things are.
    expect(await rows(c)).toEqual(before);
    for (const one of both) {
      expect(data(await get(c.pm, `/assets/${one.assetId}`)).assignment).toMatchObject({ jobId, jobOver: true });
    }
  });

  it("records nothing of an item that was returned after it was named", async () => {
    const c = await f.company();
    const jobId = await f.job(c, c.pm);
    const one = await held(c, toJob(jobId));
    await finished(c, jobId);
    expect(f.said(await end(c.pm, one.assetId, one.assignmentId))).toBe("200");
    expect(data(await close(c.ceo, jobId, [named(one.assignmentId)]))).toEqual({ outcome: "closed" });
    expect(f.closed(jobId)).toEqual([[]]);
  });

  it("can gain nothing once it waits to be closed: equipment goes to an unfinished job alone", async () => {
    const c = await f.company();
    const jobId = await f.job(c, c.pm);
    const assetId = await create(c);
    await finished(c, jobId);
    expect(f.said(await assign(c.ceo, assetId, toJob(jobId)))).toBe("422 JOB_NOT_OPEN");
  });

  it("answers the port for this company's job alone, to the CEO alone", async () => {
    const c = await f.company();
    const other = await f.company();
    const jobId = await f.job(c, c.pm);
    const one = await held(c, toJob(jobId));
    expect(await f.equipmentOnJob(c.ceo, jobId.toUpperCase())).toEqual([named(one.assignmentId)]);
    expect(await f.equipmentOnJob(other.ceo, jobId)).toEqual([]);
    expect(await f.equipmentOnJob(c.ceo, uuid())).toEqual([]);
    expect(await f.equipmentOnJob(c.ceo, "none")).toEqual([]);
    await expect(f.equipmentOnJob(c.pm, jobId)).rejects.toThrow("review_centre.unfinishedAssets");
  });
});

describe("races", () => {
  // `NO KEY UPDATE`: a key check does not wait for it, so only the module's own locks do.
  const holdAsset = (assetId: string) =>
    ["SELECT 1 FROM inventory.assets WHERE asset_id = $1 FOR NO KEY UPDATE", [assetId]] as const;
  const holdRequest = (requestId: string) =>
    ["SELECT 1 FROM inventory.asset_requests WHERE request_id = $1 FOR NO KEY UPDATE", [requestId]] as const;

  it("assigns one of two, and each order against retiring and maintenance", async () => {
    const c = await f.company();
    const other = await f.user(c.companyId, "worker");
    const one = await create(c);
    expect(
      await f.behind(holdAsset(one), [
        () => assign(c.pm, one, toWorker(c.worker.userId)),
        () => assign(c.otherPm, one, toWorker(other.userId)),
      ]),
    ).toEqual(["201", "409 ASSET_ALREADY_ASSIGNED"]);

    const two = await create(c);
    expect(
      await f.behind(holdAsset(two), [() => assign(c.pm, two, toWorker(c.worker.userId)), () => retire(c.ceo, two)]),
    ).toEqual(["201", "409 ASSIGNMENT_OPEN"]);
    const three = await create(c);
    expect(
      await f.behind(holdAsset(three), [() => retire(c.ceo, three), () => assign(c.pm, three, toWorker(other.userId))]),
    ).toEqual(["200", "422 ASSET_RETIRED"]);

    const four = await create(c);
    expect(
      await f.behind(holdAsset(four), [() => repair(c.otherPm, four), () => assign(c.pm, four, toWorker(other.userId))]),
    ).toEqual(["201", "422 ASSET_IN_MAINTENANCE"]);
    const five = await create(c);
    expect(
      await f.behind(holdAsset(five), [() => assign(c.pm, five, toWorker(other.userId)), () => repair(c.otherPm, five)]),
    ).toEqual(["201", "201"]);
    expect(data(await get(c.ceo, `/assets/${five}`))).toMatchObject({ status: "maintenance", assignment: null });
  });

  it("waits for the job and the site it assigns to, and answers one of two equal sends", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const jobId = await f.job(c, c.pm);
    const { siteId } = await f.site(c, c.pm);
    expect(
      await f.behind(
        ["SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE", [jobId]],
        [() => assign(c.pm, assetId, toJob(jobId))],
        [
          [
            `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2
              WHERE job_id = $1`,
            [jobId, c.ceo.userId],
          ],
        ],
      ),
    ).toEqual(["422 JOB_NOT_OPEN"]);
    expect(
      await f.behind(
        ["SELECT 1 FROM operational.sites WHERE site_id = $1 FOR UPDATE", [siteId]],
        [() => assign(c.pm, assetId, toSite(siteId))],
        [
          [
            "UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1",
            [siteId, c.ceo.userId],
          ],
        ],
      ),
    ).toEqual(["422 SITE_ARCHIVED"]);

    const assignmentId = uuid();
    const send = () => assign(c.pm, assetId, toWorker(c.worker.userId), { assignmentId });
    expect(await f.behind(holdAsset(assetId), [send, send])).toEqual(["201", "200"]);
    expect(await f.audit(c, "asset_assigned_to_worker")).toHaveLength(1);
  });

  it("gives no equipment to a worker archived while the assignment waited", async () => {
    const c = await f.company();
    const assetId = await create(c);
    expect(
      await f.behind(holdAsset(assetId), [() => assign(c.pm, assetId, toWorker(c.worker.userId))], [
        [
          "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1",
          [c.worker.userId],
        ],
      ]),
    ).toEqual(["422 HOLDER_NOT_ALLOWED"]);
  });

  it("ends an assignment once and completes a repair once", async () => {
    const c = await f.company();
    const assetId = await create(c);
    const assignmentId = uuid();
    await assign(c.pm, assetId, toWorker(c.worker.userId), { assignmentId });
    const ending = (who: Person) => () => end(who, assetId, assignmentId);
    expect(await f.behind(holdAsset(assetId), [ending(c.pm), ending(c.otherPm)])).toEqual(["200", "200"]);
    expect(await f.audit(c, "asset_assignment_ended")).toHaveLength(1);

    const maintenanceId = uuid();
    await repair(c.pm, assetId, { maintenanceId });
    const completing = (who: Person) => () => complete(who, assetId, maintenanceId);
    expect(await f.behind(holdAsset(assetId), [completing(c.pm), completing(c.otherPm)])).toEqual(["200", "200"]);
    expect(await f.audit(c, "asset_maintenance_completed")).toHaveLength(1);
  });

  it("decides a request once, whoever comes first", async () => {
    const c = await f.company();
    const second = await f.user(c.companyId, "ceo");
    const asked = async () => {
      const requestId = uuid();
      await post(c.pm, "/assets/requests", {
        requestId, kind: "new_asset", ...fields(), costModel: "per_use", costRate: "7",
      });
      return requestId;
    };
    const approve = (who: Person, id: string) => () => post(who, `/assets/requests/${id}/approve`);
    const withdraw = (id: string) => () => post(c.pm, `/assets/requests/${id}/withdraw`);

    const one = await asked();
    expect(await f.behind(holdRequest(one), [approve(c.ceo, one), approve(second, one)])).toEqual([
      "200",
      "409 REQUEST_NOT_PENDING",
    ]);
    expect(await f.audit(c, "asset_created")).toHaveLength(1);
    const two = await asked();
    expect(await f.behind(holdRequest(two), [approve(c.ceo, two), withdraw(two)])).toEqual([
      "200",
      "409 REQUEST_NOT_PENDING",
    ]);
    const three = await asked();
    expect(await f.behind(holdRequest(three), [withdraw(three), approve(c.ceo, three)])).toEqual([
      "200",
      "409 REQUEST_NOT_PENDING",
    ]);
    expect(await f.audit(c, "asset_created")).toHaveLength(2);
  });

  it("approves a rate only if it is still the one asked against", async () => {
    const c = await f.company();
    const second = await f.user(c.companyId, "ceo");
    const assetId = await create(c);
    const rateId = data(await get(c.pm, `/assets/${assetId}`)).rate.id;
    const rateRequest = uuid();
    await post(c.pm, "/assets/requests", {
      requestId: rateRequest, kind: "rate", assetId, costModel: "per_use", costRate: "8", againstRateId: rateId,
    });
    const approve = () => post(c.ceo, `/assets/requests/${rateRequest}/approve`);
    expect(
      await f.behind(holdAsset(assetId), [
        () => post(second, `/assets/${assetId}/rate`, { costModel: "per_use", costRate: "3" }),
        approve,
      ]),
    ).toEqual(["200", "409 RATE_CHANGED"]);
    expect(await f.behind(holdAsset(assetId), [() => retire(second, assetId), approve])).toEqual([
      "200",
      "422 ASSET_RETIRED",
    ]);
  });
});
