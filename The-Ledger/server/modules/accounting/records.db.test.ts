import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createExecutionContext,
  createLogger,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  signPlatformToken,
  type AuthKeys,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  toCompanyId,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { getJobContexts } from "../operational";
import { tenantModule } from "../tenant";
import { createAccountingModule } from "./index";
import { createRecordUseCases } from "./application/records";
import { differs, type Held, type SentValue } from "./domain/differs";
import { displayStatus } from "./domain/state-machine";
import { ROW_STATUSES, type RowStatus } from "./domain/record-store";
import { recordRepository } from "./infrastructure/record-repository";

// The record list, one record and the summary (Phase 6 spec §5, §6), as the API role. Rows are made with
// triggers off, in the states a sweep, a send or a person would have left them.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}
const insert = (table: string, columns: Record<string, unknown>) =>
  seeded(
    `INSERT INTO ${table} (${Object.keys(columns).join(", ")}) VALUES (${Object.keys(columns)
      .map((_, i) => `$${i + 1}`)
      .join(", ")})`,
    Object.values(columns),
  );

const reads = () => {
  const run = createUnitOfWorkRunner({ pool: pools.app });
  return createRecordUseCases({
    run: (context, work) => run.run("accounting", context, work),
    records: recordRepository,
    jobs: getJobContexts,
  });
};

const as = (companyId: string, role: "ceo" | "pm" | "worker") =>
  createExecutionContext({ companyId: toCompanyId(companyId), actor: { kind: "user", userId: randomUUID(), role } });

interface Company {
  readonly id: string;
  readonly jobId: string;
  readonly userId: string;
}

async function company(): Promise<Company> {
  const made = { id: randomUUID(), jobId: randomUUID(), userId: randomUUID() };
  await seedCompanies(pools.owner, made.id);
  await insert("operational.jobs", {
    company_id: made.id,
    job_id: made.jobId,
    client_id: randomUUID(),
    site_id: randomUUID(),
    title: "Clean",
    assigned_pm_id: made.userId,
    scheduled_date: "2026-03-01",
    created_by: made.userId,
  });
  return made;
}

async function expense(of: Company): Promise<string> {
  const recordId = randomUUID();
  await insert("financial.records", {
    company_id: of.id,
    record_id: recordId,
    record_type: "expense_entry",
    job_id: of.jobId,
    submission_id: randomUUID(),
    line_no: 0,
    worker_id: of.userId,
    submitted_by: of.userId,
    is_direct: false,
    amount: 12,
    currency: "GBP",
    approved_by: of.userId,
    approved_at: "2026-03-02T10:00:00Z",
  });
  await insert("financial.expense_entries", {
    company_id: of.id,
    record_id: recordId,
    category: "travel",
    date_incurred: "2026-03-01",
    description: "Train",
    billable_to_client: false,
  });
  return recordId;
}

const PRESENT = {
  held_state: "present",
  held_amount: "12.00",
  held_entry_date: "2026-03-01",
  held_category: "travel",
  held_sequence: 0,
  confirmed_how: "provider",
  confirmed_at: "2026-03-02T11:00:00.000001Z",
};

async function row(of: Company, over: Record<string, unknown> = {}): Promise<{ recordId: string; syncId: string }> {
  const [recordId, syncId] = [await expense(of), randomUUID()];
  await insert("accounting.sync_records", {
    company_id: of.id,
    sync_id: syncId,
    record_id: recordId,
    job_id: of.jobId,
    approved_on: "2026-03-02",
    reference: `ledger:${recordId}`,
    provider: "xero",
    current_sequence: 0,
    current_amount: "12.00",
    currency: "GBP",
    current_voided: false,
    current_entry_date: "2026-03-01",
    current_category: "travel",
    ...over,
  });
  return { recordId, syncId };
}

const excluded = (of: Company) => ({ excluded_at: "2026-03-03", excluded_by: of.userId, exclude_reason: "Entered by hand" });

describe("status and correction, in SQL as in the domain", () => {
  it("agree for every state a row can be in, and the counts add up", async () => {
    const own = await company();
    const made: { recordId: string; status: RowStatus; corrected: boolean }[] = [];
    const holdings: Record<string, unknown>[] = [
      {},
      PRESENT,
      { ...PRESENT, confirmed_how: "by_hand", confirmed_by: own.userId },
      { ...PRESENT, held_amount: "11.00" },
      { ...PRESENT, held_entry_date: "2026-02-01" },
      { ...PRESENT, held_category: "materials" },
      { ...PRESENT, held_state: "removed", held_amount: "0.00" },
    ];
    for (const status of ["pending", "syncing", "synced", "failed", "needs_attention", "not_needed"]) {
      for (const holding of holdings) {
        for (const flags of [{}, { needs_check: true }, excluded(own)]) {
          for (const voided of [false, true]) {
            const held = { held_state: "nothing", ...holding } as Record<string, unknown>;
            // The checks of the table: `synced` holds something, and a flag only where a person is needed.
            if (status === "synced" && held.held_state === "nothing") continue;
            if ("needs_check" in flags && !["syncing", "needs_attention"].includes(status)) continue;
            const { recordId } = await row(own, {
              status,
              ...holding,
              ...flags,
              current_voided: voided,
              ...(status === "syncing" ? { attempt_id: randomUUID(), leased_until: "2027-01-01" } : {}),
            });
            const current: SentValue = { voided, amount: "12.00", entryDate: "2026-03-01", category: "travel" };
            const heldValue: Held = {
              state: held.held_state as Held["state"],
              amount: (held.held_amount as string) ?? null,
              entryDate: (held.held_entry_date as string) ?? null,
              category: (held.held_category as string) ?? null,
            };
            made.push({
              recordId,
              status: displayStatus({
                status: status as "pending",
                needsCheck: "needs_check" in flags,
                excluded: "excluded_at" in flags,
                confirmedHow: (held.confirmed_how as "provider" | undefined) ?? null,
              }) as RowStatus,
              corrected: heldValue.state !== "nothing" && differs(current, heldValue),
            });
          }
        }
      }
    }

    const use = reads();
    const ceo = as(own.id, "ceo");
    const all = async (query: Record<string, unknown>) => {
      const found: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof use.list>> = await use.list(ceo, { ...query, limit: "200", ...(cursor ? { cursor } : {}) });
        found.push(...page.data.map((view) => view.recordId));
        cursor = page.pagination.nextCursor;
      } while (cursor !== null);
      return found.sort();
    };
    const wanted = (keep: (one: (typeof made)[number]) => boolean) => made.filter(keep).map((one) => one.recordId).sort();

    expect(await all({})).toEqual(wanted(() => true));
    for (const status of ROW_STATUSES) expect(await all({ status }), status).toEqual(wanted((one) => one.status === status));
    expect(await all({ correctionRequired: "true" })).toEqual(wanted((one) => one.corrected));
    expect(await all({ correctionRequired: "false" })).toEqual(wanted((one) => !one.corrected));

    const summary = await use.summary(ceo, {});
    expect(summary.counts).toEqual(
      Object.fromEntries(ROW_STATUSES.map((status) => [status, wanted((one) => one.status === status).length])),
    );
    expect(summary).toMatchObject({ correctionRequired: wanted((one) => one.corrected).length, simulated: 0 });
  });

  it("answers a zero for every status with no rows", async () => {
    const own = await company();
    expect(await reads().summary(as(own.id, "ceo"), {})).toEqual({
      counts: Object.fromEntries(ROW_STATUSES.map((status) => [status, 0])),
      correctionRequired: 0,
      simulated: 0,
    });
  });
});

describe("the list", () => {
  it("is newest first in pages, microseconds apart, and filters by job and provider", async () => {
    const own = await company();
    const ids: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      ids.unshift((await row(own, { created_at: `2026-03-02T10:00:00.00000${i}Z` })).recordId);
    }
    const use = reads();
    const ceo = as(own.id, "ceo");
    const first = await use.list(ceo, { limit: "2" });
    const second = await use.list(ceo, { limit: "2", cursor: first.pagination.nextCursor! });
    expect([...first.data, ...second.data].map((view) => view.recordId)).toEqual(ids);
    expect(second.pagination).toMatchObject({ hasMore: false, nextCursor: null });
    expect((await use.list(ceo, { jobId: randomUUID() })).data).toEqual([]);
    expect((await use.list(ceo, { jobId: own.jobId, provider: "xero" })).data).toHaveLength(3);
    expect((await use.list(ceo, { provider: "zoho" })).data).toEqual([]);
  });

  it("says the job's title, that the provider is off, and nothing of another company", async () => {
    const [own, other] = [await company(), await company()];
    await row(own);
    await row(other);
    const use = reads();
    const found = (await use.list(as(own.id, "ceo"), {})).data;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ jobTitle: "Clean", accountingStatus: "waiting", blocked: "provider_off" });
    await insert("accounting.providers", { company_id: own.id, provider: "xero", enabled: true, changed_by: own.userId });
    expect((await use.list(as(own.id, "ceo"), {})).data[0]!.blocked).toBeNull();
  });

  it.each([
    [{ status: "not_queued" }],
    [{ status: "nope" }],
    [{ provider: "sage" }],
    [{ jobId: "x" }],
    [{ correctionRequired: "yes" }],
    [{ limit: "201" }],
    [{ other: "1" }],
    [{ cursor: Buffer.from('{"at":"2026-13-01T00:00:00.000000Z","id":"x"}').toString("base64url") }],
    [{ cursor: Buffer.from('{"at":"2026-02-31T00:00:00.000000Z","id":"11111111-1111-4111-8111-111111111111"}').toString("base64url") }],
  ])("refuses %o", async (query) => {
    await expect(reads().list(as(randomUUID(), "ceo"), query)).rejects.toMatchObject({ status: 400 });
  });
});

describe("one record", () => {
  it("has its attempts, newest first, and the unsettled one named", async () => {
    const own = await company();
    const [first, second] = [randomUUID(), randomUUID()];
    const made = await row(own, {
      status: "needs_attention",
      failure_code: "outcome_unknown",
      attempt_id: second,
      ...PRESENT,
      external_id: "X1",
      provider: "simulated",
    });
    for (const [attemptId, attemptNo, outcome] of [[first, 1, "accepted"], [second, 2, "unknown"]] as const) {
      await insert("accounting.sync_attempts", {
        company_id: own.id,
        attempt_id: attemptId,
        sync_id: made.syncId,
        attempt_no: attemptNo,
        provider: "simulated",
        reference: `ledger:${made.recordId}`,
        operation: attemptNo === 1 ? "create" : "update",
        send_key: randomUUID(),
        amount: "12.00",
        currency: "GBP",
        entry_date: "2026-03-01",
        category: "travel",
        job_id: own.jobId,
        sequence: 0,
        follows_correction: false,
        simulated: true,
        prior: "{}",
        called_at: "2026-03-02T10:30:00Z",
        outcome,
      });
    }
    const use = reads();
    const ceo = as(own.id, "ceo");
    const found = await use.one(ceo, made.recordId, { limit: "1" });
    expect(found).toMatchObject({
      accountingStatus: "needs_attention",
      simulated: true,
      unsettledAttemptId: second,
      held: { state: "present", externalId: "X1", how: "provider", confirmedAt: "2026-03-02T11:00:00.000001Z" },
    });
    expect(found.attempts.data.map((attempt) => attempt.attemptId)).toEqual([second]);
    const next = await use.one(ceo, made.recordId, { limit: "1", cursor: found.attempts.pagination.nextCursor! });
    expect(next.attempts.data.map((attempt) => attempt.attemptId)).toEqual([first]);
    expect(next.attempts.pagination.hasMore).toBe(false);
  });

  it("is `not_queued` without a row, from what Financial says", async () => {
    const own = await company();
    const recordId = await expense(own);
    expect(await reads().one(as(own.id, "ceo"), recordId, {})).toMatchObject({
      accountingStatus: "not_queued",
      provider: null,
      jobTitle: "Clean",
      current: { amount: "12.00", entryDate: "2026-03-01", sequence: 0 },
      held: { state: "nothing" },
      attempts: { data: [] },
    });
  });

  it("is not found for another company's, an unknown or a malformed id", async () => {
    const [own, other] = [await company(), await company()];
    const theirs = await row(other);
    const unqueued = await expense(other);
    for (const id of [theirs.recordId, unqueued, randomUUID(), "x"]) {
      await expect(reads().one(as(own.id, "ceo"), id, {}), id).rejects.toMatchObject({ status: 404 });
    }
  });
});

describe("who may read", () => {
  it.each(["pm", "worker"] as const)("not a %s, whatever is asked", async (role) => {
    const context = as(randomUUID(), role);
    const use = reads();
    for (const call of [use.list(context, { nonsense: "1" }), use.one(context, "x", {}), use.summary(context, {})]) {
      await expect(call).rejects.toMatchObject({ status: 403 });
    }
  });
});

describe("through the routes", () => {
  let app: ReturnType<typeof createApiApp>;
  let auth: AuthKeys;
  beforeAll(async () => {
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
    app = createApiApp({
      config,
      logger,
      db: pools.app,
      auth,
      registries: buildRegistries({
        modules: [createIdentityModule(), tenantModule, createAccountingModule()],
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
  });

  async function get(companyId: string, role: "ceo" | "pm", path: string) {
    const [userId, sid] = [randomUUID(), randomUUID()];
    await seeded(
      `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
       VALUES ($1, $2, 'Ada', 'active', now())`,
      [companyId, userId],
    );
    await seeded("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
    await seeded(
      `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
       SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
      [sid, companyId, userId],
    );
    const token = await signPlatformToken(
      { sub: userId, company_id: companyId, role, email: "x@example.invalid", sid },
      auth.platform,
    );
    return supertest(app).get(`/api/v1/accounting${path}`).set("Authorization", `Bearer ${token}`);
  }

  it("answers the CEO the list, a record and the summary in their shapes, and the PM none of them", async () => {
    const own = await company();
    const made = await row(own, { ...PRESENT, status: "synced" });
    const list = await get(own.id, "ceo", "/records?limit=1&status=sent");
    expect([list.status, list.body.error]).toEqual([200, undefined]);
    expect(list.body.data).toMatchObject([{ recordId: made.recordId, accountingStatus: "sent" }]);
    expect(list.body.pagination).toEqual({ nextCursor: null, hasMore: false, limit: 1 });
    const one = await get(own.id, "ceo", `/records/${made.recordId}`);
    expect([one.status, one.body.data?.attempts?.data]).toEqual([200, []]);
    const summary = await get(own.id, "ceo", "/summary");
    expect([summary.status, summary.body.data?.counts.sent]).toEqual([200, 1]);
    for (const path of ["/records", `/records/${made.recordId}`, "/summary?x=1"]) {
      expect((await get(own.id, "pm", path)).status, path).toBe(403);
    }
  });
});
