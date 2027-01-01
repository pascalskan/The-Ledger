import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createSystemContext,
  createUnitOfWorkRunner,
  createApiApp,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  type AuthKeys,
  type TestPools,
} from "../../platform/testing/index";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { tenantModule } from "../tenant";
import { seedCatalogued } from "./catalogue-fixture.test";
import { createReviewCentreModule, submittersInReview, type UsageCatalogue } from "./index";
import { warningRepository } from "./infrastructure/warning-repository";

/** The rate in any form it is written (7391.17, 7391.1700, 7391, 739117 in minor units), never a part of an id or of a time. */
const RATE_MARK = /(?<![0-9A-Za-z.])(?<![0-9A-Fa-f]-)7391(?:17)?(?![0-9A-Za-z])(?!-[0-9A-Fa-f])/;

// Part 4.3 against the real database and through real HTTP: the queue, the history, a submission as a
// reviewer is shown it, open, reject and a file's download (§4.2 to §4.5, §5.5). Items other than
// hours are seeded as the owner.

/** A rate nothing else holds, so that a search of answers for it means something. */
const RATE = "7391.17";

/** A catalogue that knows every id it is asked of: the items discontinued, the assets elsewhere. */
const usageCatalogue: UsageCatalogue = {
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async (_uow, { stockItemIds, assetIds }) => ({
    stock: stockItemIds.map((id) => ({ id, name: "Cable", unit: "m", status: "discontinued" as const })),
    assets: assetIds.map((id) => ({ id, name: "Saw", status: "assigned" as const, assignment: "elsewhere" as const })),
  }),
  suggestStockLocations: async (_uow, { stockItemIds }) =>
    stockItemIds.map((stockItemId) => ({ stockItemId, locationId: stockItemId, name: "Store" })),
  judgeNamedLocations: async () => null,
};

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;
const logged: string[] = [];

beforeAll(async () => {
  pools = createTestPools();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      // Every request looks its company up, so that a slow run counts the same statements as a fast one.
      TENANT_STATUS_CACHE_MS: "0",
      TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (line) => void logged.push(line) } });
  const registries = buildRegistries({
    modules: [createIdentityModule({ provideCeoReentry: true }), tenantModule, operationalModule, createReviewCentreModule({ usageCatalogue, requireApprovalEffects: false })],
    process: "api",
    pool: pools.app,
    logger,
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    appOrigin: "http://localhost:5000",
    emailTransport: noProviderEmailTransport,
  });
  app = createApiApp({ config, logger, db: pools.app, auth, registries });
});
afterAll(async () => {
  await pools.end();
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

async function call(who: Person, method: "get" | "post", path: string, body?: object) {
  const sid = randomUUID();
  await owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, who.companyId, who.userId],
  );
  const token = await signPlatformToken(
    { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
    auth.platform,
  );
  const request = supertest(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function ok(who: Person, path: string, body: object, status = 201) {
  const res = await call(who, "post", path, body);
  expect([path, res.status, res.body.error]).toEqual([path, status, undefined]);
  return res.body.data;
}

async function user(companyId: string, role: Role): Promise<Person> {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, 'Ada', 'active', now())`,
    [companyId, userId],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return { companyId, userId, role };
}

/** A company with a scheduled job on which its worker is assigned, at `RATE`. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const [ceo, pm, worker] = [await user(companyId, "ceo"), await user(companyId, "pm"), await user(companyId, "worker")];
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await ok(ceo, "/clients", { clientId, name: "Acme" });
  await ok(ceo, "/sites", {
    siteId, clientId, name: "Depot", siteType: "office", assignedPmId: pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  await ok(ceo, "/workers", { userId: worker.userId, classification: "employee", rate: RATE });
  let day = 10;
  const job = async () => {
    const jobId = randomUUID();
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title: "Rewire", assignedPmId: pm.userId, scheduledDate: `2031-01-${(day += 1)}`,
    });
    await ok(pm, `/jobs/${jobId}/assignments`, { workerId: worker.userId });
    await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    return jobId;
  };
  return { companyId, ceo, pm, worker, job, jobId: await job() };
}

type World = Awaited<ReturnType<typeof world>>;

/** One moment for the file, so that two times an hour apart are exactly an hour apart. */
const NOW = Math.floor(Date.now() / 1000) * 1000;
/** A device's time, some hours ago. */
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const completed = (w: World, change: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(3), endedAt: ago(2), breakMinutes: 0, offlineQueued: false,
  ...change,
});


/** A shift of the worker ended through the real routes, and its timesheet. */
async function hours(w: World, hoursAgo: number, change: Record<string, unknown> = {}) {
  const sent = completed(w, { startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), ...change });
  await ok(w.worker, "/workers/me/shifts", sent);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [sent.shiftId],
  );
  return row!.submission_id;
}

/** A header and its expense as the owner, in one transaction as the database asks. */
async function expense(
  w: World,
  change: { readonly header?: Record<string, unknown>; readonly content?: Record<string, unknown> } = {},
) {
  const id = randomUUID();
  const header = {
    company_id: w.companyId, submission_id: id, submission_type: "expense", job_id: w.jobId,
    submitter_id: w.worker.userId, requires_ceo: false, ...change.header,
  };
  const content = {
    company_id: w.companyId, submission_id: id, amount: "12.50", category: "travel", date_incurred: "2026-03-02",
    description: "Bus", ...change.content,
  };
  await pools.owner.inTransaction(async (client) => {
    for (const [table, row] of [["submissions", header], ["expense_submissions", content]] as const) {
      const columns = Object.keys(row);
      await client.query(
        `INSERT INTO review.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
    }
  });
  return id;
}

/** An expense with a receipt that has arrived, or only been declared. */
async function withReceipt(w: World, arrived: boolean) {
  const id = randomUUID();
  const fileId = randomUUID();
  await pools.owner.inTransaction(async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo)
       VALUES ($1, $2, 'expense', $3, $4, false)`,
      [w.companyId, id, w.jobId, w.worker.userId],
    );
    await client.query(
      `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
       VALUES ($1, $2, '40.00', 'travel', '2026-03-04', 'Train')`,
      [w.companyId, id],
    );
    await client.query(
      `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size,
                                 uploaded_by)
       VALUES ($1, $2, $3, 'receipt', 1, 'image/jpeg', 10, $4)`,
      [w.companyId, fileId, id, w.worker.userId],
    );
    if (arrived) {
      await client.query("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [
        fileId,
        `${w.companyId}/files/${randomUUID()}`,
      ]);
    }
  });
  return { id, fileId };
}

const get = async (who: Person, path: string) => {
  const res = await call(who, "get", `/review-centre${path}`);
  return { status: res.status, body: res.body, data: res.body.data, code: res.body.error?.code as string | undefined };
};
const post = async (who: Person, path: string, body?: object) => {
  const res = await call(who, "post", `/review-centre${path}`, body);
  return { status: res.status, data: res.body.data, code: res.body.error?.code as string | undefined };
};
const ids = (rows: readonly { submissionId: string }[]) => rows.map((row) => row.submissionId);
const REASON = "The times are wrong.";

/** The job finished as the owner, a status at a time: what closing checks is not this module's. */
async function close(jobId: string) {
  for (const change of [
    "status = 'active'",
    "status = 'pending_closure', completed_at = now()",
    "status = 'closed', closed_at = now(), closed_by = created_by",
  ]) {
    await owner(`UPDATE operational.jobs SET ${change}, updated_at = now() WHERE job_id = $1`, [jobId]);
  }
}
const manage = (jobId: string, userId: string) =>
  owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [jobId, userId]);

describe("the queue and the history", () => {
  it("refuses a cursor that names no real time", async () => {
    const w = await world();
    for (const at of ["x", "2026-02-30T10:00:00.000000Z", "0000-01-01T00:00:00.000000Z"]) {
      const cursor = Buffer.from(JSON.stringify({ at, id: randomUUID() })).toString("base64url");
      for (const path of ["/queue", "/submissions"]) {
        expect([at, (await get(w.ceo, `${path}?cursor=${cursor}`)).status]).toEqual([at, 400]);
      }
    }
  });

  it("lists what waits in the viewer's scope, oldest first, a page at a time, with the late cost of a closed job", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    const [theirJob, closedJob] = [await w.job(), await w.job()];
    await manage(theirJob, otherPm.userId);
    const first = await expense(w);
    const theirs = await expense(w, { header: { job_id: theirJob } });
    const late = await expense(w, { header: { job_id: closedJob, arrived_late: true } });
    // A row on a closed job that is not a late cost is in the history alone.
    const left = await expense(w, { header: { job_id: closedJob } });
    await close(closedJob);

    const all = await get(w.ceo, "/queue");
    expect([all.status, ids(all.data), all.body.approvalAvailable]).toEqual([200, [first, theirs, late, left], false]);
    expect(Object.keys(all.data[0]).sort()).toEqual([
      "arrivedLate", "canDecide", "enteredFor", "isCorrection", "isDirect", "job", "opened", "requiresCeo", "status",
      "submissionId", "submittedAt", "submitter", "type",
    ]);
    expect(ids((await get(w.pm, "/queue")).data)).toEqual([first, late]);
    expect(ids((await get(otherPm, "/queue")).data)).toEqual([theirs]);

    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await get(w.pm, `/queue?limit=1${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);
      walked.push(...ids(page.data));
      cursor = page.body.pagination.nextCursor;
    } while (cursor !== null && walked.length < 9);
    expect(walked).toEqual([first, late]);

    expect(ids((await get(w.ceo, `/queue?jobId=${theirJob}`)).data)).toEqual([theirs]);
    expect(ids((await get(w.ceo, "/queue?type=timesheet")).data)).toEqual([]);
    expect(ids((await get(w.ceo, `/queue?submitterId=${w.ceo.userId}`)).data)).toEqual([]);
    expect((await get(w.ceo, "/queue?jobId=x")).status).toBe(400);
    expect((await get(w.ceo, "/queue?status=approved")).status).toBe(400);
    expect((await get(w.worker, "/queue")).code).toBe("FORBIDDEN");

    expect(ids((await get(w.pm, "/submissions")).data)).toEqual([left, late, first]);
    expect((await post(w.ceo, `/expenses/${first}/reject`, { reason: REASON })).status).toBe(200);
    const decided = await get(w.ceo, "/submissions?status=decided");
    expect([ids(decided.data), decided.data[0].decidedBy.userId, decided.data[0].correctionCount]).toEqual([
      [first], w.ceo.userId, 0,
    ]);
    expect(ids((await get(w.ceo, "/submissions?status=pending_review")).data)).toEqual([left, late, theirs]);
  });

  it("asks no more statements for more rows or more closed jobs", async () => {
    const w = await world();
    const count = async () =>
      (await statementsDuring(pools.owner, async () => expect((await get(w.pm, "/queue")).status).toBe(200))).length;
    await expense(w);
    const one = await count();
    for (let i = 0; i < 4; i += 1) {
      const other = await user(w.companyId, "worker");
      await expense(w, { header: { job_id: await w.job(), submitter_id: other.userId } });
    }
    expect(await count()).toBe(one);
    const finished = async () => {
      const jobId = await w.job();
      await expense(w, { header: { job_id: jobId, arrived_late: true } });
      await close(jobId);
    };
    await finished();
    const withOne = await count();
    for (let i = 0; i < 4; i += 1) await finished();
    expect(await count()).toBe(withOne);
  });
});

/** A module's unit of work, for what has no route. */
const inUnit = <T>(companyId: string, work: Parameters<ReturnType<typeof createUnitOfWorkRunner>["run"]>[2]) =>
  createUnitOfWorkRunner({ pool: pools.app }).run(
    "review_centre",
    createSystemContext(companyId, "review-reads-test"),
    work,
  ) as Promise<T>;

type FlagView = { code: string; rows?: Record<string, unknown>[]; lines?: unknown[] };
const flagsOf = (data: { flags: FlagView[] }) => Object.fromEntries(data.flags.map((flag) => [flag.code, flag]));

describe("what a detail is made of", () => {
  it("gives a report its lines, observations and photos, with the usage flags and the missing files", async () => {
    const w = await world();
    await hours(w, 6);
    const [shift] = await owner<{ shift_id: string }>("SELECT shift_id FROM review.submissions WHERE company_id = $1", [
      w.companyId,
    ]);
    const [id, itemId, assetId] = [randomUUID(), randomUUID(), randomUUID()];
    await seedCatalogued(pools.owner, w.companyId, w.ceo.userId, { stock: [itemId], assets: [assetId] });
    await pools.owner.inTransaction(async (client) => {
      const insert = (text: string, values: unknown[]) => client.query(text, [w.companyId, id, ...values]);
      await insert(
        `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo)
         VALUES ($1, $2, 'report', $3, $4, $5, false)`,
        [w.jobId, w.worker.userId, shift!.shift_id],
      );
      await insert("INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, 'Rewired')", []);
      await insert(
        `INSERT INTO review.report_stock_lines (company_id, submission_id, line_no, stock_item_id, quantity, unit)
         VALUES ($1, $2, 1, $3, 2, 'boxes')`,
        [itemId],
      );
      await insert(
        `INSERT INTO review.report_equipment_lines (company_id, submission_id, line_no, asset_id, duration_minutes)
         VALUES ($1, $2, 1, $3, 15)`,
        [assetId],
      );
      await insert(
        `INSERT INTO review.report_qa_observations (company_id, submission_id, observation_no, observation_type, description)
         VALUES ($1, $2, 1, 'defect', 'Cracked cover')`,
        [],
      );
      for (const [purpose, observationNo, position] of [["qa_photo", 1, 1], ["report_photo", null, 2]]) {
        await insert(
          `INSERT INTO review.files (company_id, file_id, submission_id, purpose, observation_no, position, content_type,
                                     byte_size, uploaded_by)
           VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, 'image/png', 10, $6)`,
          [purpose, observationNo, position, w.worker.userId],
        );
      }
    });

    const opened = await post(w.pm, `/reports/${id}/open`);
    expect(opened.status).toBe(200);
    expect(opened.data.stockLines).toEqual([
      {
        lineNo: 1, stockItemId: itemId, name: "Cable", unit: "boxes", status: "discontinued", quantity: "2.000",
        notes: null, suggestedLocation: { locationId: itemId, name: "Store" },
      },
    ]);
    expect(opened.data.observations[0].photos.map((p: { purpose: string }) => p.purpose)).toEqual(["qa_photo"]);
    expect(opened.data.photos.map((p: { purpose: string }) => p.purpose)).toEqual(["report_photo"]);
    const flags = flagsOf(opened.data);
    expect(Object.keys(flags).sort()).toEqual(["asset_elsewhere", "files_missing", "item_discontinued"]);
    expect(flags.asset_elsewhere!.lines).toEqual([{ lineNo: 1, id: assetId }]);
  });

  it("shows another job's overlap without its id, hours that differ from the first, and a chain cut to the scope", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    const theirJob = await w.job();
    await manage(theirJob, otherPm.userId);
    const first = await hours(w, 6);
    await hours(w, 6, { jobId: theirJob });
    expect((await post(w.ceo, `/timesheets/${first}/reject`, { reason: REASON })).status).toBe(200);
    const second = randomUUID();
    await pools.owner.inTransaction(async (client) => {
      const values = [w.companyId, second, first];
      await client.query(
        `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id,
                                         requires_ceo, rejected_submission_ref)
         SELECT company_id, $2, submission_type, job_id, submitter_id, shift_id, requires_ceo, submission_id
           FROM review.submissions WHERE company_id = $1 AND submission_id = $3`,
        values,
      );
      await client.query(
        `INSERT INTO review.timesheet_submissions (company_id, submission_id, worker_id, assignment_id, started_at, ended_at,
                break_minutes, worked_seconds, recorded_by, pm_closed, start_received_at, end_received_at,
                starts_before_assignment, ends_after_removal, ends_after_completion)
         SELECT company_id, $2, worker_id, assignment_id, started_at, ended_at, 10, 3000, recorded_by, false,
                start_received_at, end_received_at, false, false, false
           FROM review.timesheet_submissions WHERE company_id = $1 AND submission_id = $3`,
        values,
      );
      await client.query(
        `INSERT INTO review.timesheet_pricing (company_id, submission_id, worked_seconds, rate, rate_currency, rate_source,
                rate_set_by, billable_seconds, gross_value)
         SELECT company_id, $2, 3000, rate, rate_currency, rate_source, rate_set_by, 3000, round(rate * 3000 / 3600, 2)
           FROM review.timesheet_pricing WHERE company_id = $1 AND submission_id = $3`,
        values,
      );
    });

    const opened = (await post(w.pm, `/timesheets/${second}/open`)).data;
    const flags = flagsOf(opened);
    expect(Object.keys(flags).sort()).toEqual(["hours_differ", "overlap", "resubmission"]);
    expect(Object.keys(flags.overlap!.rows![0]!).sort()).toEqual(["endedAt", "jobId", "managerId", "startedAt", "status"]);
    expect(flags.overlap!.rows![0]).toMatchObject({ jobId: theirJob, managerId: otherPm.userId });
    expect([ids(opened.chain), opened.chainHasHidden]).toEqual([[first, second], false]);
    expect(opened.firstHours).toEqual({ submissionId: first, workedSeconds: 3600, breakMinutes: 0 });
    expect((await get(w.pm, `/timesheets/${first}`)).data.firstHours).toBeNull();

    const elsewhere = await expense(w, { header: { job_id: theirJob } });
    expect((await post(w.ceo, `/expenses/${elsewhere}/reject`, { reason: REASON })).status).toBe(200);
    const moved = await expense(w, { header: { rejected_submission_ref: elsewhere } });
    const cut = (await post(w.pm, `/expenses/${moved}/open`)).data;
    expect([ids(cut.chain), cut.chainHasHidden]).toEqual([[moved], true]);
    const whole = (await post(w.ceo, `/expenses/${moved}/open`)).data;
    expect([ids(whole.chain), whole.chainHasHidden]).toEqual([[elsewhere, moved], false]);
  });

  it("names those with a waiting item, and a manager by the hours they typed", async () => {
    const w = await world();
    const idle = await user(w.companyId, "worker");
    await expense(w);
    expect(await inUnit(w.companyId, (uow) => submittersInReview(uow, [idle.userId, w.worker.userId]))).toEqual([
      w.worker.userId,
    ]);
    for (const from of [30, 20]) {
      await ok(w.pm, `/jobs/${w.jobId}/shifts`, {
        shiftId: randomUUID(), workerId: w.worker.userId, startedAt: ago(from), endedAt: ago(from - 1), breakMinutes: 0,
        reason: "Typed in from the paper sheet",
      });
    }
    await hours(w, 6);
    const warned = (day: number) =>
      inUnit(w.companyId, (uow) => warningRepository.listWarnedHandEntries(uow, { day, week: 1000 } as never));
    expect(await warned(1)).toEqual([{ accountId: w.pm.userId, jobId: w.jobId }]);
    // Two typed and one of the worker's own: the threshold is passed only by counting that one.
    expect(await warned(2)).toEqual([]);

    // Over a week's figure, never at it: two entered by the PM, three timesheets of the worker.
    const inWeek = (query: "listWarnedHandEntries" | "listWarnedTimesheets", week: number) =>
      inUnit<readonly unknown[]>(w.companyId, (uow) => warningRepository[query](uow, { day: 1000, week } as never));
    expect([await inWeek("listWarnedHandEntries", 2), await inWeek("listWarnedTimesheets", 3)]).toEqual([[], []]);
    expect((await inWeek("listWarnedHandEntries", 1)).length).toBe(1);
    expect((await inWeek("listWarnedTimesheets", 2)).length).toBe(1);
  });
});

describe("the flag of an uncorrected CEO cost", () => {
  it.each([true, false])("after a withdrawn correction is sent again, requiring the CEO: %s", async (requiresCeo) => {
    const w = await world();
    const first = await expense(w, { header: { requires_ceo: true }, content: { date_incurred: "2026-02-01" } });
    expect((await post(w.ceo, `/expenses/${first}/open`)).status).toBe(200);
    expect((await post(w.ceo, `/expenses/${first}/reject`, { reason: REASON })).status).toBe(200);
    const correction = { rejected_submission_ref: first, requires_ceo: true };
    const withdrawn = await expense(w, { header: correction });
    expect((await post(w.worker, `/me/submissions/${withdrawn}/withdraw`)).status).toBe(200);
    await expense(w, { header: { ...correction, requires_ceo: requiresCeo } });
    const other = await expense(w, { content: { date_incurred: "2026-04-01" } });

    const flags = flagsOf((await post(w.ceo, `/expenses/${other}/open`)).data);
    expect(ids((flags.uncorrected_ceo_expense?.rows ?? []) as { submissionId: string }[])).toEqual(
      requiresCeo ? [] : [withdrawn],
    );
  });
});

describe("a rejected correction that nothing has corrected", () => {
  it("keeps the flag of an uncorrected CEO cost", async () => {
    const w = await world();
    const rejected = async (header: Record<string, unknown>) => {
      const id = await expense(w, { header: { requires_ceo: true, ...header }, content: { date_incurred: "2026-02-01" } });
      expect((await post(w.ceo, `/expenses/${id}/open`)).status).toBe(200);
      expect((await post(w.ceo, `/expenses/${id}/reject`, { reason: REASON })).status).toBe(200);
      return id;
    };
    const correction = await rejected({ rejected_submission_ref: await rejected({}) });
    const other = await expense(w, { content: { date_incurred: "2026-04-01" } });

    const flags = flagsOf((await post(w.ceo, `/expenses/${other}/open`)).data);
    expect(ids(flags.uncorrected_ceo_expense!.rows as { submissionId: string }[])).toEqual([correction]);
  });
});

describe("withdrawing", () => {
  const withdraw = (who: Person, id: string) => post(who, `/me/submissions/${id}/withdraw`);

  it("answers the sender with their own view, repeats as it is, and then leaves nothing to decide", async () => {
    const w = await world();
    const id = await expense(w);
    const withdrawnAt = async () =>
      (
        await owner<{ at: Date }>("SELECT withdrawn_at AS at FROM review.submissions WHERE submission_id = $1", [id])
      )[0]!.at;

    const first = await withdraw(w.worker, id);
    expect([first.status, first.data.status, first.data.canWithdraw]).toEqual([200, "withdrawn", false]);
    expect(Object.keys(first.data)).not.toContain("flags");
    const once = await withdrawnAt();
    const again = await withdraw(w.worker, id);
    expect([again.status, again.data.status, await withdrawnAt()]).toEqual([200, "withdrawn", once]);
    expect(ids((await get(w.ceo, "/queue")).data)).not.toContain(id);
  });

  it("is not found for anyone else, and refused once opened or decided", async () => {
    const w = await world();
    const id = await expense(w);
    for (const who of [w.pm, w.ceo]) expect((await withdraw(who, id)).status).toBe(404);

    expect((await post(w.ceo, `/expenses/${id}/open`)).status).toBe(200);
    expect((await withdraw(w.worker, id)).code).toBe("REVIEW_STARTED");
    expect((await post(w.ceo, `/expenses/${id}/reject`, { reason: REASON })).status).toBe(200);
    expect((await withdraw(w.worker, id)).code).toBe("ALREADY_DECIDED");
  });
});

describe("the accounts that send unusually much", () => {
  it("warns over a threshold, not at it: more than 50 in a day, or 100 in a week with no day over", async () => {
    const w = await world();
    for (let i = 0; i < 50; i += 1) await expense(w);
    const notices = async () => (await get(w.ceo, "/queue?limit=1")).body.limitNotices;
    expect(await notices()).toEqual([]);

    // Days more than 24 hours apart, none over 50: exactly 100 in the week, then 101.
    const daysAgo = async (days: number, count: number) => {
      const submitted_at = new Date(NOW - days * 86_400_000).toISOString();
      for (let i = 0; i < count; i += 1) await expense(w, { header: { submitted_at } });
    };
    await daysAgo(2, 25);
    await daysAgo(4, 25);
    expect(await notices()).toEqual([]);
    await daysAgo(6, 1);
    expect(await notices()).toMatchObject([{ account: { userId: w.worker.userId }, warning: true }]);
  });

  it("names them on the first page only, a PM for their own jobs, and keeps a limit of the whole account from a PM", async () => {
    const w = await world();
    const otherPm = await user(w.companyId, "pm");
    // 51 expenses on one job in the day, one more than the threshold, and hours of the worker typed by the PM.
    for (let i = 0; i < 51; i += 1) await expense(w);
    await owner(
      `INSERT INTO review.submission_limit_notices (company_id, notice_id, account_id, job_id, notice_date, limit_code)
       SELECT $1, gen_random_uuid(), $2, $3, current_date, code FROM unnest(ARRAY['items_day', 'job_items_day']) AS code`,
      [w.companyId, w.worker.userId, w.jobId],
    );

    await ok(w.pm, `/jobs/${w.jobId}/shifts`, {
      shiftId: randomUUID(), workerId: w.worker.userId, startedAt: ago(3), endedAt: ago(2), breakMinutes: 0,
      reason: "Typed in from the paper sheet",
    });

    const first = await get(w.ceo, "/queue?limit=1");
    expect(first.body.limitNotices).toEqual([
      {
        account: { userId: w.worker.userId, displayName: "Ada", archived: false },
        jobs: [{ jobId: w.jobId, title: "Rewire" }],
        warning: true,
        limits: ["items_day", "job_items_day"],
        handEntries: false,
        enteredBy: [{ userId: w.pm.userId, displayName: "Ada", archived: false }],
      },
    ]);
    const second = await get(w.ceo, `/queue?limit=1&cursor=${encodeURIComponent(first.body.pagination.nextCursor)}`);
    expect([second.status, "limitNotices" in second.body]).toEqual([200, false]);
    expect((await get(w.pm, "/queue?limit=1")).body.limitNotices[0].limits).toEqual(["job_items_day"]);
    expect((await get(otherPm, "/queue")).body.limitNotices).toEqual([]);
  });
});

describe("a submission as a reviewer sees it", () => {
  it("is a summary until a possible decider opens it, and the price is the CEO's and the job's PM's", async () => {
    const w = await world();
    const id = await hours(w, 6);
    const before = await get(w.pm, `/timesheets/${id}`);
    expect([before.data.openRequired, before.data.canDecide]).toEqual([true, true]);
    expect(Object.keys(before.data).sort()).toEqual([
      "arrivedLate", "canDecide", "correctionCount", "decidedAt", "decidedBy", "enteredFor", "isCorrection", "isDirect", "job",
      "openRequired", "opened", "requiresCeo", "status", "submissionId", "submittedAt", "submitter", "type",
    ]);
    expect(JSON.stringify(before.data)).not.toMatch(RATE_MARK);

    const opened = await post(w.pm, `/timesheets/${id}/open`);
    expect([opened.status, opened.data.openRequired, opened.data.openedBy.userId, opened.data.canApprove]).toEqual([
      200, false, w.pm.userId, false,
    ]);
    expect(opened.data.pricing.rate).toBe(RATE);
    expect(opened.data.recordedBy.userId).toBe(w.worker.userId);
    expect(opened.data.reviewToken).toMatch(/^[0-9a-f]{64}$/);
    // A repeat by another writes nothing: the first opener stands.
    expect((await post(w.ceo, `/timesheets/${id}/open`)).data.openedBy.userId).toBe(w.pm.userId);
    expect((await get(w.pm, `/expenses/${id}`)).code).toBe("NOT_FOUND");
    expect((await get(w.pm, "/timesheets/nothing")).status).toBe(400);
    expect((await post(w.pm, `/timesheets/${id}/open`, { status: "approved" })).status).toBe(400);
    const otherPm = await user(w.companyId, "pm");
    expect((await get(otherPm, `/timesheets/${id}`)).code).toBe("NOT_FOUND");
    expect((await post(otherPm, `/timesheets/${id}/open`)).code).toBe("NOT_FOUND");
    expect((await post(otherPm, `/timesheets/${id}/reject`, { reason: REASON })).code).toBe("NOT_FOUND");
  });

  it("hides the price of one's own hours from a PM in the view, the history, a refusal and a repeat", async () => {
    const w = await world();
    const id = await hours(w, 6);
    await owner("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [w.worker.userId]);
    const self: Person = { ...w.worker, role: "pm" };
    await manage(w.jobId, self.userId);
    const seen = await get(self, `/timesheets/${id}`);
    expect([seen.data.openRequired, seen.data.canDecide, seen.data.pricing]).toEqual([false, false, null]);
    expect(JSON.stringify(seen.data)).not.toMatch(RATE_MARK);
    expect((await post(self, `/timesheets/${id}/open`)).code).toBe("OWN_SUBMISSION");
    expect((await post(self, `/timesheets/${id}/reject`, { reason: REASON })).code).toBe("OWN_SUBMISSION");
    expect((await post(w.ceo, `/timesheets/${id}/reject`, { reason: REASON })).status).toBe(200);
    const repeat = await post(self, `/timesheets/${id}/reject`, { reason: REASON });
    expect([repeat.status, repeat.data.status, repeat.data.pricing]).toEqual([200, "rejected", null]);
    expect(JSON.stringify([repeat.data, (await get(self, "/submissions")).data])).not.toMatch(RATE_MARK);
  });

  it("marks what two expenses share, and keeps a CEO-only one from a PM", async () => {
    const w = await world();
    const dear = await expense(w, { header: { requires_ceo: true }, content: { amount: "600.00" } });
    const cheap = await expense(w);
    const colleague = await user(w.companyId, "worker");
    const theirs = await expense(w, { header: { submitter_id: colleague.userId } });
    expect((await post(w.pm, `/expenses/${dear}/open`)).code).toBe("CEO_REQUIRED");
    const shown = await get(w.pm, `/expenses/${dear}`);
    expect([shown.data.openRequired, shown.data.canDecide, shown.data.amount]).toEqual([false, false, "600.00"]);
    const flags = Object.fromEntries(
      (await post(w.ceo, `/expenses/${cheap}/open`)).data.flags.map((flag: { code: string }) => [flag.code, flag]),
    );
    expect(Object.keys(flags).sort()).toEqual(["same_cost_other_sender", "same_day_expenses"]);
    expect(flags.same_day_expenses.rows).toEqual([{ submissionId: dear, status: "pending_review", requiresCeo: true }]);
    expect(flags.same_cost_other_sender.rows).toEqual([
      { submissionId: theirs, status: "pending_review", requiresCeo: false },
    ]);
  });

  it("gives a file's link once it has arrived, to a possible decider only after opening", async () => {
    const w = await world();
    const sent = await withReceipt(w, true);
    const missing = await withReceipt(w, false);
    expect((await get(w.pm, `/files/${sent.fileId}`)).code).toBe("OPEN_REQUIRED");
    const opened = await post(w.pm, `/expenses/${sent.id}/open`);
    expect([opened.data.receipt.arrived, opened.data.receipt.fileId]).toEqual([true, sent.fileId]);
    const link = await get(w.pm, `/files/${sent.fileId}`);
    expect([link.status, Object.keys(link.data).sort()]).toEqual([200, ["expiresAt", "url"]]);
    const absent = (await post(w.pm, `/expenses/${missing.id}/open`)).data;
    expect(absent.flags.map((flag: { code: string }) => flag.code)).toContain("receipt_missing");
    expect((await get(w.pm, `/files/${missing.fileId}`)).code).toBe("NOT_FOUND");
    expect((await get(w.worker, `/files/${sent.fileId}`)).code).toBe("FORBIDDEN");
    expect((await get(await user(w.companyId, "pm"), `/files/${sent.fileId}`)).code).toBe("NOT_FOUND");
  });
});

describe("a rejection", () => {
  it("needs a reason in words, keeps the first one, and is refused on a finished job but for a late cost", async () => {
    const w = await world();
    const id = await expense(w);
    for (const body of [{}, { reason: "short" }, { reason: REASON, status: "rejected" }]) {
      expect((await post(w.pm, `/expenses/${id}/reject`, body)).code).toBe("VALIDATION_ERROR");
    }
    const rejected = await post(w.pm, `/expenses/${id}/reject`, { reason: REASON });
    expect([rejected.status, rejected.data.status, rejected.data.rejectionReason, rejected.data.decidedBy.userId]).toEqual([
      200, "rejected", REASON, w.pm.userId,
    ]);
    const repeat = await post(w.ceo, `/expenses/${id}/reject`, { reason: "Another reason altogether." });
    expect([repeat.status, repeat.data.rejectionReason]).toEqual([200, REASON]);

    const closedJob = await w.job();
    const [left, late] = [
      await expense(w, { header: { job_id: closedJob } }),
      await expense(w, { header: { job_id: closedJob, arrived_late: true } }),
    ];
    await close(closedJob);
    expect((await post(w.pm, `/expenses/${left}/reject`, { reason: REASON })).code).toBe("JOB_NOT_OPEN");
    expect((await post(w.pm, `/expenses/${late}/reject`, { reason: REASON })).data.status).toBe("rejected");
    await owner("UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1", [left]);
    expect((await post(w.ceo, `/expenses/${left}/reject`, { reason: REASON })).code).toBe("ALREADY_DECIDED");
  });
});
