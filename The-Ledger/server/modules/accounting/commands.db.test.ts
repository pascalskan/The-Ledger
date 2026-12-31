import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring, type SendingStatement } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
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
import { tenantModule } from "../tenant";
import { recordAnswer } from "./application/outcomes";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { sendRepository } from "./infrastructure/send-repository";
import { settingsRepository } from "./infrastructure/settings-repository";
import { createAccountingModule, type AccountingAdapter } from "./index";

// UC6-05 to 09 (Phase 6 spec §4.3, §4.6, §5, §6) through the real routes and database. Rows and attempts
// are made as the owner with triggers off, as a sweep and a send would have left them; the commands then
// write with every trigger on.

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
  await seeded(
    `INSERT INTO accounting.settings (company_id, version, default_provider, send_from, updated_by)
     VALUES ($1, 1, 'simulated', '2026-01-01', $2)`,
    [companyId, ceo.userId],
  );
  for (const provider of ["simulated", "xero"]) {
    await seeded(
      "INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, $2, true, $3)",
      [companyId, provider, ceo.userId],
    );
  }
  return { companyId, jobId, ceo };
}
type Company = Awaited<ReturnType<typeof company>>;

async function expense(of: Company, approvedOn = "2026-03-02"): Promise<string> {
  const recordId = randomUUID();
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, approved_by, approved_at)
     VALUES ($1, $2, 'expense_entry', $3, $4, 0, $5, $5, false, 12, 'GBP', $5, $6)`,
    [of.companyId, recordId, of.jobId, randomUUID(), of.ceo.userId, `${approvedOn}T10:00:00Z`],
  );
  await seeded(
    `INSERT INTO financial.expense_entries (company_id, record_id, category, date_incurred, description, billable_to_client)
     VALUES ($1, $2, 'travel', '2026-03-01', 'Train', false)`,
    [of.companyId, recordId],
  );
  return recordId;
}

async function row(of: Company, columns: Record<string, unknown> = {}): Promise<string> {
  const recordId = await expense(of, columns.approved_on as string | undefined);
  const all: Record<string, unknown> = {
    sync_id: randomUUID(),
    company_id: of.companyId,
    record_id: recordId,
    job_id: of.jobId,
    approved_on: "2026-03-02",
    reference: `ledger:${recordId}`,
    provider: "simulated",
    current_sequence: 0,
    current_amount: "12.00",
    currency: "GBP",
    current_voided: false,
    current_entry_date: "2026-03-01",
    current_category: "travel",
    queued_at: "2026-03-02T10:00:00Z",
    ...columns,
  };
  const names = Object.keys(all);
  await seeded(
    `INSERT INTO accounting.sync_records (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(all),
  );
  return recordId;
}

/** What a provider confirmed: the books hold 10.00. */
const sentBefore = {
  held_state: "present",
  held_amount: "10.00",
  held_entry_date: "2026-03-01",
  held_category: "travel",
  held_sequence: 0,
  external_id: "X-1",
  confirmed_how: "provider",
  confirmed_at: "2026-03-02T11:00:00.000001Z",
};

interface Attempted {
  readonly operation?: string;
  readonly outcome?: string | null;
  readonly late?: string;
  readonly provider?: string;
  readonly amount?: string;
}

/** A send of the row, freezing what the row holds now; the row names it. */
async function attempt(of: Company, recordId: string, given: Attempted = {}): Promise<string> {
  const attemptId = randomUUID();
  const outcome = given.outcome === undefined ? "unknown" : given.outcome;
  await seeded(
    `INSERT INTO accounting.sync_attempts (attempt_id, company_id, sync_id, attempt_no, provider, reference,
       operation, send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction,
       simulated, prior, called_at, outcome, late_outcome)
     SELECT $1, company_id, sync_id,
       (SELECT count(*) + 1 FROM accounting.sync_attempts a WHERE a.sync_id = r.sync_id), $3, reference,
       $4, $5, $6, 'GBP', '2026-03-01', 'travel', job_id, 0, false, $3 = 'simulated',
       jsonb_build_object('held_state', held_state, 'held_amount', held_amount, 'held_entry_date', held_entry_date,
         'held_category', held_category, 'held_sequence', held_sequence, 'held_attempt_id', held_attempt_id,
         'external_id', external_id, 'confirmed_how', confirmed_how, 'confirmed_by', confirmed_by,
         'confirmed_at', confirmed_at),
       now(), $7, $8
       FROM accounting.sync_records r WHERE record_id = $2`,
    [
      attemptId,
      recordId,
      given.provider ?? "simulated",
      given.operation ?? "create",
      randomUUID(),
      given.amount ?? "12.00",
      outcome,
      given.late ?? null,
    ],
  );
  await seeded("UPDATE accounting.sync_records SET attempt_id = $2 WHERE record_id = $1", [recordId, attemptId]);
  return attemptId;
}

/** A row whose send of this operation has no known outcome. */
async function unsettled(of: Company, operation: "create" | "update", columns: Record<string, unknown> = {}) {
  const recordId = await row(of, {
    ...(operation === "create" ? {} : sentBefore),
    ...columns,
    status: "needs_attention",
    failure_code: "outcome_unknown",
  });
  return { recordId, attemptId: await attempt(of, recordId, { operation }) };
}

/** An approved adjustment to 15.00. */
async function corrected(of: Company, recordId: string): Promise<string> {
  const correctionId = randomUUID();
  await seeded(
    `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
       job_id, currency, previous_amount, corrected_amount, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, 1, 'adjustment', $5, 'GBP', 12, 15, $6, clock_timestamp())`,
    [of.companyId, correctionId, randomUUID(), recordId, of.jobId, of.ceo.userId],
  );
  return correctionId;
}

const stored = async (recordId: string) =>
  (
    await owner(
      `SELECT provider, status, failure_code AS code, held_state, held_amount, external_id, confirmed_how,
              confirmed_by, to_char(confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS confirmed_at,
              needs_check, check_attempt_id, excluded_at IS NOT NULL AS excluded, exclude_reason, answer_note,
              send_request_id AS request, correction_required_for AS correction, queued_at
         FROM accounting.sync_records WHERE record_id = $1`,
      [recordId],
    )
  )[0]!;
const attemptsOf = (recordId: string) =>
  owner<{ settled_as: string | null }>(
    `SELECT a.settled_as FROM accounting.sync_attempts a JOIN accounting.sync_records r USING (company_id, sync_id)
      WHERE r.record_id = $1 ORDER BY attempt_no`,
    [recordId],
  );

const ask = (of: Company, body: object) => good(of.ceo, "post", "/send-requests", body);
const askRefused = (of: Company, body: object) => bad(of.ceo, "post", "/send-requests", body);
/** A send's answer arriving late, recorded as the task records it, in a unit of the worker's. */
async function lateAnswerOf(
  of: Company,
  recordId: string,
  attemptId: string,
  outcome: "accepted" | "refused" | "not_reached",
  externalId: string | null,
) {
  const catalogueOf = (entries: Record<string, { type: string; jobRequired: boolean }>) =>
    new Map(Object.values(entries).map(({ type, jobRequired }) => [type, { owner: "accounting", jobRequired }]));
  const runner = createUnitOfWorkRunner({
    pool: pools.worker,
    auditCatalogue: catalogueOf(AUDIT_CATALOGUE),
    eventCatalogue: catalogueOf(EVENT_CATALOGUE),
  });
  await runner.run("accounting", createSystemContext(of.companyId, "accounting.send"), async (uow) => {
    const [found] = await sendRepository.lockRows(uow, [recordId]);
    const deps = { settings: settingsRepository, store: sendRepository, logger: { warn: () => {} } };
    await recordAnswer(deps, uow, found!.syncId, attemptId, { outcome, errorCode: null, externalId });
  });
}

/** What the CEO was shown of the row. */
const versionOf = async (of: Company, recordId: string): Promise<string> =>
  (await good(of.ceo, "get", `/records/${recordId}`)).version;
/** `current` and `nothing` send the version back: the one the row has now, unless the test gives it. */
const asSeen = async (of: Company, recordId: string, body: { answer?: string; version?: string }) =>
  (body.answer === "current" || body.answer === "nothing") && body.version === undefined
    ? { ...body, version: await versionOf(of, recordId) }
    : body;
const answer = async (of: Company, recordId: string, body: { answer?: string; [key: string]: unknown }) =>
  good(of.ceo, "post", `/records/${recordId}/held`, await asSeen(of, recordId, body));
const answerRefused = async (of: Company, recordId: string, body: { answer?: string; [key: string]: unknown }) =>
  bad(of.ceo, "post", `/records/${recordId}/held`, await asSeen(of, recordId, body));
const note = "Checked the other books";
const reason = "Entered there by hand";

const isOurs = (value: unknown) => typeof value === "string" && value.startsWith("accounting_");
/** The history's entries of a company, in the order written: the values the audit writer was given. */
const audits = (of: Company) =>
  sent
    .filter((values) => values[0] === of.companyId && isOurs(values[1]))
    .map((values) => {
      const read = (at: number) => (typeof values[at] === "string" ? (JSON.parse(values[at]) as unknown) : null);
      return { type: values[1] as string, previous: read(11), next: read(12) };
    });
/** The events of a company as the outbox writer was given them. */
const events = (of: Company) =>
  sent.filter(
    (values) => values.includes(of.companyId) && values.some((v) => typeof v === "string" && /^Accounting[A-Z]/.test(v)),
  );
const types = (of: Company) => audits(of).map((entry) => entry.type);

describe("asking to send", () => {
  it("stamps the records named, says so once, and repeats without a second entry", async () => {
    const own = await company();
    const ids = [await row(own), await row(own)];
    const requestId = randomUUID();
    const made = await ask(own, { requestId, recordIds: ids });
    expect(made).toMatchObject({ requestId, provider: "simulated", scope: "records", recordCount: 2, endedAt: null });
    expect((await stored(ids[0]!)).request).toBe(requestId);
    expect(types(own)).toEqual(["accounting_sync_requested"]);
    expect(events(own)).toHaveLength(1);
    expect(await ask(own, { requestId, recordIds: [...ids].reverse(), provider: "simulated" })).toEqual(made);
    expect(types(own)).toHaveLength(1);
  });

  it("remembers the records named, whatever became of them since", async () => {
    const own = await company();
    const [first, second] = [await row(own), await row(own)];
    const requestId = randomUUID();
    await ask(own, { requestId, recordIds: [first] });
    await good(own.ceo, "post", "/do-not-send", { recordIds: [first], reason });
    expect(await askRefused(own, { requestId, recordIds: [second] })).toEqual([409, "ID_IN_USE"]);

    const again = randomUUID();
    await ask(own, { requestId: again, recordIds: [second] });
    await ask(own, { requestId: randomUUID(), recordIds: [second] });
    expect(await askRefused(own, { requestId: again, recordIds: [await row(own)] })).toEqual([409, "ID_IN_USE"]);
  });

  it("answers a repeat although the records carry it no longer, and stores the ids", async () => {
    const own = await company();
    const ids = [await row(own), await row(own)];
    const body = { requestId: randomUUID(), recordIds: ids };
    const made = await ask(own, body);
    await good(own.ceo, "post", "/do-not-send", { recordIds: ids, reason });
    expect(await ask(own, { ...body, recordIds: [ids[1], ids[0], ids[1]] })).toEqual(made);
    const [kept] = await owner<{ record_ids: string[] }>(
      "SELECT record_ids FROM accounting.send_requests WHERE request_id = $1",
      [body.requestId],
    );
    expect([...kept!.record_ids].sort()).toEqual([...ids].sort());
  });

  it("refuses the same id with other content, also from another CEO", async () => {
    const own = await company();
    const [first, second] = [await row(own), await row(own)];
    const requestId = randomUUID();
    await ask(own, { requestId, recordIds: [first] });
    for (const body of [
      { requestId, recordIds: [second] },
      { requestId, recordIds: [first, second] },
      { requestId, all: true },
      { requestId, recordIds: [first], provider: "xero" },
    ]) {
      expect(await askRefused(own, body), JSON.stringify(body)).toEqual([409, "ID_IN_USE"]);
    }
    const other = await user(own.companyId, "ceo");
    expect(await bad(other, "post", "/send-requests", { requestId, recordIds: [first] })).toEqual([409, "ID_IN_USE"]);
    expect((await stored(second)).request).toBeNull();
  });

  it("asks for all without writing a row, counting what waits", async () => {
    const own = await company();
    const waiting = await row(own);
    await row(own, { status: "failed" });
    await row(own, { provider: "xero" });
    await row(own, { status: "not_needed" });
    const made = await ask(own, { requestId: randomUUID(), all: true });
    expect(made).toMatchObject({ scope: "all", recordCount: 2 });
    expect((await stored(waiting)).request).toBeNull();
  });

  it("is all or none: a record not waiting, excluded, of another provider or not queued refuses the list", async () => {
    const own = await company();
    const good1 = await row(own);
    const others = [
      await row(own, { status: "failed" }),
      await row(own, { excluded_at: "2026-03-03", excluded_by: own.ceo.userId, exclude_reason: reason }),
      await row(own, { provider: "xero" }),
      await expense(own),
    ];
    for (const other of others) {
      expect(await askRefused(own, { requestId: randomUUID(), recordIds: [good1, other] })).toEqual([409, "NOT_WAITING"]);
    }
    expect((await stored(good1)).request).toBeNull();
    const theirs = await row(await company());
    for (const unknown of [theirs, randomUUID()]) {
      expect(await askRefused(own, { requestId: randomUUID(), recordIds: [good1, unknown] })).toEqual([404, "NOT_FOUND"]);
    }
    expect(await askRefused(own, { requestId: randomUUID(), provider: "zoho", all: true })).toEqual([
      409,
      "PROVIDER_NOT_ENABLED",
    ]);
    expect(audits(own)).toEqual([]);
  });

  it("asked twice at once makes one request and both are answered it", async () => {
    const own = await company();
    const id = await row(own);
    const body = { requestId: randomUUID(), recordIds: [id] };
    const [first, second] = await Promise.all([ask(own, body), ask(own, body)]);
    expect(first).toEqual(second);
    expect(types(own)).toEqual(["accounting_sync_requested"]);
  });

  it("locks two overlapping lists in one order, whichever way they are given", async () => {
    const own = await company();
    const ids: string[] = [];
    for (let i = 0; i < 200; i += 1) ids.push(await row(own));
    const lists = [ids, [...ids].reverse()];
    for (let round = 0; round < 3; round += 1) {
      const both = await Promise.all(
        lists.map((recordIds) => call(own.ceo, "post", "/send-requests", { requestId: randomUUID(), recordIds })),
      );
      expect(both.map((res) => res.status)).toEqual([200, 200]);
    }
    const marked = await Promise.all(
      lists.map((recordIds) => call(own.ceo, "post", "/do-not-send", { recordIds, reason })),
    );
    expect(marked.map((res) => res.status)).toEqual([200, 200]);
    expect(marked[1]!.body.data.map((found: { recordId: string }) => found.recordId)).toEqual(lists[1]);
    expect(types(own).filter((type) => type === "accounting_sync_excluded")).toHaveLength(200);
  }, 60_000);

  it("takes at most 200 records", async () => {
    const own = await company();
    const ids = Array.from({ length: 201 }, () => randomUUID());
    expect(await askRefused(own, { requestId: randomUUID(), recordIds: ids })).toEqual([400, "VALIDATION_ERROR"]);
    for (const body of [
      { all: true },
      { requestId: "x", all: true },
      { requestId: randomUUID() },
      { requestId: randomUUID(), all: true, recordIds: [ids[0]] },
      { requestId: randomUUID(), all: false },
      { requestId: randomUUID(), recordIds: [] },
      { requestId: randomUUID(), all: true, more: 1 },
    ]) {
      expect((await askRefused(own, body))[0], JSON.stringify(body)).toBe(400);
    }
  });
});

describe("the providers' lock", () => {
  /** Holds it from the owner's session until `release`, which first runs `changes`. */
  async function holding(of: Company, mode: "exclusive" | "shared") {
    const take = mode === "shared" ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock";
    let release!: (changes?: string) => void;
    let held!: () => void;
    const locked = new Promise<void>((resolve) => (held = resolve));
    const done = pools.owner.inTransaction(async (client) => {
      await client.query(`SELECT ${take}(hashtextextended($1, 0))`, [`accounting.provider:${of.companyId}`]);
      held();
      const changes = await new Promise<string | undefined>((resolve) => (release = resolve));
      if (changes !== undefined) await client.query(changes, [of.companyId]);
    });
    await locked;
    return async (changes?: string) => {
      release(changes);
      await done;
    };
  }
  const soon = () => new Promise((resolve) => setTimeout(resolve, 400));

  it("makes a command wait for a switch under way, and see what it left", async () => {
    const own = await company();
    const id = await row(own, { status: "failed" });
    const release = await holding(own, "exclusive");
    let answered = false;
    const retry = call(own.ceo, "post", `/records/${id}/retry`).then((res) => {
      answered = true;
      return res;
    });
    await soon();
    const early = answered;
    await release("UPDATE accounting.providers SET enabled = false WHERE company_id = $1 AND provider = 'simulated'");
    const res = await retry;
    expect([early, res.status, res.body.error?.code]).toEqual([false, 409, "PROVIDER_NOT_ENABLED"]);
  });

  it("makes a withdrawal wait for those holding it shared, as a claim does", async () => {
    const own = await company();
    const requestId = randomUUID();
    await ask(own, { requestId, all: true });
    const release = await holding(own, "shared");
    let answered = false;
    const withdrawal = call(own.ceo, "post", `/send-requests/${requestId}/withdraw`).then((res) => {
      answered = true;
      return res;
    });
    await soon();
    const early = answered;
    await release();
    expect([early, (await withdrawal).status]).toEqual([false, 200]);
  });
});

describe("the list of requests and withdrawing", () => {
  it("lists newest first in pages, and withdraws once", async () => {
    const own = await company();
    await row(own);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const requestId of ids) await ask(own, { requestId, all: true });
    const first = await call(own.ceo, "get", "/send-requests?limit=2");
    expect(first.body.data.map((r: { requestId: string }) => r.requestId)).toEqual([ids[2], ids[1]]);
    const next = await call(own.ceo, "get", `/send-requests?limit=2&cursor=${first.body.pagination.nextCursor}`);
    expect(next.body.data.map((r: { requestId: string }) => r.requestId)).toEqual([ids[0]]);

    const ended = await good(own.ceo, "post", `/send-requests/${ids[0]}/withdraw`);
    expect(ended).toMatchObject({ endedHow: "withdrawn" });
    expect(await good(own.ceo, "post", `/send-requests/${ids[0]}/withdraw`)).toEqual(ended);
    expect(types(own).filter((type) => type === "accounting_sync_request_ended")).toHaveLength(1);
    const other = await company();
    for (const id of [ids[1], randomUUID(), "x"]) {
      expect(await bad(other.ceo, "post", `/send-requests/${id}/withdraw`)).toEqual([404, "NOT_FOUND"]);
    }
  });
});

describe("retry", () => {
  it("returns a row to waiting with a request of its own, and repeats quietly", async () => {
    const own = await company();
    for (const columns of [
      { status: "failed", attempt_count: 2, failure_code: "rate_limited", next_attempt_at: "2027-01-01" },
      { status: "needs_attention", attempt_count: 5, failure_code: "max_retries" },
    ]) {
      const id = await row(own, columns);
      expect(await good(own.ceo, "post", `/records/${id}/retry`)).toMatchObject({
        accountingStatus: "waiting",
        attemptCount: 0,
        failureCode: null,
        nextAttemptAt: null,
      });
      const { request } = await stored(id);
      expect(request).toEqual(expect.any(String));
      const before = audits(own).length;
      await good(own.ceo, "post", `/records/${id}/retry`);
      expect([audits(own).length, (await stored(id)).request]).toEqual([before, request]);
    }
  });

  it("refuses what cannot be retried, in the state table's words", async () => {
    const own = await company();
    const { recordId: open } = await unsettled(own, "create");
    const cases: [string, string][] = [
      [await row(own, { status: "not_needed" }), "NOT_RETRYABLE"],
      [await row(own, sentBefore.held_state ? { ...sentBefore, status: "synced" } : {}), "NOT_RETRYABLE"],
      [await expense(own), "NOT_RETRYABLE"],
      [open, "SETTLE_FIRST"],
      [await row(own, { status: "failed", excluded_at: "2026-03-03", excluded_by: own.ceo.userId, exclude_reason: reason }), "EXCLUDED"],
      [await row(own, { status: "failed", provider: "zoho" }), "PROVIDER_NOT_ENABLED"],
    ];
    for (const [id, code] of cases) {
      expect(await bad(own.ceo, "post", `/records/${id}/retry`), code).toEqual([409, code]);
    }
    expect(await bad(own.ceo, "post", `/records/${randomUUID()}/retry`)).toEqual([404, "NOT_FOUND"]);
    expect(audits(own)).toEqual([]);
  });
});

describe("what the other books hold", () => {
  it("`attempt`: holds what was sent, says recorded by hand and settles the send", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "create");
    const found = await answer(own, recordId, { answer: "attempt", attemptId, externalId: "  E-9 " });
    expect(found).toMatchObject({
      accountingStatus: "recorded_by_hand",
      unsettledAttemptId: null,
      held: { state: "present", amount: "12.00", externalId: "E-9", how: "by_hand" },
    });
    expect(await attemptsOf(recordId)).toEqual([{ settled_as: "attempt" }]);
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand"]);
    expect(await answer(own, recordId, { answer: "attempt", attemptId, externalId: "E-9" })).toEqual(found);
    expect(types(own)).toHaveLength(1);
    // A person's answer has its entry and no event.
    expect(events(own)).toEqual([]);
  });

  it("`unchanged`: restores what was held before, to the microsecond, who and how", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "update");
    const found = await answer(own, recordId, { answer: "unchanged", attemptId, note });
    expect(found).toMatchObject({ accountingStatus: "waiting", correctionRequired: true });
    expect(await stored(recordId)).toMatchObject({
      held_amount: "10.00",
      external_id: "X-1",
      confirmed_how: "provider",
      confirmed_by: null,
      confirmed_at: "2026-03-02T11:00:00.000001",
      answer_note: note,
    });
    expect(await attemptsOf(recordId)).toEqual([{ settled_as: "unchanged" }]);
    const before = audits(own).length;
    await answer(own, recordId, { answer: "unchanged", attemptId, note });
    expect(audits(own)).toHaveLength(before);
  });

  it("offers neither `unchanged` for a create or once a later send was accepted, nor `attempt` for a refused one", async () => {
    const own = await company();
    const { recordId: created, attemptId: createdBy } = await unsettled(own, "create");
    const onCreate = { answer: "unchanged", attemptId: createdBy, note };
    expect(await answerRefused(own, created, onCreate)).toEqual([409, "ANSWER_NOT_OFFERED"]);

    const later = await row(own, { ...sentBefore, status: "needs_attention", needs_check: true });
    const first = await attempt(own, later, { operation: "update", outcome: "unknown", late: "accepted" });
    const second = await attempt(own, later, { operation: "update", outcome: "accepted" });
    // As the later send left the row: its values are held, from it.
    await seeded(
      "UPDATE accounting.sync_records SET check_attempt_id = $2, held_amount = 12, held_attempt_id = $3 WHERE record_id = $1",
      [later, first, second],
    );
    expect(await answerRefused(own, later, { answer: "unchanged", attemptId: first, note })).toEqual([409, "ANSWER_NOT_OFFERED"]);

    const refused = await row(own, { ...sentBefore, status: "needs_attention", needs_check: true });
    const sent = await attempt(own, refused, { operation: "update", outcome: "refused" });
    await seeded("UPDATE accounting.sync_records SET check_attempt_id = $2 WHERE record_id = $1", [refused, sent]);
    expect(await answerRefused(own, refused, { answer: "attempt", attemptId: sent })).toEqual([409, "ANSWER_NOT_OFFERED"]);
    expect(await answer(own, refused, { answer: "unchanged", attemptId: sent, note })).toMatchObject({
      accountingStatus: "waiting",
      checkAttemptId: null,
    });
    expect(audits(own)).toHaveLength(1);
  });

  it("settles the open send as `another` when the flagged one is answered", async () => {
    const own = await company();
    const id = await row(own, { status: "needs_attention", needs_check: true });
    const late = await attempt(own, id, { outcome: "unknown", late: "accepted" });
    await attempt(own, id, {});
    await seeded("UPDATE accounting.sync_records SET check_attempt_id = $2 WHERE record_id = $1", [id, late]);
    await answer(own, id, { answer: "attempt", attemptId: late });
    expect(await attemptsOf(id)).toEqual([{ settled_as: null }, { settled_as: "another" }]);
  });

  it("`attempt` on a first create reports the correction that landed while it was out", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "create");
    const correction = await corrected(own, recordId);
    expect(await answer(own, recordId, { answer: "attempt", attemptId })).toMatchObject({
      accountingStatus: "waiting",
      correctionRequired: true,
      held: { amount: "12.00" },
    });
    expect((await stored(recordId)).correction).toBe(correction);
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand", "accounting_sync_correction_required"]);
  });

  it("`attempt` on a flagged row puts it back on that send's provider", async () => {
    const own = await company();
    const id = await row(own, { status: "needs_attention", needs_check: true, provider: "simulated" });
    const late = await attempt(own, id, { provider: "xero", outcome: "unknown", late: "accepted" });
    await seeded("UPDATE accounting.sync_records SET check_attempt_id = $2 WHERE record_id = $1", [id, late]);
    expect(await answer(own, id, { answer: "attempt", attemptId: late })).toMatchObject({
      provider: "xero",
      accountingStatus: "recorded_by_hand",
    });
  });

  it("names what was seen: another send or sequence has changed", async () => {
    const own = await company();
    const { recordId } = await unsettled(own, "create");
    expect(await answerRefused(own, recordId, { answer: "attempt", attemptId: randomUUID() })).toEqual([409, "RECORD_CHANGED"]);
    expect(await answerRefused(own, recordId, { answer: "current", sequence: 1, note })).toEqual([409, "RECORD_CHANGED"]);
    const waiting = await row(own);
    expect(await answerRefused(own, waiting, { answer: "attempt", attemptId: randomUUID() })).toEqual([409, "NOT_UNSETTLED"]);
    const sending = await row(own, { status: "pending" });
    const inHand = await attempt(own, sending, { outcome: null });
    await seeded("UPDATE accounting.sync_records SET status = 'syncing', leased_until = '2027-01-01' WHERE record_id = $1", [sending]);
    for (const body of [{ answer: "nothing", note }, { answer: "attempt", attemptId: inHand }]) {
      expect(await answerRefused(own, sending, body)).toEqual([409, "SENDING"]);
    }
    expect(audits(own)).toEqual([]);
  });

  it("offers only the open send or the one that answered late, not another of the row", async () => {
    const own = await company();
    const id = await row(own, { status: "needs_attention", failure_code: "outcome_unknown" });
    const earlier = await attempt(own, id, { outcome: "refused" });
    await attempt(own, id, {});
    expect(await answerRefused(own, id, { answer: "attempt", attemptId: earlier })).toEqual([409, "RECORD_CHANGED"]);
  });

  it("`current`: holds the record's values, keeps the entry's id, and closes a correction", async () => {
    const own = await company();
    const correction = randomUUID();
    const id = await row(own, {
      ...sentBefore,
      status: "needs_attention",
      failure_code: "cannot_correct",
      correction_required_for: correction,
    });
    const found = await answer(own, id, { answer: "current", sequence: 0, note });
    expect(found).toMatchObject({
      accountingStatus: "recorded_by_hand",
      correctionRequired: false,
      held: { amount: "12.00", externalId: "X-1", how: "by_hand" },
      answerNote: note,
    });
    expect((await stored(id)).correction).toBeNull();
    expect(audits(own).map((entry) => entry.type)).toEqual(["accounting_sync_recorded_by_hand"]);
    expect(await answer(own, id, { answer: "current", sequence: 0, note })).toEqual(found);
    expect(audits(own)).toHaveLength(1);
  });

  it("`nothing` returns a sent row to waiting, on the default provider", async () => {
    const own = await company();
    const id = await row(own, { ...sentBefore, status: "synced", provider: "xero" });
    const found = await answer(own, id, { answer: "nothing", note });
    expect(found).toMatchObject({ accountingStatus: "waiting", provider: "simulated", held: { state: "nothing" } });
    expect(await answer(own, id, { answer: "nothing", note })).toEqual(found);
    expect(audits(own)).toHaveLength(1);
  });

  it("`nothing` with do not send excludes in the same unit, with its own entry, and is repeated quietly", async () => {
    const own = await company();
    const id = await row(own, { ...sentBefore, status: "synced" });
    const body = { answer: "nothing", note, doNotSend: reason };
    expect(await answer(own, id, body)).toMatchObject({ accountingStatus: "do_not_send", excludedReason: reason });
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand", "accounting_sync_excluded"]);
    await answer(own, id, body);
    expect(types(own)).toHaveLength(2);
    // A row that holds that already but is not excluded: the answer is given, with both its entries.
    const other = await row(own);
    expect(await answer(own, other, body)).toMatchObject({ accountingStatus: "do_not_send" });
    expect(types(own).slice(2)).toEqual(["accounting_sync_recorded_by_hand", "accounting_sync_excluded"]);
  });

  it("reports the correction an answer leaves differing, and closes it when nothing differs", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "update");
    const correction = await corrected(own, recordId);
    // The books kept 10.00; the record is now 15.00.
    const found = await answer(own, recordId, { answer: "unchanged", attemptId, note });
    expect(found).toMatchObject({ correctionRequired: true, current: { amount: "15.00", sequence: 1 } });
    expect((await stored(recordId)).correction).toBe(correction);
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand", "accounting_sync_correction_required"]);

    expect(await answerRefused(own, recordId, { answer: "current", sequence: 0, note })).toEqual([409, "RECORD_CHANGED"]);
    await answer(own, recordId, { answer: "current", sequence: 1, note });
    expect((await stored(recordId)).correction).toBeNull();
    expect(audits(own).at(-1)!.type).toBe("accounting_sync_recorded_by_hand");
  });

  it("before the start date, a row that then holds nothing is not needed", async () => {
    const own = await company();
    const id = await row(own, { ...sentBefore, status: "synced", approved_on: "2025-01-02" });
    // It was sent once, so it is not shut out: it waits.
    await attempt(own, id, { outcome: "accepted" });
    expect(await answer(own, id, { answer: "nothing", note })).toMatchObject({ accountingStatus: "waiting" });
    const never = await row(own, { ...sentBefore, status: "synced", approved_on: "2025-01-02" });
    expect(await answer(own, never, { answer: "nothing", note })).toMatchObject({ accountingStatus: "not_needed" });
  });

  it("answered twice at once by two CEOs writes one answer", async () => {
    const own = await company();
    const other = await user(own.companyId, "ceo");
    const { recordId, attemptId } = await unsettled(own, "create");
    const both = await Promise.all(
      [own.ceo, other].map((who) => call(who, "post", `/records/${recordId}/held`, { answer: "attempt", attemptId })),
    );
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand"]);
  });

  it("refuses a body that is not the answer's, and credentials before the shape", async () => {
    const own = await company();
    const id = await row(own);
    for (const body of [
      {},
      { answer: "attempt" },
      { answer: "unchanged", note },
      { answer: "current", note, version: "v" },
      { answer: "current", sequence: 0, version: "v" },
      { answer: "current", sequence: 0, note },
      { answer: "nothing", note },
      { answer: "attempt", attemptId: randomUUID(), version: "v" },
      { answer: "nothing" },
      { answer: "nothing", note: "short" },
      { answer: "nothing", note: "x".repeat(501) },
      { answer: "nothing", note: "a bell\u0007 in the note" },
      { answer: "nothing", note, externalId: "E" },
      { answer: "unchanged", attemptId: randomUUID(), note, externalId: "E" },
      { answer: "nothing", note, sequence: 0 },
      { answer: "nothing", note, doNotSend: "no" },
      { answer: "current", sequence: 0, note, externalId: "x".repeat(101) },
      { answer: "nothing", note, other: 1 },
    ]) {
      expect((await bad(own.ceo, "post", `/records/${id}/held`, body))[0], JSON.stringify(body)).toBe(400);
    }
    expect(await answerRefused(own, id, { nonsense: { api_Key: "1" } })).toEqual([400, "CREDENTIALS_NOT_ACCEPTED"]);
    expect(await answerRefused(own, "x", {})).toEqual([400, "VALIDATION_ERROR"]);
    expect(await bad(own.ceo, "post", `/records/${id}/held?x=1`, { answer: "nothing", note })).toEqual([
      400,
      "VALIDATION_ERROR",
    ]);
    expect(await answerRefused(own, "x", { answer: "nothing", note, version: "v" })).toEqual([404, "NOT_FOUND"]);
    const theirs = await row(await company());
    expect(await answerRefused(own, theirs, { answer: "nothing", note, version: "v" })).toEqual([404, "NOT_FOUND"]);
    expect(audits(own)).toEqual([]);
  });
});

describe("an answer names the version it saw", () => {
  it("`nothing` after a late `accepted` it did not see is refused, and nothing is sent again", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "create");
    const seen = await versionOf(own, recordId);
    // The provider's answer arrives between the reading and the answering.
    await lateAnswerOf(own, recordId, attemptId, "accepted", "LATE-1");
    const body = { answer: "nothing", note, version: seen };
    expect(await answerRefused(own, recordId, body)).toEqual([409, "RECORD_CHANGED"]);
    expect(await stored(recordId)).toMatchObject({ status: "synced", held_state: "present", external_id: "LATE-1" });
  });

  it("changes when a late answer writes no column of the row", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "create");
    await seeded(
      "UPDATE accounting.sync_attempts SET settled_as = 'nothing', settled_by = $2, settled_at = now() WHERE attempt_id = $1",
      [attemptId, own.ceo.userId],
    );
    const seen = await versionOf(own, recordId);
    await lateAnswerOf(own, recordId, attemptId, "not_reached", null);
    expect(await versionOf(own, recordId)).not.toBe(seen);
  });

  it("of two CEOs, the second answers what the first left, or is told it changed", async () => {
    const own = await company();
    const other = await user(own.companyId, "ceo");
    const { recordId } = await unsettled(own, "update");
    const seen = await versionOf(own, recordId);
    const nothing = { answer: "nothing", note, version: seen };
    await answer(own, recordId, nothing);
    const path = `/records/${recordId}/held`;
    expect(await bad(other, "post", path, { answer: "current", sequence: 0, note, version: seen })).toEqual([
      409,
      "RECORD_CHANGED",
    ]);
    // The same answer is a repeat, asked before the version.
    await good(other, "post", path, nothing);
    expect(audits(own)).toHaveLength(1);
    expect(await versionOf(own, recordId)).not.toBe(seen);
  });

  it("changes with every unit that writes the row, also within one microsecond of the last", async () => {
    const own = await company();
    const recordId = await row(own);
    const ahead = "2099-01-01T00:00:00.000000Z";
    await seeded("UPDATE accounting.sync_records SET updated_at = $2 WHERE record_id = $1", [recordId, ahead]);
    await good(own.ceo, "post", "/do-not-send", { recordIds: [recordId], reason });
    expect(await versionOf(own, recordId)).toBe("2099-01-01T00:00:00.000001Z");
  });

  it("takes no id where nothing is held afterwards", async () => {
    const own = await company();
    const recordId = await row(own, { status: "needs_attention", needs_check: true, current_voided: true });
    await seeded(
      `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
         job_id, currency, previous_amount, corrected_amount, approved_by, approved_at)
       VALUES ($1, $2, $3, $4, 1, 'void', $5, 'GBP', 12, 0, $6, clock_timestamp())`,
      [own.companyId, randomUUID(), randomUUID(), recordId, own.jobId, own.ceo.userId],
    );
    await seeded("UPDATE financial.records SET status = 'voided' WHERE record_id = $1", [recordId]);
    const body = { answer: "current", sequence: 1, note };
    expect((await answerRefused(own, recordId, { ...body, externalId: "E-9" }))[0]).toBe(400);
    expect(await answer(own, recordId, body)).toMatchObject({ held: { state: "nothing", externalId: null } });
  });

  it("reports no correction when the answer changes neither what is sent nor held", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "update");
    // The row has seen the correction already and nothing was reported; the books keep 10.00.
    const correction = await corrected(own, recordId);
    await seeded(
      `UPDATE accounting.sync_records SET current_amount = 15, current_sequence = 1, current_correction_id = $2
        WHERE record_id = $1`,
      [recordId, correction],
    );
    await answer(own, recordId, { answer: "unchanged", attemptId, note });
    expect(types(own)).toEqual(["accounting_sync_recorded_by_hand"]);
  });
});

describe("`unchanged` once what was held before the send is out of date", () => {
  /** A1 takes the books from 10.00 to 12.00, unknown, and is answered `unchanged`; A2 sends the same. */
  async function twice(of: Company) {
    const { recordId, attemptId: first } = await unsettled(of, "update");
    await answer(of, recordId, { answer: "unchanged", attemptId: first, note });
    const second = await attempt(of, recordId, { operation: "update" });
    await seeded(
      "UPDATE accounting.sync_records SET status = 'needs_attention', failure_code = 'outcome_unknown' WHERE record_id = $1",
      [recordId],
    );
    return { recordId, first, second };
  }
  /** The correction goes back to 10.00, then A1's late `refused` flags the row. */
  async function refusedLate(of: Company, recordId: string, first: string) {
    await seeded(
      `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
         job_id, currency, previous_amount, corrected_amount, approved_by, approved_at)
       VALUES ($1, $2, $3, $4, 1, 'adjustment', $5, 'GBP', 12, 10, $6, clock_timestamp())`,
      [of.companyId, randomUUID(), randomUUID(), recordId, of.jobId, of.ceo.userId],
    );
    await lateAnswerOf(of, recordId, first, "refused", null);
    expect(await stored(recordId)).toMatchObject({ needs_check: true, check_attempt_id: first });
  }
  const restoring = (first: string) => ({ answer: "unchanged", attemptId: first, note });

  it("is not offered after a later send was answered `attempt`", async () => {
    const own = await company();
    const { recordId, first, second } = await twice(own);
    await answer(own, recordId, { answer: "attempt", attemptId: second });
    await refusedLate(own, recordId, first);
    expect(await answerRefused(own, recordId, restoring(first))).toEqual([409, "ANSWER_NOT_OFFERED"]);
    expect(await stored(recordId)).toMatchObject({ status: "needs_attention", held_amount: "12.00" });
  });

  it("is not offered after a later `current` by hand", async () => {
    const own = await company();
    const { recordId, first } = await twice(own);
    await answer(own, recordId, { answer: "current", sequence: 0, note });
    await refusedLate(own, recordId, first);
    expect(await answerRefused(own, recordId, restoring(first))).toEqual([409, "ANSWER_NOT_OFFERED"]);
    expect(await stored(recordId)).toMatchObject({ status: "needs_attention", held_amount: "12.00" });
  });

  it("is offered while what is held is from that very send", async () => {
    const own = await company();
    const { recordId, attemptId } = await unsettled(own, "update");
    await answer(own, recordId, { answer: "attempt", attemptId });
    await lateAnswerOf(own, recordId, attemptId, "refused", null);
    expect(await answer(own, recordId, restoring(attemptId))).toMatchObject({ held: { amount: "10.00" } });
  });
});

describe("the history says what is simulated", () => {
  it("of a request made and withdrawn, and of a record excluded and included", async () => {
    const own = await company();
    const recordId = await row(own);
    const requestId = randomUUID();
    await ask(own, { requestId, recordIds: [recordId] });
    await good(own.ceo, "post", `/send-requests/${requestId}/withdraw`);
    await good(own.ceo, "post", "/do-not-send", { recordIds: [recordId], reason });
    await good(own.ceo, "post", "/send-again", { recordIds: [recordId], reason });
    expect(audits(own).map((entry) => (entry.next as { simulated?: boolean }).simulated)).toEqual([true, true, true, true]);
  });
});

describe("a record under a second request", () => {
  it("is taken over, and withdrawing that request does not give it back", async () => {
    const own = await company();
    const recordId = await row(own);
    const [first, second] = [randomUUID(), randomUUID()];
    await ask(own, { requestId: first, recordIds: [recordId] });
    await ask(own, { requestId: second, recordIds: [recordId] });
    expect((await stored(recordId)).request).toBe(second);
    await good(own.ceo, "post", `/send-requests/${second}/withdraw`);
    expect((await stored(recordId)).request).toBe(second);
  });

  it("keeps the first reason of an excluded one", async () => {
    const own = await company();
    const recordId = await row(own);
    await good(own.ceo, "post", "/do-not-send", { recordIds: [recordId], reason });
    await good(own.ceo, "post", "/do-not-send", { recordIds: [recordId], reason: "Another reason entirely" });
    expect((await stored(recordId)).exclude_reason).toBe(reason);
  });
});

describe("do not send, and its undoing", () => {
  it("marks all or none, once each, and undone rows wait again with a new time", async () => {
    const own = await company();
    const ids = [await row(own), await row(own, { status: "failed" })];
    const { recordId: open } = await unsettled(own, "create");
    const flagged = await row(own, { status: "needs_attention", needs_check: true });
    const sending = await row(own);
    await attempt(own, sending, { outcome: null });
    await seeded("UPDATE accounting.sync_records SET status = 'syncing', leased_until = '2027-01-01' WHERE record_id = $1", [sending]);
    for (const [id, status, code] of [
      [open, 409, "SETTLE_FIRST"],
      [flagged, 409, "SETTLE_FIRST"],
      [sending, 409, "SENDING"],
      [await expense(own), 404, "NOT_FOUND"],
    ] as const) {
      expect(await bad(own.ceo, "post", "/do-not-send", { recordIds: [...ids, id], reason }), code).toEqual([status, code]);
    }
    expect((await stored(ids[0]!)).excluded).toBe(false);

    const marked = await good(own.ceo, "post", "/do-not-send", { recordIds: ids, reason });
    expect(marked.map((found: { accountingStatus: string }) => found.accountingStatus)).toEqual(["do_not_send", "do_not_send"]);
    await good(own.ceo, "post", "/do-not-send", { recordIds: ids, reason });
    expect(types(own)).toEqual(["accounting_sync_excluded", "accounting_sync_excluded"]);

    const before = (await stored(ids[0]!)).queued_at as Date;
    const undone = await good(own.ceo, "post", "/send-again", { recordIds: ids, reason });
    expect(undone.map((found: { accountingStatus: string }) => found.accountingStatus)).toEqual(["waiting", "retry_required"]);
    expect(((await stored(ids[0]!)).queued_at as Date) > before).toBe(true);
    await good(own.ceo, "post", "/send-again", { recordIds: ids, reason });
    expect(types(own).filter((type) => type === "accounting_sync_included")).toHaveLength(2);
    // A flagged row can be undone though not excluded: nothing to undo.
    await good(own.ceo, "post", "/send-again", { recordIds: [flagged], reason });
    expect(await bad(own.ceo, "post", "/send-again", { recordIds: [open], reason })).toEqual([409, "SETTLE_FIRST"]);
    for (const body of [{ recordIds: ids }, { recordIds: [], reason }, { reason }]) {
      expect((await bad(own.ceo, "post", "/do-not-send", body))[0]).toBe(400);
    }
  });
});

describe("who may", () => {
  it.each(["pm", "worker"] as const)("not a %s: 403 whatever is sent", async (role) => {
    const own = await company();
    const who = await user(own.companyId, role);
    for (const [method, path] of [
      ["get", "/send-requests"],
      ["post", "/send-requests"],
      ["post", "/send-requests/x/withdraw"],
      ["post", "/records/x/retry"],
      ["post", "/records/x/held"],
      ["post", "/do-not-send"],
      ["post", "/send-again"],
    ] as const) {
      expect((await bad(who, method, path, method === "get" ? undefined : { password: "1" }))[0], path).toBe(403);
    }
  });
});
