import { createCipheriv, createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring, type SendingStatement } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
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
import { createIdentityModule } from "../identity";
import { createInventoryModule } from "../inventory";
import { operationalModule } from "../operational";
import { createReviewCentreModule } from "../review_centre";
import { tenantModule } from "../tenant";
import { allJobTitles } from "./application/payroll-views";
import { createFinancialNormalizationModule } from "./index";

// UC5-07, 08 and Q5-06 to 08 (§4.9, §4.13, §4.15, §6) against the real database, through the real
// routes, with Identity's own password and code check behind them.

const ORIGIN = "http://localhost:5000";
const PASSWORD = "a long enough password";
const key = randomBytes(32);
/** A bcrypt-shaped stand-in, as the password engine below compares: the database checks the shape. */
const fakeHash = (password: string) =>
  `$2b$12$${createHash("sha512").update(password).digest("base64").replace(/[+=]/g, ".").slice(0, 53)}`;

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;
/** The module's clock runs this far ahead: each code asked for is a step that is not yet used. */
let ahead = 0;
const logs: string[] = [];
/** Every statement the pools sent: the history and the events are read from the writers' own inserts. */
const sent: Pick<SendingStatement, "values">[] = [];
/** Where set, takes over the sending of a statement. */
let failing: ((statement: SendingStatement) => boolean) | undefined;
let stopRecording: (() => void) | undefined;
/** Where set, the next password comparison waits for it. */
let holding: (() => Promise<void>) | undefined;
let recording: Promise<unknown>;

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
      APP_ORIGIN: ORIGIN,
      TWO_FACTOR_KEYS: `k1:${key.toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (line) => void logs.push(line) } });
  const registries = buildRegistries({
    modules: [
      createIdentityModule({ provideCeoReentry: true, clock: () => new Date(Date.now() + ahead) }),
      tenantModule,
      operationalModule,
      createReviewCentreModule({ requireApprovalEffects: true, requireUnfinishedCorrections: true }),
      createInventoryModule(),
      createFinancialNormalizationModule(),
    ],
    process: "api",
    pool: pools.app,
    logger,
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    passwordEngine: {
      // Two, so that one comparison held back does not hold the next.
      threads: 2,
      hashMs: 10,
      hash: async (password) => fakeHash(password),
      compare: async (password, hash) => {
        const wait = holding;
        holding = undefined;
        await wait?.();
        return fakeHash(password) === hash;
      },
    },
    appOrigin: ORIGIN,
    emailTransport: noProviderEmailTransport,
  });
  app = createApiApp({ config, logger, db: pools.app, auth, registries });
  recording = statementsDuring(
    pools.app,
    () => new Promise<void>((resolve) => (stopRecording = resolve)),
    (statement) => {
      sent.push({ values: statement.values });
      return failing?.(statement) ?? false;
    },
  );
});
afterAll(async () => {
  stopRecording?.();
  await recording;
  await pools.end();
});

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Ceo = Person & { readonly secret: Uint8Array };
type Row = Record<string, unknown>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function owner<T = Row>(text: string, values: unknown[] = []): Promise<T[]> {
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

async function ok(who: Person, path: string, body: object): Promise<Body> {
  const res = await call(who, "post", path, body);
  expect([path, res.status < 300, res.body.error]).toEqual([path, true, undefined]);
  return res.body.data;
}
async function read(who: Person, path: string): Promise<Body> {
  const res = await call(who, "get", `/financial${path}`);
  expect([path, res.status, res.body.error]).toEqual([path, 200, undefined]);
  return res.body;
}
const refused = (res: { status: number; body: Body }) => [res.status, res.body.error?.code];

async function user(companyId: string, role: Role, name = "Ada"): Promise<Person> {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, $3, 'active', now())`,
    [companyId, userId, name],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return { companyId, userId, role };
}

const ceoOf = async (companyId: string): Promise<Ceo> => {
  const made = await user(companyId, "ceo");
  const secret = randomBytes(20);
  const nonce = randomBytes(12);
  // As Identity seals an authenticator's secret: AES-256-GCM, bound to its user, the tag at the end.
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(made.userId, "utf8"));
  const box = Buffer.concat([cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  await owner(
    `INSERT INTO identity.credentials (user_id, company_id, password_hash, password_set_at)
     VALUES ($1, $2, $3, now())`,
    [made.userId, companyId, fakeHash(PASSWORD)],
  );
  await owner(
    `INSERT INTO identity.authenticators (user_id, company_id, secret_box, secret_nonce, key_id, confirmed_at, last_used_step)
     VALUES ($1, $2, $3, $4, 'k1', now(), 1)`,
    [made.userId, companyId, box, nonce],
  );
  return { ...made, role: "ceo", secret };
};

const STEP_MS = 30_000;
/** An RFC 6238 code: HMAC-SHA-1, 6 digits, 30-second steps. */
function totp(secret: Uint8Array, at: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / STEP_MS)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
/** A code of a step after every one asked for before. */
const freshCode = (ceo: Ceo) => {
  ahead += STEP_MS;
  return totp(ceo.secret, Date.now() + ahead);
};

const NOW = Math.floor(Date.now() / 1000) * 1000;
const ago = (hoursBefore: number) => new Date(NOW - hoursBefore * 3_600_000).toISOString();
const londonDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));
const TODAY = londonDay(new Date().toISOString());

async function world(names: { employee?: string; contractor?: string; job?: string } = {}) {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const ceo = await ceoOf(companyId);
  const [pm, worker, contractor] = [
    await user(companyId, "pm"),
    await user(companyId, "worker", names.employee ?? "Erin"),
    await user(companyId, "worker", names.contractor ?? "Cole"),
  ];
  const [clientId, siteId] = [randomUUID(), randomUUID()];
  await ok(ceo, "/clients", { clientId, name: "Acme" });
  await ok(ceo, "/sites", {
    siteId, clientId, name: "Depot", siteType: "office", assignedPmId: pm.userId,
    address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
  });
  await ok(ceo, "/workers", { userId: worker.userId, classification: "employee", rate: "10.00" });
  await ok(ceo, "/workers", { userId: contractor.userId, classification: "contractor", rate: "20.00" });
  let day = 10;
  const job = async (title = names.job ?? "Rewire") => {
    const jobId = randomUUID();
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title, assignedPmId: pm.userId, scheduledDate: `2031-01-${(day += 1)}`,
    });
    for (const who of [worker, contractor]) await ok(pm, `/jobs/${jobId}/assignments`, { workerId: who.userId });
    await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    return jobId;
  };
  return { companyId, ceo, pm, worker, contractor, job, jobId: await job() };
}
type World = Awaited<ReturnType<typeof world>>;

/** A shift of one hour, sent and approved with half an hour billable: one labour record. */
async function labour(w: World, hoursAgo: number, who: Person = w.worker, jobId = w.jobId) {
  const shift = {
    shiftId: randomUUID(), jobId, startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), breakMinutes: 0,
    offlineQueued: false,
  };
  await ok(who, "/workers/me/shifts", shift);
  const [row] = await owner<{ submission_id: string }>(
    "SELECT submission_id FROM review.submissions WHERE shift_id = $1 AND submission_type = 'timesheet'",
    [shift.shiftId],
  );
  const opened = await call(w.pm, "post", `/review-centre/timesheets/${row!.submission_id}/open`);
  await ok(w.pm, `/review-centre/timesheets/${row!.submission_id}/approve`, {
    reviewToken: opened.body.data.reviewToken,
    billableSeconds: 1800,
    billableAdjustmentReason: "Lunch was taken",
    confirmedOverlaps: [],
  });
  const [made] = await owner<{ record_id: string }>("SELECT record_id FROM financial.records WHERE submission_id = $1", [
    row!.submission_id,
  ]);
  return made!.record_id;
}

const requested = async (w: World, recordId: string, more: Row, by: Person = w.pm) => {
  const [latest] = await owner<{ n: number }>(
    "SELECT count(*)::int AS n FROM financial.correction_records WHERE record_id = $1",
    [recordId],
  );
  return (
    await ok(by, `/financial/records/${recordId}/correction-requests`, {
      requestId: randomUUID(), kind: "adjustment", reason: "The figure was typed in wrongly", baseSequence: latest!.n,
      ...more,
    })
  ).requestId as string;
};
const approval = (ceo: Ceo, requestId: string, exported: boolean) =>
  call(ceo, "post", `/financial/correction-requests/${requestId}/approve`, {
    exported, confirmedOverlaps: [], confirmedCosts: [],
  });
/** Asked by the manager and approved by the CEO. */
async function corrected(w: World, recordId: string, more: Row, exported: boolean, by: Person = w.pm) {
  const res = await approval(w.ceo, await requested(w, recordId, more, by), exported);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  return res.body.data as Body;
}

const shownFor = (w: World, periodEnd = TODAY) => read(w.ceo, `/payroll/unexported?periodEnd=${periodEnd}`);

/** The export the CEO would send of what the list shows. */
const exportOf = (shown: Body, more: Row = {}) => ({
  exportId: randomUUID(),
  periodStart: "2000-01-01",
  periodEnd: TODAY,
  entryCount: shown.entryCount,
  grossValue: shown.grossValue,
  selectionDigest: shown.selectionDigest,
  ...more,
});
const send = (ceo: Ceo, body: object) => call(ceo, "post", "/financial/payroll/exports", body);
const signed = (ceo: Ceo, body: Row) => send(ceo, { currentPassword: PASSWORD, code: freshCode(ceo), ...body });
async function exported(w: World) {
  const res = await signed(w.ceo, exportOf(await shownFor(w)));
  expect([res.status, res.body.error]).toEqual([201, undefined]);
  return res.body.data as Body;
}

const written = async (w: World) =>
  (
    await owner<Row>(
      `SELECT (SELECT count(*) FROM financial.payroll_exports WHERE company_id = $1)::int AS exports,
              (SELECT count(*) FROM financial.payroll_records WHERE company_id = $1)::int AS records,
              (SELECT count(*) FROM financial.payroll_record_entries WHERE company_id = $1)::int AS entries`,
      [w.companyId],
    )
  )[0]!;
const jsonOf = (value: unknown) => (typeof value === "string" ? (JSON.parse(value) as Body) : null);
/** The history's entries of a type, in the order written: the values the audit writer was given. */
const audited = (w: World, type: string) =>
  sent
    .filter(({ values }) => values[0] === w.companyId && values[1] === type)
    .map(({ values }) => ({
      source: values[5],
      destination: values[7],
      job: values[8],
      previous: jsonOf(values[11]),
      value: jsonOf(values[12])!,
    }));

/** A file as RFC 4180 reads it, one object per line under the header. */
function parsedFile(text: string): Record<string, string>[] {
  const rows = [...text.matchAll(/((?:"(?:[^"]|"")*",?)+)\r\n/g)].map((match) =>
    [...match[1]!.matchAll(/"((?:[^"]|"")*)"/g)].map((cell) => cell[1]!.replaceAll('""', '"')),
  );
  const [header, ...lines] = rows;
  return lines.map((line) => Object.fromEntries(header!.map((name, at) => [name, line[at]!])));
}
const download = (w: World, exportId: string, classification: string) =>
  call(w.ceo, "get", `/financial/payroll/exports/${exportId}/file?classification=${classification}`);

describe("an export (UC5-07)", () => {
  it("shows what is due, takes exactly that once, and answers a repeat with no password", async () => {
    const w = await world();
    const ids = [await labour(w, 30), await labour(w, 20), await labour(w, 10, w.contractor)];
    const shown = await shownFor(w);
    expect(shown).toMatchObject({ entryCount: 3, grossValue: "40.00", pendingRequests: 0, hoursAboveShift: 0 });
    // By work date, then record id: two of the shifts can fall on one day, whatever the time of the run.
    const days = [londonDay(ago(30)), londonDay(ago(20)), londonDay(ago(10))];
    const order = ids
      .map((id, at) => `${days[at]} ${id}`)
      .sort()
      .map((key) => key.slice(11));
    expect(shown.data.map((row: Body) => row.recordId)).toEqual(order);
    expect(shown.data.find((row: Body) => row.recordId === ids[2])).toEqual({
      recordId: ids[2], worker: { userId: w.contractor.userId, displayName: "Cole", archived: false },
      classification: "contractor", jobId: w.jobId, jobTitle: "Rewire", workDate: londonDay(ago(10)),
      workedSeconds: 3600, billableSeconds: 1800, grossValue: "20.00", requestWaiting: false, hoursAboveShift: false,
    });
    // The page is a part; the figures are of the whole selection.
    const first = await read(w.ceo, `/payroll/unexported?periodEnd=${TODAY}&limit=2`);
    const second = await read(
      w.ceo,
      `/payroll/unexported?periodEnd=${TODAY}&limit=2&cursor=${first.pagination.nextCursor}`,
    );
    expect([first.selectionDigest, second.selectionDigest]).toEqual([shown.selectionDigest, shown.selectionDigest]);
    expect([...first.data, ...second.data].map((row: Body) => row.recordId)).toEqual(order);

    const body = exportOf(shown);
    const code = freshCode(w.ceo);
    logs.length = 0;
    sent.length = 0;
    const made = await send(w.ceo, { ...body, currentPassword: PASSWORD, code });
    expect(refused(made)).toEqual([201, undefined]);
    expect(made.body.data).toEqual({
      exportId: body.exportId, periodStart: "2000-01-01", periodEnd: TODAY,
      createdBy: { userId: w.ceo.userId, displayName: "Ada", archived: false }, createdAt: expect.any(String),
      entryCount: 3, grossValue: "40.00", pendingRequests: 0, hoursAboveShift: 0,
    });
    expect(await written(w)).toEqual({ exports: 1, records: 2, entries: 3 });
    const [entry, ...more] = audited(w, "payroll_exported");
    expect([entry, more]).toEqual([
      {
        source: body.exportId, destination: null, job: null, previous: null,
        value: { periodStart: "2000-01-01", periodEnd: TODAY, entryCount: 3, payrollRecordCount: 2, grossValue: "40.00" },
      },
      [],
    ]);
    // Neither value is in a log line, an audit entry or an event.
    const traces = JSON.stringify([logs, sent]);
    expect([logs.length > 0, traces.includes(PASSWORD), traces.includes(`"${code}"`)]).toEqual([true, false, false]);

    const again = await send(w.ceo, body);
    expect([again.status, again.body.data]).toEqual([200, made.body.data]);
    expect(refused(await send(w.ceo, { ...body, entryCount: 2 }))).toEqual([409, "ID_IN_USE"]);
    expect(refused(await send(w.ceo, { ...body, grossValue: "40.01" }))).toEqual([409, "ID_IN_USE"]);
    expect(refused(await send(w.ceo, { ...body, periodStart: "2000-01-02" }))).toEqual([409, "ID_IN_USE"]);
    expect(refused(await send(await ceoOf(w.companyId), body))).toEqual([409, "ID_IN_USE"]);
    expect(refused(await signed(w.ceo, exportOf(shown)))).toEqual([409, "NOTHING_TO_EXPORT"]);
    expect(await shownFor(w)).toMatchObject({ entryCount: 0, grossValue: "0.00", data: [] });
    expect(await written(w)).toEqual({ exports: 1, records: 2, entries: 3 });
    expect(audited(w, "payroll_exported")).toHaveLength(1);
  });

  it("answers as a repeat an export written while its own password was being compared", async () => {
    const w = await world();
    await labour(w, 10);
    const body = exportOf(await shownFor(w));
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const comparing = new Promise<void>((resolve) => (reached = resolve));
    holding = () => (reached(), gate);
    // Sent first, with the later code; held after its first unit found no export of this id.
    const [earlier, later] = [freshCode(w.ceo), freshCode(w.ceo)];
    const held = send(w.ceo, { ...body, currentPassword: PASSWORD, code: later }).then((res) => res);
    await comparing;
    const first = await send(w.ceo, { ...body, currentPassword: PASSWORD, code: earlier });
    release();
    const second = await held;
    expect([refused(first), refused(second)]).toEqual([[201, undefined], [200, undefined]]);
    expect(second.body.data).toEqual(first.body.data);
    expect(await audited(w, "payroll_exported")).toHaveLength(1);
  });

  it("asks the password and a code, each code once, and writes nothing when refused", async () => {
    const w = await world();
    await labour(w, 10);
    const body = exportOf(await shownFor(w));
    expect(refused(await send(w.ceo, body))).toEqual([403, "PASSWORD_REQUIRED"]);
    expect(refused(await send(w.ceo, { ...body, currentPassword: PASSWORD }))).toEqual([403, "CODE_REQUIRED"]);
    expect(refused(await send(w.ceo, { ...body, currentPassword: "not it at all", code: freshCode(w.ceo) }))).toEqual([
      403, "PASSWORD_INCORRECT",
    ]);
    expect(refused(await send(w.ceo, { ...body, currentPassword: PASSWORD, code: "000000" }))).toEqual([
      403, "CODE_INCORRECT",
    ]);
    expect(await written(w)).toEqual({ exports: 0, records: 0, entries: 0 });

    // A refusal after the check has used the code (§4.15): it is not taken again.
    const code = freshCode(w.ceo);
    const stale = { ...body, grossValue: "11.00", currentPassword: PASSWORD, code };
    expect(refused(await send(w.ceo, stale))).toEqual([409, "RECORD_CHANGED"]);
    expect(refused(await send(w.ceo, { ...body, currentPassword: PASSWORD, code }))).toEqual([403, "CODE_INCORRECT"]);
    expect(await written(w)).toEqual({ exports: 0, records: 0, entries: 0 });
    expect(refused(await signed(w.ceo, body))).toEqual([201, undefined]);
  });

  it("takes nothing unless the count, the total and every correction are as shown", async () => {
    const w = await world();
    const recordId = await labour(w, 30);
    const shown = await shownFor(w);
    for (const more of [{ entryCount: 2 }, { grossValue: "10.01" }, { selectionDigest: "0".repeat(64) }]) {
      const res = await signed(w.ceo, exportOf(shown, more));
      expect([...refused(res), res.body.error?.message]).toEqual([
        409, "RECORD_CHANGED", "What would be exported has changed. Look at the list again.",
      ]);
    }
    // Billable time alone moves no money: only the digest says the entry has changed.
    await corrected(w, recordId, { billableSeconds: 900 }, false);
    expect(refused(await signed(w.ceo, exportOf(shown)))).toEqual([409, "RECORD_CHANGED"]);
    const second = await shownFor(w);
    expect([second.entryCount, second.grossValue]).toEqual([1, "10.00"]);
    // Hours approved after the list was read are not slipped in.
    await labour(w, 20);
    expect(refused(await signed(w.ceo, exportOf(second)))).toEqual([409, "RECORD_CHANGED"]);
    expect(await written(w)).toEqual({ exports: 0, records: 0, entries: 0 });
  });

  it("takes entries up to the end date by their work date, waiting and voided ones rightly", async () => {
    const w = await world();
    const [early, late, gone] = [await labour(w, 80), await labour(w, 10), await labour(w, 60)];
    await corrected(w, gone, { kind: "void" }, false);
    await requested(w, early, { workedSeconds: 1800 });
    // The end date is compared with the stored work date; one is set by hand, its triggers off.
    await pools.owner.inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("UPDATE financial.timesheet_entries SET work_date = '2026-07-02' WHERE record_id = $1", [late]);
    });
    const july = await shownFor(w, "2026-07-01");
    expect(july.data.map((row: Body) => row.recordId)).not.toContain(late);
    const shown = await shownFor(w);
    expect(shown).toMatchObject({ entryCount: 2, grossValue: "20.00", pendingRequests: 1 });
    expect(shown.data.map((row: Body) => [row.recordId, row.requestWaiting])).toContainEqual([early, true]);
    const made = await signed(w.ceo, exportOf(shown));
    expect(made.body.data).toMatchObject({ entryCount: 2, pendingRequests: 1 });
    const detail = await read(w.ceo, `/payroll/exports/${made.body.data.exportId}`);
    expect(detail.data.map((row: Body) => [row.requestWaiting, row.correctedSinceExport])).toEqual([[true, false]]);
  });

  it("refuses dates out of order or in the future, and every other role on every route", async () => {
    const w = await world();
    await labour(w, 10);
    const body = exportOf(await shownFor(w));
    const tomorrow = londonDay(new Date(Date.now() + 26 * 3_600_000).toISOString());
    for (const bad of [
      { periodEnd: tomorrow },
      { periodStart: TODAY, periodEnd: "2026-01-01" },
      { periodEnd: "2026-02-30" },
      { extra: 1 },
      { selectionDigest: "x" },
    ]) {
      expect(refused(await send(w.ceo, { ...body, ...bad }))).toEqual([400, "VALIDATION_ERROR"]);
    }
    const id = randomUUID();
    const paths = [
      `/payroll/unexported?periodEnd=${TODAY}`,
      "/payroll/exports",
      `/payroll/exports/${id}`,
      `/payroll/exports/${id}/file?classification=employee`,
      "/payroll/corrections",
      "/payroll/exports?nonsense=1",
    ];
    for (const who of [w.pm, w.worker]) {
      for (const path of paths) {
        expect([path, ...refused(await call(who, "get", `/financial${path}`))]).toEqual([path, 403, "FORBIDDEN"]);
      }
      expect(refused(await call(who, "post", "/financial/payroll/exports", {}))).toEqual([403, "FORBIDDEN"]);
    }
    for (const path of [`/payroll/exports/${id}`, `/payroll/exports/${id}/file?classification=employee`]) {
      expect(refused(await call(w.ceo, "get", `/financial${path}`))).toEqual([404, "NOT_FOUND"]);
    }
    expect(audited(w, "payroll_export_downloaded")).toEqual([]);
  });
});

describe("past exports and the file (Q5-07, UC5-08)", () => {
  it("lists exports and their payroll records, and gives one CSV per class, as at export", async () => {
    const w = await world({ employee: "=SUM(1)", job: "Roof; attic" });
    const first = await labour(w, 30);
    await labour(w, 20, w.worker, await w.job("+Extra"));
    await labour(w, 10);
    const made = await exported(w);
    await labour(w, 5, w.contractor);
    const later = await exported(w);

    const listed = await read(w.ceo, "/payroll/exports?limit=1");
    expect(listed.data.map((row: Body) => row.exportId)).toEqual([later.exportId]);
    const rest = await read(w.ceo, `/payroll/exports?cursor=${listed.pagination.nextCursor}`);
    expect(rest.data).toEqual([made]);
    const detail = await read(w.ceo, `/payroll/exports/${made.exportId}`);
    expect(detail).toMatchObject({ ...made, pagination: { hasMore: false } });
    expect(detail.data).toEqual([
      {
        payrollRecordId: expect.any(String), worker: { userId: w.worker.userId, displayName: "=SUM(1)", archived: false },
        classification: "employee", workedSeconds: 10_800, billableSeconds: 5400, grossValue: "30.00", entryCount: 3,
        correctedSinceExport: false, requestWaiting: false,
      },
    ]);
    const records = await read(w.ceo, `/records?payrollRecordId=${detail.data[0].payrollRecordId}`);
    expect(records.data).toHaveLength(3);

    const file = await download(w, made.exportId, "employee");
    expect([file.status, file.headers["content-type"], file.headers["content-disposition"]]).toEqual([
      200, "text/csv; charset=utf-8", `attachment; filename="payroll-${TODAY}-employee.csv"`,
    ]);
    expect([file.headers["cache-control"], file.headers["x-content-type-options"]]).toEqual(["no-store", "nosniff"]);
    expect(parsedFile(file.text)).toEqual([
      {
        "Export ID": made.exportId, "Period Start": "2000-01-01", "Period End": TODAY, Classification: "employee",
        "Worker ID": w.worker.userId, "Worker Name": "'=SUM(1)", "Total Hours": "3.00", "Billable Hours": "1.50",
        "Labour Cost (GBP)": "30.00", "Timesheet Count": "3", Jobs: "'+Extra; Roof, attic",
        "Earliest Work Date": londonDay(ago(30)), "Generated At": expect.any(String),
      },
    ]);
    const contractors = await download(w, made.exportId, "contractor");
    expect([contractors.text.split("\r\n").length, parsedFile(contractors.text)]).toEqual([2, []]);
    // Corrected since, renamed since: only the names differ, and the figures are the export's.
    await corrected(w, first, { workedSeconds: 1800, billableSeconds: 1800 }, true);
    await owner("UPDATE identity.users SET display_name = 'Former user' WHERE user_id = $1", [w.worker.userId]);
    const [was, is] = [parsedFile(file.text), parsedFile((await download(w, made.exportId, "employee")).text)];
    expect(is).toEqual([{ ...was[0], "Worker Name": "Former user", "Generated At": expect.any(String) }]);
    expect((audited(w, "payroll_export_downloaded")).map((entry) => [entry.source, entry.value])).toEqual(
      [["employee", 1], ["contractor", 0], ["employee", 1]].map(([classification, rowCount]) => [
        made.exportId,
        { exportId: made.exportId, classification, rowCount },
      ]),
    );
    for (const query of ["", "?classification=subcontractor", "?classification=employee&x=1"]) {
      const res = await call(w.ceo, "get", `/financial/payroll/exports/${made.exportId}/file${query}`);
      expect(refused(res)).toEqual([400, "VALIDATION_ERROR"]);
    }
  });

  it("counts on each export its waiting requests and its entries that are now above their shift", async () => {
    const w = await world();
    const [asked, raised, within, gone, settled] = [
      await labour(w, 90), await labour(w, 80), await labour(w, 70), await labour(w, 60), await labour(w, 50),
    ];
    // No correction of the record, and above its shift all the same: the worker typed two hours for one.
    const shift = {
      shiftId: randomUUID(), jobId: w.jobId, startedAt: ago(40), endedAt: ago(39), breakMinutes: 0, offlineQueued: false,
    };
    await ok(w.worker, "/workers/me/shifts", shift);
    const sentFirst = async () =>
      (
        await owner<{ submission_id: string }>(
          `SELECT submission_id FROM review.submissions
            WHERE shift_id = $1 AND submission_type = 'timesheet' ORDER BY submitted_at DESC LIMIT 1`,
          [shift.shiftId],
        )
      )[0]!.submission_id;
    const rejected = await sentFirst();
    await call(w.pm, "post", `/review-centre/timesheets/${rejected}/open`);
    await ok(w.pm, `/review-centre/timesheets/${rejected}/reject`, { reason: "The hours are not right" });
    await ok(w.worker, "/review-centre/me/timesheets", {
      submissionId: randomUUID(), shiftId: shift.shiftId, rejectedSubmissionRef: rejected, workedSeconds: 7200,
      breakMinutes: 0, offlineQueued: false,
    });
    const again = await sentFirst();
    const opened = await call(w.pm, "post", `/review-centre/timesheets/${again}/open`);
    await ok(w.pm, `/review-centre/timesheets/${again}/approve`, {
      reviewToken: opened.body.data.reviewToken, billableSeconds: 1800, billableAdjustmentReason: "Lunch was taken",
      confirmedOverlaps: [],
    });
    const first = await exported(w);
    expect(first).toMatchObject({ entryCount: 6, pendingRequests: 0, hoursAboveShift: 1 });
    const other = await labour(w, 20);
    await labour(w, 10);
    const second = await exported(w);

    await requested(w, asked, { workedSeconds: 1800 });
    await requested(w, other, { workedSeconds: 1800 });
    await corrected(w, raised, { workedSeconds: 7200 }, true);
    await corrected(w, within, { workedSeconds: 3000 }, true);
    // Above, then voided: the latest correction alone counts.
    await corrected(w, gone, { workedSeconds: 7200 }, true);
    await corrected(w, gone, { kind: "void" }, true);
    const declined = await requested(w, settled, { workedSeconds: 7200 });
    await ok(w.ceo, `/financial/correction-requests/${declined}/reject`, { decisionNote: "Left as it was" });

    const marks = (row: Body) => [row.exportId, row.entryCount, row.grossValue, row.pendingRequests, row.hoursAboveShift];
    const listed = await read(w.ceo, "/payroll/exports");
    expect(listed.data.map(marks)).toEqual([
      [second.exportId, 2, "20.00", 1, 0],
      [first.exportId, 6, first.grossValue, 1, 2],
    ]);
    for (const row of listed.data) {
      expect(marks(await read(w.ceo, `/payroll/exports/${row.exportId}`))).toEqual(marks(row));
    }
  });

  it("pages the payroll records of an export, none twice", async () => {
    const w = await world();
    await labour(w, 20);
    await labour(w, 10, w.contractor);
    const made = await exported(w);
    const first = await read(w.ceo, `/payroll/exports/${made.exportId}?limit=1`);
    const rest = await read(w.ceo, `/payroll/exports/${made.exportId}?limit=1&cursor=${first.pagination.nextCursor}`);
    const ids = [...first.data, ...rest.data].map((row: Body) => row.payrollRecordId);
    expect([first.pagination.hasMore, rest.pagination.hasMore, new Set(ids).size]).toEqual([true, false, 2]);
  });

  it("sends no file and writes nothing when the audit entry cannot be written", async () => {
    const w = await world();
    await labour(w, 10);
    const made = await exported(w);
    // The reply to the history's insert is lost: the unit fails after the entry was sent.
    failing = (statement) => {
      if (statement.values[1] !== "payroll_export_downloaded") return false;
      statement.loseReply(new Error("the connection was lost"));
      return true;
    };
    try {
      const file = await download(w, made.exportId, "employee");
      expect([file.status, file.text.includes("Worker ID")]).toEqual([500, false]);
    } finally {
      failing = undefined;
    }
  });

  it("reads titles in blocks of 200", async () => {
    const asked: number[] = [];
    const deps = {
      jobs: {
        getJobContexts: async (_uow: unknown, ids: readonly string[]) => {
          asked.push(ids.length);
          return ids.map((jobId) => ({ jobId, title: `T${jobId}` }));
        },
      },
    } as never;
    const ids = Array.from({ length: 450 }, (_, n) => String(n));
    const titles = await allJobTitles(deps, {} as never, [...ids, ...ids]);
    expect([asked, ids.map(titles)]).toEqual([[200, 200, 50], ids.map((id) => `T${id}`)]);
  });
});

describe("corrections after an export (§4.9, Q5-08)", () => {
  it("flags and lists a void or a change of worked time or rate, never of billable time alone", async () => {
    const w = await world();
    const [second, billable, voided] = [await labour(w, 40), await labour(w, 30), await labour(w, 20)];
    const rate = await labour(w, 10, w.contractor);
    const made = await exported(w);
    await corrected(w, billable, { billableSeconds: 900 }, true);
    // One second of £10.00 an hour is no penny, and counts.
    await corrected(w, second, { workedSeconds: 3601 }, true);
    // A rate is the CEO's to state.
    await corrected(w, rate, { rate: "25.00" }, true, w.ceo);
    await corrected(w, voided, { kind: "void" }, true);
    await corrected(w, voided, { workedSeconds: 3600, billableSeconds: 1800 }, true);
    // A later change of billable time alone leaves the second listed.
    await corrected(w, second, { billableSeconds: 600 }, true);

    const list = await read(w.ceo, "/payroll/corrections");
    const by = (id: string) => list.data.find((row: Body) => row.recordId === id);
    expect(list.data.map((row: Body) => row.recordId).sort()).toEqual([second, voided, rate].sort());
    expect(by(second)).toMatchObject({ exportedGross: "10.00", currentGross: "10.00", difference: "0.00" });
    expect(by(voided)).toEqual({
      recordId: voided, worker: { userId: w.worker.userId, displayName: "Erin", archived: false }, jobId: w.jobId,
      jobTitle: "Rewire", workDate: londonDay(ago(20)), exportId: made.exportId, exportedGross: "10.00",
      currentGross: "10.00", difference: "0.00", lastCorrectedAt: expect.any(String),
    });
    const detail = await read(w.ceo, `/payroll/exports/${made.exportId}`);
    expect(detail.data.map((row: Body) => row.correctedSinceExport)).toEqual([true, true]);
    expect(detail.grossValue).toBe("50.00");

    // One entry of the history for each approval that flagged: the gross as exported, then as it is now.
    const entries = audited(w, "payroll_record_correction_required");
    expect(entries.map((entry) => entry.source)).toEqual([second, rate, voided, voided]);
    expect(entries.map((entry) => [entry.previous, entry.value.grossValue])).toEqual([
      [{ grossValue: "10.00" }, "10.00"],
      [{ grossValue: "20.00" }, "25.00"],
      [{ grossValue: "10.00" }, "0.00"],
      [{ grossValue: "10.00" }, "10.00"],
    ]);
    expect(entries[0]).toMatchObject({ job: w.jobId, value: { exportId: made.exportId } });
    expect(entries[0]!.value.payrollRecordId).toEqual(expect.any(String));
    const flags = sent
      .filter(({ values }) => values.includes(w.companyId) && values.includes("CorrectionApproved"))
      .flatMap(({ values }) => values.filter((value) => typeof value === "string" && value.includes("payFlagged")))
      .map((value) => jsonOf(value)!.payFlagged);
    expect(flags).toEqual([false, true, true, true, true, false]);

    const mine = await read(w.ceo, `/payroll/corrections?workerId=${w.contractor.userId}`);
    expect(mine.data.map((row: Body) => row.recordId)).toEqual([rate]);
    expect((await read(w.ceo, `/payroll/corrections?exportId=${randomUUID()}`)).data).toEqual([]);
    const paged: string[] = [];
    let cursor = "";
    do {
      const page = await read(w.ceo, `/payroll/corrections?limit=1${cursor}`);
      paged.push(...page.data.map((row: Body) => row.recordId));
      cursor = page.pagination.hasMore ? `&cursor=${page.pagination.nextCursor}` : "";
    } while (cursor !== "");
    expect(paged).toEqual(list.data.map((row: Body) => row.recordId));
  });

  it("does not list a correction made before the export", async () => {
    const w = await world();
    const recordId = await labour(w, 10);
    await corrected(w, recordId, { workedSeconds: 1800, billableSeconds: 1800 }, false);
    await exported(w);
    expect((await read(w.ceo, "/payroll/corrections")).data).toEqual([]);
    await corrected(w, recordId, { billableSeconds: 600 }, true);
    expect((await read(w.ceo, "/payroll/corrections")).data).toEqual([]);
    expect(audited(w, "payroll_record_correction_required")).toEqual([]);
  });
});

describe("two at once, with the record held (§4.13)", () => {
  // The two commands of a pair come from two CEOs: a second one of the same CEO would wait at that
  // user's own row in `lockAndConfirm` and never reach the record.

  /** Holds the record, sends each in turn once the one before is waiting for a lock, then lets go. */
  async function held(
    recordId: string,
    sends: (() => Promise<{ status: number; body: Body }>)[],
    meanwhile?: () => Promise<unknown>,
  ) {
    const waiting = async () =>
      (
        await owner<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
      )[0]!.n;
    const answers: Promise<{ status: number; body: Body }>[] = [];
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM financial.records WHERE record_id = $1 FOR UPDATE", [recordId]);
      for (const [at, request] of sends.entries()) {
        answers.push(request().then((res) => res));
        for (let tries = 0; (await waiting()) <= at; tries += 1) {
          if (tries > 200) throw new Error("the request never waited");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      await meanwhile?.();
    });
    return (await Promise.all(answers)).map(refused);
  }

  it("pays an entry once when two exports meet", async () => {
    const w = await world();
    const recordId = await labour(w, 10);
    const [other, shown] = [await ceoOf(w.companyId), await shownFor(w)];
    const answers = await held(recordId, [
      () => signed(w.ceo, exportOf(shown)),
      () => signed(other, exportOf(shown)),
    ]);
    expect(answers).toEqual([[201, undefined], [409, "NOTHING_TO_EXPORT"]]);
    expect(await written(w)).toEqual({ exports: 1, records: 1, entries: 1 });
  });

  it("takes only what it had locked when hours are approved while it waits", async () => {
    const w = await world();
    const recordId = await labour(w, 10);
    const [other, shown] = [await ceoOf(w.companyId), await shownFor(w)];
    let late = "";
    const answers = await held(recordId, [() => signed(other, exportOf(shown))], async () => {
      late = await labour(w, 20);
    });
    expect(answers).toEqual([[201, undefined]]);
    expect(await written(w)).toEqual({ exports: 1, records: 1, entries: 1 });
    expect((await shownFor(w)).data.map((row: Body) => row.recordId)).toEqual([late]);
  });

  it("takes nothing when the password was changed while the entries were waited for", async () => {
    const w = await world();
    const recordId = await labour(w, 10);
    const shown = await shownFor(w);
    const changed = () =>
      owner("UPDATE identity.credentials SET password_hash = $2 WHERE user_id = $1", [w.ceo.userId, fakeHash("another one")]);
    const answers = await held(recordId, [() => signed(w.ceo, exportOf(shown))], changed);
    expect(answers).toEqual([[403, "PASSWORD_INCORRECT"]]);
    expect(await written(w)).toEqual({ exports: 0, records: 0, entries: 0 });
  });

  it.each([
    ["adjustment", { workedSeconds: 1800, billableSeconds: 1800 }, "RECORD_CHANGED"],
    ["void", { kind: "void" }, "NOTHING_TO_EXPORT"],
  ] as const)("takes nothing stale when the %s of its entry goes first", async (_name, more, code) => {
    const w = await world();
    const recordId = await labour(w, 10);
    const requestId = await requested(w, recordId, more);
    const [other, shown] = [await ceoOf(w.companyId), await shownFor(w)];
    const answers = await held(recordId, [
      () => approval(w.ceo, requestId, false),
      () => signed(other, exportOf(shown)),
    ]);
    expect(answers).toEqual([[200, undefined], [409, code]]);
    expect(await written(w)).toEqual({ exports: 0, records: 0, entries: 0 });
  });

  it("refuses an approval sent as not exported when the export goes first, and flags it sent again", async () => {
    const w = await world();
    const recordId = await labour(w, 10);
    const requestId = await requested(w, recordId, { kind: "void" });
    const [other, shown] = [await ceoOf(w.companyId), await shownFor(w)];
    const answers = await held(recordId, [
      () => signed(other, exportOf(shown)),
      () => approval(w.ceo, requestId, false),
    ]);
    expect(answers).toEqual([[201, undefined], [409, "RECORD_CHANGED"]]);
    expect(refused(await approval(w.ceo, requestId, true))).toEqual([200, undefined]);
    expect(audited(w, "payroll_record_correction_required")).toHaveLength(1);
  });
});
