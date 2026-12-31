import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring, type SendingStatement } from "../../../scripts/tenant-statement-spy";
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
} from "../../../platform/testing/index";
import { createIdentityModule } from "../../identity";
import { tenantModule } from "../../tenant";
import { createAccountingModule, type AccountingAdapter } from "../index";

// UC6-01 to 04 (Phase 6 spec §4.2, §4.3, §4.9, §4.10, §5, §6) through the real routes and database.
// Sync rows and their job are made as the owner with triggers off: the sweep that makes them is not here.

const simulated: AccountingAdapter = {
  provider: "simulated",
  availability: "available",
  canUpdate: true,
  canVoid: true,
  send: async () => {
    throw new Error("no command sends");
  },
};

type App = ReturnType<typeof createApiApp>;
type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Method = "get" | "post" | "put";

let pools: TestPools;
let auth: AuthKeys;
/** The app tests run against, and one built as production's registry builds it: no option. */
let app: App;
let real: App;
/** The values of every statement sent: the history and events are read from the writers' own inserts. */
const sent: unknown[][] = [];
/** Where set, takes over the sending of a statement. */
let failing: ((statement: SendingStatement) => boolean) | undefined;
let stopRecording: (() => void) | undefined;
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
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "fatal" });
  const build = (module: ReturnType<typeof createAccountingModule>) =>
    createApiApp({
      config,
      logger,
      db: pools.app,
      auth,
      registries: buildRegistries({
        modules: [createIdentityModule(), tenantModule, module],
        process: "api",
        pool: pools.app,
        logger,
        nodeEnv: "test",
        defaultLockTimeoutMs: 5000,
        tokenKeys: auth.platform,
        twoFactorKeys: config.twoFactorKeys,
        appOrigin: "http://localhost:5000",
        emailTransport: noProviderEmailTransport,
      }),
    });
  app = build(createAccountingModule({ simulatedProvider: simulated }));
  real = build(createAccountingModule());
  recording = statementsDuring(
    pools.app,
    () => new Promise<void>((resolve) => (stopRecording = resolve)),
    (statement) => {
      sent.push(statement.values);
      return failing?.(statement) ?? false;
    },
  );
});
afterAll(async () => {
  stopRecording?.();
  await recording;
  await pools.end();
});

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const seeded = (text: string, values: unknown[]) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });

async function call(who: Person, method: Method, path: string, body?: object, on: App = app) {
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
  const request = supertest(on)[method](`/api/v1/accounting${path}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function good(who: Person, method: Method, path: string, body?: object, on?: App) {
  const res = await call(who, method, path, body, on);
  expect([path, res.status, res.body.error]).toEqual([path, 200, undefined]);
  return res.body.data;
}
async function bad(who: Person, method: Method, path: string, body?: object, on?: App) {
  const res = await call(who, method, path, body, on);
  return [res.status, res.body.error?.code];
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

async function company() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const jobId = randomUUID();
  const ceo = await user(companyId, "ceo");
  await seeded(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5)`,
    [companyId, jobId, randomUUID(), randomUUID(), ceo.userId],
  );
  return { companyId, jobId, ceo };
}
type Company = Awaited<ReturnType<typeof company>>;

interface Given {
  readonly provider?: string;
  readonly status?: string;
  readonly approvedOn?: string;
  readonly columns?: Record<string, unknown>;
  /** An attempt of the row with this outcome. */
  readonly attempt?: string;
}

/** A row as the sweep or a send would have left it. */
async function row(of: Company, given: Given = {}): Promise<string> {
  const [syncId, recordId, attemptId] = [randomUUID(), randomUUID(), randomUUID()];
  const columns: Record<string, unknown> = {
    sync_id: syncId,
    company_id: of.companyId,
    record_id: recordId,
    job_id: of.jobId,
    approved_on: given.approvedOn ?? "2026-03-02",
    reference: `ledger:${recordId}`,
    provider: given.provider ?? "quickbooks",
    status: given.status ?? "pending",
    current_sequence: 0,
    current_amount: "12.00",
    currency: "GBP",
    current_voided: false,
    current_entry_date: "2026-03-01",
    current_category: "travel",
    queued_at: "2026-03-02T10:00:00Z",
    ...(given.attempt === undefined ? {} : { attempt_id: attemptId }),
    ...given.columns,
  };
  // A row updated twice in one command has its keys checked again, so the record has to be there.
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, approved_by, approved_at)
     VALUES ($1, $2, 'expense_entry', $3, $4, 0, $5, $5, false, 12, 'GBP', $5, '2026-03-02T10:00:00Z')`,
    [of.companyId, recordId, of.jobId, randomUUID(), of.ceo.userId],
  );
  const names = Object.keys(columns);
  await seeded(
    `INSERT INTO accounting.sync_records (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(columns),
  );
  if (given.attempt !== undefined) {
    await seeded(
      `INSERT INTO accounting.sync_attempts (attempt_id, company_id, sync_id, attempt_no, provider, reference,
         operation, send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction,
         simulated, prior, called_at, outcome)
       VALUES ($1, $2, $3, 1, $4, $5, 'create', $6, 12, 'GBP', '2026-03-01', 'travel', $7, 0, false, false, '{}',
         now(), $8)`,
      [attemptId, of.companyId, syncId, columns.provider, columns.reference, randomUUID(), of.jobId, given.attempt],
    );
  }
  return syncId;
}

const held = (of: Company) => ({
  held_state: "present",
  held_amount: "12.00",
  held_entry_date: "2026-03-01",
  held_category: "travel",
  held_sequence: 0,
  confirmed_how: "by_hand",
  confirmed_by: of.ceo.userId,
  confirmed_at: "2026-03-03T00:00:00Z",
});

async function request(of: Company, provider: string): Promise<string> {
  const requestId = randomUUID();
  await owner(
    `INSERT INTO accounting.send_requests (request_id, company_id, provider, requested_by, scope, record_count, record_ids)
     VALUES ($1, $2, $3, $4, 'records', 1, ARRAY[gen_random_uuid()])`,
    [requestId, of.companyId, provider, of.ceo.userId],
  );
  return requestId;
}

const stateOf = async (syncId: string) =>
  (
    await owner(
      `SELECT provider, status, failure_code AS code, attempt_count AS count, send_request_id AS request,
              next_attempt_at IS NULL AS no_next, queued_at > '2026-06-01' AS requeued
         FROM accounting.sync_records WHERE sync_id = $1`,
      [syncId],
    )
  )[0]!;

const isOurs = (value: unknown) => typeof value === "string" && value.startsWith("accounting_");
/** The history's entries of a company, in the order written: the values the audit writer was given. */
const audits = (of: Company) =>
  sent
    .filter((values) => values[0] === of.companyId && isOurs(values[1]))
    .map((values) => {
      const read = (at: number) => (typeof values[at] === "string" ? (JSON.parse(values[at]) as unknown) : null);
      return { type: values[1] as string, previous: read(11), next: read(12) };
    });
const events = () => sent.filter((values) => values.some((v) => typeof v === "string" && /^Accounting[A-Z]/.test(v)));
const types = (of: Company) => audits(of).map((entry) => entry.type);

/** Everything a command of this module could write, to see that nothing was. */
const snapshot = async (of: Company) => [
  ...(await owner(
    `SELECT (SELECT jsonb_agg(to_jsonb(s)) FROM accounting.settings s WHERE company_id = $1) AS settings,
            (SELECT jsonb_agg(to_jsonb(p) ORDER BY provider) FROM accounting.providers p WHERE company_id = $1) AS providers,
            (SELECT jsonb_agg(to_jsonb(r) ORDER BY sync_id) FROM accounting.sync_records r WHERE company_id = $1) AS records`,
    [of.companyId],
  )),
  audits(of).length,
];

const DEFAULTS = {
  version: 0,
  defaultProvider: null,
  syncMode: "manual",
  retryEnabled: true,
  retryMinutes: 60,
  sendFrom: null,
};
const today = () => new Date().toISOString().slice(0, 10);
const body = (version: number, over: object = {}) => ({
  version,
  syncMode: "manual",
  retryEnabled: true,
  retryMinutes: 60,
  sendFrom: null as string | null,
  ...over,
});

describe("settings", () => {
  it("answers the defaults, saves once, and changes nothing on a repeat", async () => {
    const of = await company();
    expect(await good(of.ceo, "get", "/settings")).toEqual(DEFAULTS);
    expect(await good(of.ceo, "put", "/settings", body(0))).toEqual(DEFAULTS);
    expect(types(of)).toEqual([]);

    const first = body(0, { syncMode: "automatic" });
    expect(await good(of.ceo, "put", "/settings", first)).toEqual({ ...DEFAULTS, version: 1, syncMode: "automatic" });
    const before = await snapshot(of);
    expect((await good(of.ceo, "put", "/settings", first)).version).toBe(1);
    expect(await snapshot(of)).toEqual(before);
    expect(audits(of)).toEqual([
      {
        type: "accounting_settings_updated",
        previous: { syncMode: "manual" },
        next: { syncMode: "automatic", notNeeded: 0 },
      },
    ]);
    expect(await bad(of.ceo, "put", "/settings", body(0, { retryMinutes: 15 }))).toEqual([409, "RECORD_CHANGED"]);
    expect(await snapshot(of)).toEqual(before);
  });

  it("refuses bad values, a date after today and taking the date away", async () => {
    const of = await company();
    for (const over of [
      { syncMode: "off" },
      { retryMinutes: 45 },
      { retryEnabled: "yes" },
      { version: 3_000_000_000 },
      { sendFrom: "2026-02-30" },
      { sendFrom: "0000-01-01" },
      { sendFrom: "2999-01-01" },
      { defaultProvider: "simulated" },
    ]) {
      expect(await bad(of.ceo, "put", "/settings", body(0, over)), JSON.stringify(over)).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect((await good(of.ceo, "put", "/settings", body(0, { sendFrom: today() }))).sendFrom).toBe(today());
    expect(await bad(of.ceo, "put", "/settings", body(1, { sendFrom: null }))).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("a later date drops the never-attempted rows before it; an earlier one restarts the sweep", async () => {
    const of = await company();
    await good(of.ceo, "put", "/settings", body(0, { sendFrom: "2026-01-01" }));
    const requestId = await request(of, "quickbooks");
    const waiting = await row(of, { columns: { send_request_id: requestId } });
    const failed = await row(of, {
      status: "failed",
      columns: { attempt_count: 2, failure_code: "busy", next_attempt_at: "2027-01-01T00:00:00Z" },
    });
    const onTheDay = await row(of, { approvedOn: "2026-04-01" });
    const tried = await row(of, { status: "failed", attempt: "refused" });
    const holding = await row(of, { status: "synced", columns: held(of) });
    const kept = await Promise.all([onTheDay, tried, holding].map(stateOf));
    await seeded(
      `INSERT INTO accounting.sweep_state (company_id, records_recent_watermark, records_full_cursor_at,
         records_full_cursor_id, corrections_recent_watermark) VALUES ($1, now(), now(), $2, now())`,
      [of.companyId, randomUUID()],
    );

    await good(of.ceo, "put", "/settings", body(1, { sendFrom: "2026-04-01" }));
    for (const syncId of [waiting, failed]) {
      expect(await stateOf(syncId)).toMatchObject({
        status: "not_needed",
        code: "before_send_from",
        count: 0,
        request: null,
        no_next: true,
        provider: "quickbooks",
      });
    }
    expect(await Promise.all([onTheDay, tried, holding].map(stateOf))).toEqual(kept);
    expect(audits(of).at(-1)!.next).toEqual({ sendFrom: "2026-04-01", notNeeded: 2 });

    const after = await Promise.all([waiting, failed, onTheDay].map(stateOf));
    await good(of.ceo, "put", "/settings", body(2, { sendFrom: "2026-02-01" }));
    expect(await Promise.all([waiting, failed, onTheDay].map(stateOf))).toEqual(after);
    const [sweep] = await owner(
      `SELECT records_recent_watermark = '2026-02-01T00:00:00Z' AS records,
              corrections_recent_watermark = '2026-02-01T00:00:00Z' AS corrections,
              records_full_cursor_at IS NULL AS cursor FROM accounting.sweep_state WHERE company_id = $1`,
      [of.companyId],
    );
    expect(sweep).toEqual({ records: true, corrections: true, cursor: true });
  });

  it("two first saves at once: one is saved and the other is told it changed", async () => {
    const of = await company();
    // Two people: one person's commands already take turns on their own user row.
    const second = await user(of.companyId, "ceo");
    let both: Promise<[number, string | undefined][]>;
    let finished = false;
    await pools.owner.inTransaction(async (client) => {
      // Reads go on and writes wait, so both commands are under way together whatever the module locks.
      await client.query("LOCK TABLE accounting.settings IN EXCLUSIVE MODE");
      both = Promise.all(
        [
          [of.ceo, 15] as const,
          [second, 30] as const,
        ].map(async ([who, retryMinutes]) => {
          const res = await call(who, "put", "/settings", body(0, { retryMinutes }));
          return [res.status, res.body.error?.code] as [number, string | undefined];
        }),
      );
      void both.then(() => (finished = true));
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(finished).toBe(false);
    });
    expect((await both!).sort()).toEqual([
      [200, undefined],
      [409, "RECORD_CHANGED"],
    ]);
    expect(types(of)).toEqual(["accounting_settings_updated"]);
  });

  it("nothing changes when the audit entry cannot be written, and no database text is answered", async () => {
    const of = await company();
    const before = await snapshot(of);
    failing = (statement) => {
      if (statement.values[0] !== of.companyId || !isOurs(statement.values[1])) return false;
      statement.loseReply(new Error("the history is full"));
      return true;
    };
    try {
      for (const [method, path, sending] of [
        ["put", "/settings", body(0, { syncMode: "automatic" })],
        ["post", "/providers/simulated/enable", {}],
      ] as const) {
        const res = await call(of.ceo, method, path, sending);
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toContain("history is full");
      }
    } finally {
      failing = undefined;
    }
    expect((await snapshot(of))[0]).toEqual(before[0]);
  });
});

describe("providers", () => {
  const listed = async (of: Company, on?: App) =>
    (await good(of.ceo, "get", "/providers", undefined, on)) as Record<string, unknown>[];

  it("offers no real provider, and the simulated one only with the factory's option", async () => {
    const of = await company();
    for (const on of [app, real]) {
      for (const provider of ["quickbooks", "xero", "freshbooks", "zoho"]) {
        expect(await bad(of.ceo, "post", `/providers/${provider}/enable`, {}, on)).toEqual([422, "PROVIDER_NOT_AVAILABLE"]);
        expect(await bad(of.ceo, "post", `/providers/${provider}/default`, {}, on)).toEqual([409, "PROVIDER_NOT_ENABLED"]);
      }
    }
    expect((await listed(of, real)).map((entry) => entry.provider)).toEqual(["quickbooks", "xero", "freshbooks", "zoho"]);
    for (const action of ["enable", "disable"]) {
      expect(await bad(of.ceo, "post", `/providers/simulated/${action}`, {}, real)).toEqual([422, "PROVIDER_NOT_AVAILABLE"]);
    }
    expect(await bad(of.ceo, "post", "/providers/sage/enable", {})).toEqual([404, "NOT_FOUND"]);
    expect((await listed(of)).at(-1)).toEqual({
      provider: "simulated",
      availability: "available",
      enabled: false,
      isDefault: false,
      canUpdate: true,
      canVoid: true,
      simulated: true,
    });
    expect((await listed(of)).every((entry) => entry.provider === "simulated" || entry.availability === "not_available")).toBe(true);
    expect(types(of)).toEqual([]);
    expect((await snapshot(of))[0]).toMatchObject({ settings: null, providers: null });
  });

  it("the first enabled is the default, with today as its date; a repeat changes nothing", async () => {
    const of = await company();
    expect(await good(of.ceo, "post", "/providers/simulated/enable", {})).toMatchObject({ enabled: true, isDefault: true });
    expect(await good(of.ceo, "get", "/settings")).toEqual({
      ...DEFAULTS,
      version: 1,
      defaultProvider: "simulated",
      sendFrom: today(),
    });
    expect((types(of)).sort()).toEqual(["accounting_provider_default_changed", "accounting_provider_enabled"]);
    const before = await snapshot(of);
    await good(of.ceo, "post", "/providers/simulated/enable", {});
    await good(of.ceo, "post", "/providers/simulated/default", {});
    await good(of.ceo, "post", "/providers/xero/disable", {});
    expect(await snapshot(of)).toEqual(before);
    // The settings were read before the switch: their version has moved on.
    expect(await bad(of.ceo, "put", "/settings", body(0, { sendFrom: today(), retryMinutes: 15 }))).toEqual([409, "RECORD_CHANGED"]);
  });

  it("takes a start date only while none is set", async () => {
    const of = await company();
    expect(await bad(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2999-01-01" })).toEqual([400, "VALIDATION_ERROR"]);
    await good(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-02-01" });
    expect((await good(of.ceo, "get", "/settings")).sendFrom).toBe("2026-02-01");
    // Already on: the same date or none is a repeat, another is refused as it is when off.
    const on = await snapshot(of);
    await good(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-02-01" });
    await good(of.ceo, "post", "/providers/simulated/enable", {});
    expect(await bad(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-03-01" })).toEqual([400, "VALIDATION_ERROR"]);
    expect(await snapshot(of)).toEqual(on);
    await good(of.ceo, "post", "/providers/simulated/disable", {});
    expect(await bad(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-03-01" })).toEqual([400, "VALIDATION_ERROR"]);
    await good(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-02-01" });
  });

  it("a default where there was none starts the sweep again from the date", async () => {
    const of = await company();
    await good(of.ceo, "post", "/providers/simulated/enable", { sendFrom: "2026-02-01" });
    await good(of.ceo, "post", "/providers/simulated/disable", {});
    const passed = () =>
      owner(
        `UPDATE accounting.sweep_state SET records_recent_watermark = now(), corrections_recent_watermark = now()
          WHERE company_id = $1`,
        [of.companyId],
      );
    await seeded(
      `INSERT INTO accounting.sweep_state (company_id, records_recent_watermark, corrections_recent_watermark)
       VALUES ($1, now(), now())`,
      [of.companyId],
    );
    const fromTheDate = async () =>
      (
        await owner(
          `SELECT records_recent_watermark = '2026-02-01T00:00:00Z' AS records,
                  corrections_recent_watermark = '2026-02-01T00:00:00Z' AS corrections
             FROM accounting.sweep_state WHERE company_id = $1`,
          [of.companyId],
        )
      )[0];
    await good(of.ceo, "post", "/providers/simulated/enable", {});
    expect(await fromTheDate()).toEqual({ records: true, corrections: true });
    // Enabled already, or the default already: nothing starts again.
    await passed();
    await good(of.ceo, "post", "/providers/simulated/enable", {});
    await good(of.ceo, "post", "/providers/simulated/default", {});
    expect(await fromTheDate()).toEqual({ records: false, corrections: false });
  });

  it("a new default takes the rows that hold nothing and are settled, and no other", async () => {
    const of = await company();
    const requestId = await request(of, "quickbooks");
    const moving = {
      waiting: await row(of, { columns: { send_request_id: requestId } }),
      failed: await row(of, {
        status: "failed",
        attempt: "refused",
        columns: { attempt_count: 2, failure_code: "busy", next_attempt_at: "2027-01-01T00:00:00Z" },
      }),
      spent: await row(of, { status: "needs_attention", columns: { attempt_count: 5, failure_code: "max_retries" } }),
      excluded: await row(of, {
        columns: { excluded_at: "2026-03-04T00:00:00Z", excluded_by: of.ceo.userId, exclude_reason: "not wanted at all" },
      }),
    };
    const notNeeded = await row(of, { status: "not_needed", columns: { failure_code: "before_send_from" } });
    const staying = [
      await row(of, { status: "synced", columns: held(of) }),
      await row(of, { status: "syncing", attempt: "refused", columns: { leased_until: "2027-01-01T00:00:00Z" } }),
      await row(of, { status: "needs_attention", attempt: "unknown", columns: { failure_code: "outcome_unknown" } }),
      await row(of, { status: "needs_attention", columns: { needs_check: true, failure_code: "late_answer" } }),
      // Unsettled on a send the row does not name: nothing of it changes, not its count or request either.
      await row(of, { attempt: "unknown", columns: { attempt_id: null, attempt_count: 2, send_request_id: requestId } }),
      await row(of, { provider: "simulated" }),
    ];
    const kept = await Promise.all(staying.map(stateOf));

    await good(of.ceo, "post", "/providers/simulated/enable", {});
    for (const syncId of Object.values(moving)) {
      expect(await stateOf(syncId)).toMatchObject({
        provider: "simulated",
        status: "pending",
        code: null,
        count: 0,
        request: null,
        no_next: true,
        requeued: true,
      });
    }
    expect(await stateOf(notNeeded)).toMatchObject({
      provider: "simulated",
      status: "not_needed",
      code: "before_send_from",
      requeued: false,
    });
    expect(await Promise.all(staying.map(stateOf))).toEqual(kept);
    const changed = audits(of).find((entry) => entry.type === "accounting_provider_default_changed")!;
    expect(changed.next).toEqual({ defaultProvider: "simulated", rowsMoved: 5, simulated: true });
  });

  it("switching the default off ends its open requests and leaves the rows and no default", async () => {
    const of = await company();
    await good(of.ceo, "post", "/providers/simulated/enable", {});
    const [open, other, ended] = [await request(of, "simulated"), await request(of, "xero"), await request(of, "simulated")];
    await owner("UPDATE accounting.send_requests SET ended_at = now(), ended_how = 'withdrawn' WHERE request_id = $1", [ended]);
    const waiting = await row(of, { provider: "simulated", columns: { send_request_id: open } });
    const kept = await stateOf(waiting);

    expect(await good(of.ceo, "post", "/providers/simulated/disable", {})).toMatchObject({ enabled: false, isDefault: false });
    expect(await stateOf(waiting)).toEqual(kept);
    const requests = await owner<{ request_id: string; ended_how: string | null }>(
      "SELECT request_id, ended_how FROM accounting.send_requests WHERE company_id = $1",
      [of.companyId],
    );
    expect(Object.fromEntries(requests.map((r) => [r.request_id, r.ended_how]))).toEqual({
      [open]: "provider_off",
      [other]: null,
      [ended]: "withdrawn",
    });
    expect((types(of)).filter((type) => type === "accounting_sync_request_ended")).toHaveLength(1);
    expect(await good(of.ceo, "get", "/settings")).toMatchObject({ version: 2, defaultProvider: null });
    const before = await snapshot(of);
    await good(of.ceo, "post", "/providers/simulated/disable", {});
    expect(await snapshot(of)).toEqual(before);
    expect(await bad(of.ceo, "post", "/providers/simulated/default", {})).toEqual([409, "PROVIDER_NOT_ENABLED"]);
    expect(events()).toEqual([]);
  });
});

const ROUTES: readonly (readonly [Method, string])[] = [
  ["get", "/settings"],
  ["put", "/settings"],
  ["get", "/providers"],
  ["post", "/providers/simulated/enable"],
  ["post", "/providers/simulated/disable"],
  ["post", "/providers/simulated/default"],
  ["post", "/providers/sage/enable"],
];

describe("who may act, and credentials", () => {
  it("a manager and a worker get 403 on every route, whatever they send, and nothing is written", async () => {
    const of = await company();
    const others = [await user(of.companyId, "pm"), await user(of.companyId, "worker")];
    const before = await snapshot(of);
    for (const who of others) {
      for (const [method, path] of ROUTES) {
        for (const sent of method === "get" ? [undefined] : [body(0), { apiKey: "k" }, { nonsense: 1 }]) {
          expect(await bad(who, method, `${path}?x=1`, sent), `${who.role} ${method} ${path}`).toEqual([403, "FORBIDDEN"]);
        }
      }
    }
    expect(await snapshot(of)).toEqual(before);
  });

  it("one company's CEO touches nothing of another's", async () => {
    const [first, second] = [await company(), await company()];
    const waiting = await row(first);
    const before = await snapshot(first);
    await good(second.ceo, "post", "/providers/simulated/enable", {});
    await good(second.ceo, "put", "/settings", body(1, { sendFrom: today(), syncMode: "automatic" }));
    expect((await stateOf(waiting)).provider).toBe("quickbooks");
    expect(await snapshot(first)).toEqual(before);
    expect(await good(first.ceo, "get", "/settings")).toEqual(DEFAULTS);
  });

  it("refuses a field named as a credential, at any depth, and does not repeat its value", async () => {
    const of = await company();
    const before = await snapshot(of);
    for (const sent of [
      { apiKey: "SECRET-1" },
      { API_SECRET: "SECRET-1" },
      body(0, { nested: [{ refresh_token: "SECRET-1" }] }),
      { password: "SECRET-1" },
    ]) {
      for (const [method, path] of ROUTES.filter(([method]) => method !== "get")) {
        const res = await call(of.ceo, method, path, sent);
        expect([path, res.status, res.body.error.code]).toEqual([path, 400, "CREDENTIALS_NOT_ACCEPTED"]);
        expect(JSON.stringify(res.body)).not.toContain("SECRET-1");
      }
    }
    expect(await bad(of.ceo, "put", "/settings", body(0, { itemKey: "x" }))).toEqual([400, "VALIDATION_ERROR"]);
    expect(await snapshot(of)).toEqual(before);
  });
});
