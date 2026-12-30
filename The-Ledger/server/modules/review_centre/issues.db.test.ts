import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  buildTypeCatalogue,
  createApiApp,
  createExecutionContext,
  createLogger,
  createTestPools,
  createUnitOfWorkRunner,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  toCompanyId,
  type AuthKeys,
  type ExecutionContext,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { createIdentityModule, getDisplayNames, getUserContexts, listActiveUsers } from "../identity";
import {
  getJobContext,
  getJobContexts,
  getLastRemoval,
  getLimitLiftedAt,
  getShiftRecord,
  isJobManager,
  listManagedJobIds,
  lockJobForSubmission,
  operationalModule,
  wasEverAssigned,
} from "../operational";
import { tenantModule } from "../tenant";
import { createIssueService } from "./application/issue-service";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { noCatalogue } from "./catalogue-fixture.test";
import { createReviewCentreModule } from "./index";
import { expenseRepository } from "./infrastructure/expense-repository";
import { fileRepository } from "./infrastructure/file-repository";
import { intakeRepository } from "./infrastructure/intake-repository";
import { reviewFactsRepository } from "./infrastructure/review-facts-repository";
import { reviewRepository } from "./infrastructure/review-repository";
import { warningRepository } from "./infrastructure/warning-repository";
import { workerTimeRepository } from "./infrastructure/worker-time-repository";
import { issueRepository } from "./infrastructure/issue-repository";
import { limitNoticeRepository } from "./infrastructure/limit-notice-repository";
import { mineRepository } from "./infrastructure/mine-repository";
import { reportRepository } from "./infrastructure/report-repository";

// UC4-10 to 13 and Q4-05 against the database, as ledger_app: the use cases with a stand-in for the
// user-authority port, and the routes through the real application. Rows are seeded by the owner and
// walked to their state through the changes the table's trigger allows.

let pools: TestPools;
let service: ReturnType<typeof createIssueService>;
let app: ReturnType<typeof createApiApp>;
let auth: AuthKeys;
/** What the commands asked of the user-authority port, and what it answers. */
const asked: (readonly string[])[] = [];
let authority: () => Promise<void> = async () => {};
let auditFails = false;
/** What the commands gave the audit log and the outbox. The gate reads the stored rows. */
const appended: Parameters<UnitOfWork["audit"]["append"]>[0][] = [];
const recorded: Parameters<UnitOfWork["events"]["record"]>[0][] = [];

beforeAll(async () => {
  pools = createTestPools();
  const runner = createUnitOfWorkRunner({
    pool: pools.app,
    auditCatalogue: buildTypeCatalogue("audit entry type", [
      { module: "review_centre", types: Object.values(AUDIT_CATALOGUE) },
    ]),
    eventCatalogue: buildTypeCatalogue("event type", [{ module: "review_centre", types: Object.values(EVENT_CATALOGUE) }]),
  });
  const run = runner.forModule("review_centre");
  service = createIssueService({
    run: (context, work) =>
      run(context, (uow) => {
        const append = uow.audit.append.bind(uow.audit);
        const record = uow.events.record.bind(uow.events);
        // Replaced on the unit itself: the authority port knows a unit by identity.
        Object.assign(uow.audit, {
          append: (entry: Parameters<typeof append>[0]) => {
            if (auditFails) return Promise.reject(new Error("the audit log is down"));
            appended.push(entry);
            return append(entry);
          },
        });
        Object.assign(uow.events, {
          record: (event: Parameters<typeof record>[0]) => (recorded.push(event), record(event)),
        });
        return work(uow);
      }),
    authority: {
      check: () => Promise.reject(new Error("The use cases of a route do not ask this")),
      lockAndConfirm: async (_uow, roles) => {
        asked.push(roles);
        await authority();
      },
    },
    users: { getDisplayNames, getUserContexts, listActiveUsers },
    usageCatalogue: noCatalogue,
    issues: issueRepository,
    reviews: reviewRepository,
    reviewFacts: reviewFactsRepository,
    warnings: warningRepository,
    files: fileRepository,
    jobs: {
      getJobContexts,
      isJobManager,
      listManagedJobIds,
      lockJobForSubmission,
      getJobContext,
      getShiftRecord,
      wasEverAssigned,
      getLastRemoval,
      getLimitLiftedAt,
    },
    intake: intakeRepository,
    reports: reportRepository,
    expenses: expenseRepository,
    notices: limitNoticeRepository,
    mine: mineRepository,
    workerTime: workerTimeRepository,
  });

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
  const logger = createLogger({ service: "api", level: "error" });
  const registries = buildRegistries({
    modules: [createIdentityModule({ provideCeoReentry: true }), tenantModule, operationalModule, createReviewCentreModule({ usageCatalogue: noCatalogue, requireApprovalEffects: false })],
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

async function rows<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

async function add(table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  await rows(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

type Role = "ceo" | "pm" | "worker";

/** A company with a CEO, two PMs, a job of the first, and a worker who reports. */
async function world() {
  const [companyId, clientId, siteId] = [randomUUID(), randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, companyId);
  const person = async (role: Role, name: string) => {
    const userId = randomUUID();
    await add("identity.users", {
      company_id: companyId, user_id: userId, display_name: name, status: "active", activated_at: new Date(),
    });
    await add("identity.user_roles", { company_id: companyId, user_id: userId, role });
    return { userId, role };
  };
  const [ceo, pm, otherPm, worker] = [
    await person("ceo", "Cleo"),
    await person("pm", "Pat"),
    await person("pm", "Quin"),
    await person("worker", "Wren"),
  ];
  await add("operational.clients", { company_id: companyId, client_id: clientId, name: "A", created_by: ceo.userId });
  await add("operational.sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: ceo.userId,
  });
  const job = async (managerId: string = pm.userId) => {
    const jobId = randomUUID();
    await add("operational.jobs", {
      company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
      assigned_pm_id: managerId, scheduled_date: "2026-03-01", created_by: ceo.userId,
    });
    return jobId;
  };
  return { companyId, siteId, ceo, pm, otherPm, worker, job, jobId: await job() };
}

type World = Awaited<ReturnType<typeof world>>;

const move = (jobId: string, change: string, ...values: string[]) =>
  rows(`UPDATE operational.jobs SET ${change} WHERE job_id = $1`, [jobId, ...values]);

/** One step at a time: the table's trigger allows no other. */
async function closeJob(jobId: string, by: string): Promise<void> {
  await move(jobId, "status = 'scheduled'");
  await move(jobId, "status = 'active'");
  await move(jobId, "status = 'pending_closure', completed_at = now()");
  await move(jobId, "status = 'closed', closed_at = now(), closed_by = $2", by);
}
type Person = World["ceo"] | World["pm"] | World["worker"];

const as = (w: World, p: Person): ExecutionContext =>
  createExecutionContext({ companyId: toCompanyId(w.companyId), actor: { kind: "user", userId: p.userId, role: p.role } });

type State = "open" | "acknowledged" | "in_progress" | "resolved" | "resolvedDirect" | "closed" | "closedUnopened";
const WALK: Record<State, readonly string[]> = {
  open: [],
  acknowledged: ["acknowledged"],
  in_progress: ["acknowledged", "in_progress"],
  resolved: ["acknowledged", "in_progress", "resolved"],
  resolvedDirect: ["acknowledged", "resolved"],
  closed: ["acknowledged", "in_progress", "resolved", "closed"],
  closedUnopened: ["closed"],
};
const REASON = "A duplicate report";

interface Seed {
  readonly jobId?: string;
  readonly daysAgo?: number;
  readonly severity?: string;
  readonly reportedBy?: string;
  readonly createdAt?: string;
}

async function seeded(w: World, state: State = "open", seed: Seed = {}): Promise<string> {
  const issueId = randomUUID();
  await add("review.issue_logs", {
    company_id: w.companyId, issue_id: issueId, job_id: seed.jobId ?? w.jobId, site_id: w.siteId,
    reported_by: seed.reportedBy ?? w.worker.userId, issue_type: "access", severity: seed.severity ?? "operational",
    title: "Gate", description: "Locked",
    ...(seed.createdAt === undefined ? {} : { created_at: seed.createdAt }),
  });
  for (const step of WALK[state]) {
    const reason = state === "closedUnopened" ? `, close_reason = '${REASON}'` : "";
    await rows(
      `UPDATE review.issue_logs SET status = '${step}', ${step}_at = now() - make_interval(hours => $3), ${step}_by = $2${reason}
        WHERE issue_id = $1`,
      [issueId, w.ceo.userId, (seed.daysAgo ?? 0) * 24],
    );
  }
  return issueId;
}

const stored = async (issueId: string) =>
  (await rows<Record<string, unknown>>("SELECT * FROM review.issue_logs WHERE issue_id = $1", [issueId]))[0]!;
const entries = (issueId: string) =>
  appended
    .filter((entry) => entry.sourceObjectId === issueId)
    .map(({ sourceObjectId: _id, ...entry }) => entry);
const events = (issueId: string) =>
  recorded
    .filter((event) => event.sourceObjectId === issueId)
    .map(({ eventType, sourceObjectType, jobId, payload }) => ({ eventType, sourceObjectType, jobId, payload }));

/** "ok", or the refusal's code, or the field of a refused value. */
async function outcome(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (error) {
    const e = error as { code?: string; field?: string; name: string };
    return e.field ?? e.code ?? e.name;
  }
}

/** Nothing about the issue changed, and nothing was recorded. */
async function unchanged(issueId: string, work: () => Promise<unknown>): Promise<void> {
  const read = async () => [await stored(issueId), entries(issueId), events(issueId)];
  const before = await read();
  await work();
  expect(await read()).toEqual(before);
}

type Command = "acknowledge" | "start" | "resolve" | "close";
const run = (w: World, p: Person, command: Command, issueId: string, body?: unknown) =>
  service[command](as(w, p), issueId, body);

const TO = { acknowledge: "acknowledged", start: "in_progress", resolve: "resolved", close: "closed" } as const;
const EVENTS = {
  acknowledged: "IssueAcknowledged",
  in_progress: "IssueInProgress",
  resolved: "IssueResolved",
  closed: "IssueClosed",
} as const;

/** The command changes the issue, stamps it, and records its entries and its event. */
async function does(w: World, p: Person, state: State, command: Command, body?: { reason?: string }): Promise<void> {
  const issueId = await seeded(w, state);
  const before = (await stored(issueId)).status;
  const to = TO[command];
  const answer = await run(w, p, command, issueId, body);
  expect(answer.status).toBe(to);
  const stamp = to === "in_progress" ? "inProgress" : to;
  expect(answer[`${stamp}At`]).toBeInstanceOf(Date);
  expect(answer[`${stamp}By`]).toMatchObject({ userId: p.userId, archived: false });
  expect((await stored(issueId))[`${to}_by`]).toBe(p.userId);

  const reason = body?.reason;
  const entry = (entryType: string) => ({
    entryType,
    previousValue: { status: before },
    newValue: reason === undefined ? { status: to } : { status: to, reason },
    sourceObjectType: "Issue",
    jobId: w.jobId,
    siteId: w.siteId,
    externalReference: w.jobId,
  });
  expect(entries(issueId)).toEqual(
    reason === undefined ? [entry(`issue_${to}`)] : [entry("issue_closed"), entry("issue_ceo_closed")],
  );
  expect(events(issueId)).toEqual([
    {
      eventType: EVENTS[to],
      sourceObjectType: "Issue",
      jobId: w.jobId,
      payload: { issueId, jobId: w.jobId, siteId: w.siteId, reporterId: w.worker.userId, severity: "operational" },
    },
  ]);
}

describe("each state and command", () => {
  type Outcome = "does" | "same" | "refused";
  const TABLE: Record<Exclude<Command, "close">, Record<State, Outcome>> = {
    acknowledge: {
      open: "does", acknowledged: "same", in_progress: "same", resolved: "same", resolvedDirect: "same", closed: "same",
      closedUnopened: "refused",
    },
    start: {
      open: "refused", acknowledged: "does", in_progress: "same", resolved: "same", resolvedDirect: "refused",
      closed: "same", closedUnopened: "refused",
    },
    resolve: {
      open: "refused", acknowledged: "does", in_progress: "does", resolved: "same", resolvedDirect: "same",
      closed: "same", closedUnopened: "refused",
    },
  };

  it.each(["acknowledge", "start", "resolve"] as const)("%s, by the CEO and the job's PM", async (command) => {
    const w = await world();
    for (const [state, expected] of Object.entries(TABLE[command]) as [State, Outcome][]) {
      if (expected === "does") {
        await does(w, w.ceo, state, command);
        await does(w, w.pm, state, command);
        continue;
      }
      const issueId = await seeded(w, state);
      await unchanged(issueId, async () => {
        expect.soft(await outcome(run(w, w.pm, command, issueId)), state).toBe(
          expected === "same" ? "ok" : "INVALID_TRANSITION",
        );
      });
    }
    expect(asked.at(-1)).toEqual(["ceo", "pm"]);
  });

  it("closes a resolved issue with no reason, and stores a resolution note", async () => {
    const w = await world();
    for (const p of [w.ceo, w.pm]) {
      await does(w, p, "resolved", "close");
      await does(w, p, "resolvedDirect", "close", {});
    }
    const issueId = await seeded(w, "acknowledged");
    expect(await outcome(run(w, w.pm, "resolve", issueId, { resolutionNote: "x".repeat(2001) }))).toBe("resolutionNote");
    expect((await run(w, w.pm, "resolve", issueId, { resolutionNote: "  Fixed it " })).resolutionNote).toBe("Fixed it");
    await unchanged(issueId, async () => {
      expect(await outcome(run(w, w.ceo, "close", issueId, { reason: REASON }))).toBe("reason");
    });
    await run(w, w.ceo, "close", issueId);
    expect(await stored(issueId)).toMatchObject({ resolution_note: "Fixed it", close_reason: null });
    const blank = await seeded(w, "in_progress");
    expect((await run(w, w.pm, "resolve", blank, { resolutionNote: "  " })).resolutionNote).toBeNull();
  });

  it("closes an unresolved issue for the CEO with a reason only, and not from in progress", async () => {
    const w = await world();
    for (const state of ["open", "acknowledged"] as const) {
      const issueId = await seeded(w, state);
      await unchanged(issueId, async () => {
        for (const body of [undefined, { reason: REASON }]) {
          expect.soft(await outcome(run(w, w.pm, "close", issueId, body))).toBe("FORBIDDEN");
        }
        expect.soft(await outcome(run(w, w.ceo, "close", issueId))).toBe("REASON_REQUIRED");
        expect.soft(await outcome(run(w, w.ceo, "close", issueId, { reason: "too short" }))).toBe("reason");
      });
      await does(w, w.ceo, state, "close", { reason: REASON });
    }
    const busy = await seeded(w, "in_progress");
    await unchanged(busy, async () => {
      expect.soft(await outcome(run(w, w.ceo, "close", busy, { reason: REASON }))).toBe("INVALID_TRANSITION");
    });
    for (const state of ["closed", "closedUnopened"] as const) {
      const issueId = await seeded(w, state);
      await unchanged(issueId, async () => {
        expect.soft((await run(w, w.pm, "close", issueId)).status).toBe("closed");
      });
    }
  });

  it("reads a resolution older than 7 days as closed, and writes nothing", async () => {
    const w = await world();
    const young = await seeded(w, "resolvedDirect", { daysAgo: 6 });
    expect((await service.get(as(w, w.pm), young)).status).toBe("resolved");
    expect((await run(w, w.pm, "close", young)).status).toBe("closed");
    expect((await stored(young)).status).toBe("closed");
    const old = await seeded(w, "resolved", { daysAgo: 8 });
    await unchanged(old, async () => {
      expect((await service.get(as(w, w.pm), old)).status).toBe("closed");
      expect((await run(w, w.pm, "close", old)).status).toBe("closed");
    });
  });
});

describe("the job", () => {
  it.each(["closed", "cancelled"] as const)("changes no issue once it is %s, and still answers a set stamp", async (status) => {
    const w = await world();
    const [open, acknowledged, resolved] = [
      await seeded(w, "open"),
      await seeded(w, "acknowledged"),
      await seeded(w, "resolvedDirect"),
    ];
    if (status === "closed") await closeJob(w.jobId, w.ceo.userId);
    else await move(w.jobId, "status = 'cancelled', cancelled_at = now(), cancelled_by = $2", w.ceo.userId);
    for (const [command, issueId, body] of [
      ["acknowledge", open, undefined],
      // The job is asked about before the state: an open issue cannot be started anyway.
      ["start", open, undefined],
      ["close", open, { reason: REASON }],
      ["start", acknowledged, undefined],
      ["resolve", acknowledged, undefined],
      ["close", resolved, undefined],
    ] as const) {
      await unchanged(issueId, async () => {
        expect.soft(await outcome(run(w, w.ceo, command, issueId, body)), command).toBe("JOB_NOT_OPEN");
      });
    }
    expect((await run(w, w.pm, "acknowledge", acknowledged)).status).toBe("acknowledged");
    // Scope is asked about before the stamp already set.
    expect(await outcome(run(w, w.otherPm, "acknowledge", acknowledged))).toBe("NOT_FOUND");
  });

  it("stays in its manager's list once finished", async () => {
    const w = await world();
    const issueId = await seeded(w);
    await closeJob(w.jobId, w.ceo.userId);
    expect((await service.list(as(w, w.pm), {})).data.map((view) => view.issueId)).toEqual([issueId]);
  });

  it("has its manager read under its lock: a PM replaced while the command waits is refused", async () => {
    const w = await world();
    const issueId = await seeded(w);
    let answer: Promise<string> | undefined;
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE", [w.jobId]);
      answer = outcome(run(w, w.pm, "acknowledge", issueId));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await client.query("UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1", [w.jobId, w.otherPm.userId]);
    });
    expect(await answer).toBe("NOT_FOUND");
    expect((await stored(issueId)).status).toBe("open");
  });

  it("is read under its lock: a cancellation committed while the command waits is seen", async () => {
    const w = await world();
    const issueId = await seeded(w);
    let answer: Promise<string> | undefined;
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE", [w.jobId]);
      answer = outcome(run(w, w.ceo, "acknowledge", issueId));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await client.query(
        "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE job_id = $1",
        [w.jobId, w.ceo.userId],
      );
    });
    expect(await answer).toBe("JOB_NOT_OPEN");
    expect((await stored(issueId)).status).toBe("open");
  });

  it("answers the second of two acknowledgements with the first's stamp", async () => {
    const w = await world();
    const issueId = await seeded(w);
    let answers: Promise<Awaited<ReturnType<typeof run>>[]> | undefined;
    // Both wait for the issue's row, so they overlap.
    await pools.owner.inTransaction(async (client) => {
      await client.query("SELECT 1 FROM review.issue_logs WHERE issue_id = $1 FOR NO KEY UPDATE", [issueId]);
      answers = Promise.all([run(w, w.ceo, "acknowledge", issueId), run(w, w.pm, "acknowledge", issueId)]);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    const [first, second] = await answers!;
    expect(second!.acknowledgedBy).toEqual(first!.acknowledgedBy);
    expect(entries(issueId)).toHaveLength(1);
  });
});

describe("who may", () => {
  it("is 404 for another job's PM and another company, 403 for a worker or an unconfirmed account", async () => {
    const w = await world();
    const other = await world();
    const issueId = await seeded(w);
    await unchanged(issueId, async () => {
      for (const command of ["acknowledge", "start", "resolve", "close"] as const) {
        expect.soft(await outcome(run(w, w.otherPm, command, issueId)), command).toBe("NOT_FOUND");
        expect.soft(await outcome(run(other, other.ceo, command, issueId)), command).toBe("NOT_FOUND");
        expect.soft(await outcome(run(w, w.worker, command, issueId)), command).toBe("FORBIDDEN");
      }
      expect.soft(await outcome(service.get(as(w, w.otherPm), issueId))).toBe("NOT_FOUND");
      expect.soft(await outcome(service.get(as(other, other.ceo), issueId))).toBe("NOT_FOUND");
      expect.soft(await outcome(service.get(as(w, w.worker), issueId))).toBe("FORBIDDEN");
      expect.soft(await outcome(service.list(as(w, w.worker), {}))).toBe("FORBIDDEN");
      authority = () => Promise.reject(Object.assign(new Error("refused"), { code: "UNCONFIRMED" }));
      try {
        expect.soft(await outcome(run(w, w.ceo, "acknowledge", issueId))).toBe("UNCONFIRMED");
      } finally {
        authority = async () => {};
      }
    });
  });

  it("lists by scope and filter, newest first, a page at a time", async () => {
    const w = await world();
    const theirs = await w.job(w.otherPm.userId);
    const at = (minute: number) => `2026-03-02T08:0${minute}:00.000001Z`;
    const first = await seeded(w, "open", { createdAt: at(1), severity: "critical" });
    const young = await seeded(w, "resolved", { createdAt: at(2), daysAgo: 6 });
    const old = await seeded(w, "resolved", { createdAt: at(3), daysAgo: 8 });
    const shut = await seeded(w, "closed", { createdAt: at(4), reportedBy: w.pm.userId });
    const elsewhere = await seeded(w, "open", { createdAt: at(5), jobId: theirs });
    const ids = async (p: Person, query: Record<string, unknown> = {}) =>
      (await service.list(as(w, p), query)).data.map((view) => view.issueId);

    expect(await ids(w.ceo)).toEqual([elsewhere, shut, old, young, first]);
    expect(await ids(w.pm)).toEqual([shut, old, young, first]);
    expect(await ids(w.otherPm)).toEqual([elsewhere]);
    expect(await ids(w.pm, { jobId: theirs })).toEqual([]);
    expect(await ids(w.ceo, { jobId: theirs })).toEqual([elsewhere]);
    expect(await ids(w.ceo, { status: "closed" })).toEqual([shut, old]);
    expect(await ids(w.ceo, { status: "resolved" })).toEqual([young]);
    expect(await ids(w.ceo, { status: "open", severity: "critical" })).toEqual([first]);
    expect(await ids(w.ceo, { reporterId: w.pm.userId })).toEqual([shut]);
    expect(await outcome(service.list(as(w, w.ceo), { status: "new" }))).toBe("issueStatus");
    expect(await outcome(service.list(as(w, w.ceo), { nothing: "x" }))).toBe("VALIDATION_ERROR");

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.list(as(w, w.ceo), { limit: "2", ...(cursor === undefined ? {} : { cursor }) });
      seen.push(...page.data.map((view) => view.issueId));
      cursor = page.pagination.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual([elsewhere, shut, old, young, first]);
  });

  it("pages through issues of one time and of one millisecond", async () => {
    const w = await world();
    const same = "2026-03-02T08:06:00.000001Z";
    const twins = [await seeded(w, "open", { createdAt: same }), await seeded(w, "open", { createdAt: same })];
    const later = await seeded(w, "open", { createdAt: "2026-03-02T08:06:00.000002Z" });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.list(as(w, w.ceo), { limit: "1", ...(cursor === undefined ? {} : { cursor }) });
      seen.push(...page.data.map((view) => view.issueId));
      cursor = page.pagination.nextCursor ?? undefined;
    } while (cursor !== undefined && seen.length < 4);
    expect(seen).toEqual([later, ...twins.sort().reverse()]);
  });

  it("shows the photos, the flags, the reporter and the expenses the viewer may see", async () => {
    const w = await world();
    const theirs = await w.job(w.otherPm.userId);
    const [issueId, fileId] = [randomUUID(), randomUUID()];
    // Photos are declared with their issue, in one transaction.
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title,
           description, assignment_removed_at) VALUES ($1, $2, $3, $4, $5, 'access', 'safety', 'Gate', 'Locked', now())`,
        [w.companyId, issueId, w.jobId, w.siteId, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, issue_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'issue_photo', 1, 'image/jpeg', 100, $4)`,
        [w.companyId, fileId, issueId, w.worker.userId],
      );
    });
    const expense = async (jobId: string) => {
      const submissionId = randomUUID();
      await pools.owner.inTransaction(async (client) => {
        await client.query(
          `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo)
           VALUES ($1, $2, 'expense', $3, $4, false)`,
          [w.companyId, submissionId, jobId, w.worker.userId],
        );
        await client.query(
          `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description,
             source_issue_id) VALUES ($1, $2, '12.50', 'travel', '2026-03-02', 'Bus', $3)`,
          [w.companyId, submissionId, issueId],
        );
      });
      return submissionId;
    };
    const [here, there] = [await expense(w.jobId), await expense(theirs)];
    await rows("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [w.worker.userId]);

    const seen = await service.get(as(w, w.pm), issueId);
    expect(seen).toMatchObject({
      job: { jobId: w.jobId, title: "Clean" },
      siteId: w.siteId,
      reporter: { userId: w.worker.userId, displayName: "Wren", archived: true },
      status: "open",
      acknowledgedBy: null,
      photos: [{ fileId, purpose: "issue_photo", position: 1, contentType: "image/jpeg", byteSize: 100, arrived: false }],
      flags: [{ code: "files_missing" }, { code: "assignment_ended" }],
    });
    expect(seen.expenseSubmissionIds).toEqual([here]);
    expect((await service.get(as(w, w.ceo), issueId)).expenseSubmissionIds).toEqual([here, there].sort());
    expect((await service.get(as(w, w.ceo), await seeded(w))).flags).toEqual([]);
  });
});

describe("a command", () => {
  it("leaves the issue as it was when its audit entry cannot be written", async () => {
    const w = await world();
    const issueId = await seeded(w);
    await unchanged(issueId, async () => {
      auditFails = true;
      try {
        await expect(run(w, w.pm, "acknowledge", issueId)).rejects.toThrow("the audit log is down");
      } finally {
        auditFails = false;
      }
    });
  });
});

describe("the routes", () => {
  async function call(w: World, who: Person, method: "get" | "post", path: string, body?: object) {
    const sid = randomUUID();
    await rows(
      `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
       SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
      [sid, w.companyId, who.userId],
    );
    const token = await signPlatformToken(
      { sub: who.userId, company_id: w.companyId, role: who.role, email: "x@example.invalid", sid },
      auth.platform,
    );
    const request = supertest(app)[method](`/api/v1/review-centre${path}`).set("Authorization", `Bearer ${token}`);
    return body === undefined ? request : request.send(body);
  }

  it("serves the four commands and the two reads, each answer passing its schema", async () => {
    const w = await world();
    const issueId = await seeded(w);
    for (const [command, body] of [["acknowledge"], ["start"], ["resolve", { resolutionNote: "Fixed" }], ["close"]] as const) {
      const res = await call(w, w.pm, "post", `/issues/${issueId}/${command}`, body);
      expect([command, res.status, res.body.data?.issueId]).toEqual([command, 200, issueId]);
    }
    const one = await call(w, w.ceo, "get", `/issues/${issueId}`);
    expect(one.body.data).toMatchObject({
      status: "closed",
      resolutionNote: "Fixed",
      closedBy: { userId: w.pm.userId, displayName: "Pat", archived: false },
      createdAt: expect.stringMatching(/Z$/),
    });
    const list = await call(w, w.ceo, "get", `/issues?jobId=${w.jobId}&limit=1`);
    expect(list.body.data.map((i: { issueId: string }) => i.issueId)).toEqual([issueId]);
    expect(list.body.pagination).toEqual({ nextCursor: null, hasMore: false, limit: 1 });
  });

  it("refuses the role before the path, then bad input, and names the refusal", async () => {
    const w = await world();
    const issueId = await seeded(w);
    const answers = async (who: Person, method: "get" | "post", path: string, body?: object) => {
      const res = await call(w, who, method, path, body);
      return [res.status, res.body.error?.code];
    };
    expect(await answers(w.worker, "post", "/issues/nonsense/acknowledge")).toEqual([403, "FORBIDDEN"]);
    expect(await answers(w.worker, "get", "/issues")).toEqual([403, "FORBIDDEN"]);
    for (const [method, path, body] of [
      ["post", "/issues/nonsense/acknowledge", undefined],
      ["post", `/issues/${issueId}/acknowledge`, { reason: "x" }],
      ["post", `/issues/${issueId}/resolve`, { resolutionNote: 1 }],
      ["post", `/issues/${issueId}/resolve`, { resolutionNote: "x".repeat(2001) }],
      ["post", `/issues/${issueId}/close`, { reason: "short" }],
      ["get", `/issues/${issueId}?x=1`, undefined],
      ["get", "/issues?status=new", undefined],
      ["get", "/issues?cursor=!!", undefined],
    ] as const) {
      expect.soft(await answers(w.ceo, method, path, body), path).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect(await answers(w.ceo, "post", `/issues/${issueId}/start`)).toEqual([422, "INVALID_TRANSITION"]);
    expect(await answers(w.otherPm, "get", `/issues/${issueId}`)).toEqual([404, "NOT_FOUND"]);
    expect((await stored(issueId)).status).toBe("open");
  });
});
