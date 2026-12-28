import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestPools, readTestDatabaseInputs, type TestPools } from "../platform/testing/index";
import { statementsDuring, type SendingStatement } from "./tenant-statement-spy";

// The command line of the platform administrator (Phase 1 spec §5.4): arguments, exit codes and
// what is printed. Every expected code and message is written out here as the specification has it.

const MARK = "ZQX-leak-7";

let pools: TestPools;
let appUrl: string;
let workerUrl: string;
let ownerUrl: string;
let workDir: string;

beforeAll(() => {
  const inputs = readTestDatabaseInputs();
  appUrl = inputs.appTestUrl!;
  workerUrl = inputs.workerTestUrl!;
  ownerUrl = inputs.migrationTestUrl!;
  pools = createTestPools();
  workDir = mkdtempSync(path.join(os.tmpdir(), "tenant-cli-"));
});
afterAll(async () => {
  await pools.end();
  rmSync(workDir, { recursive: true, force: true });
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

interface Result {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The JSON lines of stderr that have an `outcome`; the logger's lines do not. */
  readonly lines: Record<string, unknown>[];
  readonly out: Record<string, unknown> | undefined;
}

const parsed = (text: string) =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

function result(code: number, stdout: string, stderr: string): Result {
  const out = parsed(stdout);
  expect(out.length).toBeLessThanOrEqual(1);
  return { code, stdout, stderr, lines: parsed(stderr).filter((line) => "outcome" in line), out: out[0] };
}

/** The first CEO's name, address and address again, one line each. */
const ceoLines = (name: string, email: string, again = email) => `${name}\n${email}\n${again}\n`;
const newAddress = () => `ceo-${randomUUID()}@example.test`;

/**
 * `provision` reads the first CEO from `input`, a new address each time unless given (null: no
 * standard input). Most tests make a further company, so the test setting is on unless `env` empties it.
 */
async function cli(argv: string[], env: Record<string, string> = {}, input?: string | Readable | null): Promise<Result> {
  let stdout = "";
  let stderr = "";
  const given = input ?? (input === null || argv[0] !== "provision" ? undefined : ceoLines("First Ceo", newAddress()));
  // The runner installs once per process, so each call loads the script and the platform afresh.
  vi.resetModules();
  const { run } = await import("./tenant");
  const code = await run(argv, {
    env: { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl, LEDGER_TEST_SECOND_COMPANY: "1", ...env },
    ...(given === undefined ? {} : { stdin: typeof given === "string" ? Readable.from([Buffer.from(given)]) : given }),
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
  });
  return result(code, stdout, stderr);
}

async function newPlan(isActive: boolean): Promise<string> {
  const code = `cli_${randomUUID().slice(0, 8)}`;
  await owner("INSERT INTO tenant.plans (code, name, feature_flags, limits, is_active) VALUES ($1, 'P', '{}', '{}', $2)", [
    code,
    isActive,
  ]);
  return code;
}

const flags = (values: Record<string, string>) => Object.entries(values).flatMap(([name, value]) => [`--${name}`, value]);
const PROVISION = { operator: "Sam", name: "Acme Ltd", plan: "standard", currency: "GBP" };
const provision = (changes: Partial<typeof PROVISION> = {}) => ["provision", ...flags({ ...PROVISION, ...changes })];

async function company(): Promise<string> {
  const made = await cli([...provision(), "--demo"]);
  expect(made.code).toBe(0);
  return made.out!.companyId as string;
}

const lifecycle = (command: string, id: string, extra: Record<string, string> = {}) => [
  command,
  ...flags({ operator: "Sam", company: id, reason: "Agreed", ...extra }),
];

/** The tenant module's rows; Identity writes its own for the first CEO. */
const written = async (id: string) => {
  const [row] = await owner<{ companies: number; audit: number; events: number }>(
    `SELECT (SELECT count(*) FROM tenant.companies WHERE company_id = $1)::int AS companies,
            (SELECT count(*) FROM audit.audit_entries WHERE company_id = $1 AND starts_with(entry_type, 'tenant_'))::int AS audit,
            (SELECT count(*) FROM intelligence.event_outbox WHERE company_id = $1 AND starts_with(event_type, 'Tenant'))::int AS events`,
    [id],
  );
  return row;
};

const refusal = (code: string, message: string, option?: string) => ({
  outcome: "refused",
  code,
  message,
  ...(option === undefined ? {} : { option }),
});
const USAGE = (option?: string) => refusal("USAGE_ERROR", "The command or its options are not valid.", option);
const STARTUP = {
  outcome: "failed",
  code: "STARTUP_FAILED",
  message: "The script could not start. Check its configuration and database connection.",
};
const INTERNAL = { outcome: "failed", code: "INTERNAL_ERROR", message: "An unexpected error occurred." };

describe("a command that is done", () => {
  it("prints one result line, and 'started' first for provision", async () => {
    const made = await cli(provision());
    expect(made.code).toBe(0);
    const { companyId, scriptRunId } = made.out as { companyId: string; scriptRunId: string };
    const { ceoUserId } = made.out as { ceoUserId: string };
    expect(made.out).toStrictEqual({ outcome: "ok", companyId, status: "active", scriptRunId, ceoUserId });
    expect(made.lines).toStrictEqual([
      { outcome: "started", command: "provision", companyId, currency: "GBP", scriptRunId },
    ]);
    const [audit] = await owner<{ metadata: { platformAdmin: Record<string, unknown> } }>(
      "SELECT metadata FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'tenant_provisioned'",
      [companyId],
    );
    expect(audit.metadata.platformAdmin).toMatchObject({
      operator: "Sam",
      hostAccount: os.userInfo().username,
      scriptRunId,
      command: "provision",
    });
    const [start] = parsed(made.stderr).filter((line) => line.message === "Script started");
    expect(start).toMatchObject({ dbRole: "ledger_app", scriptRunId });
    // Only the WARN line of a refusal names an administrator command.
    expect(start).not.toHaveProperty("command");
  });

  it("runs each lifecycle command and change-plan, each with its own run ID", async () => {
    const id = await company();
    const other = await newPlan(true);
    const runs = [
      await cli(lifecycle("suspend", id)),
      await cli(lifecycle("reactivate", id)),
      await cli(["change-plan", ...flags({ operator: "Sam", company: id, plan: other, reason: "Agreed" })]),
      await cli(lifecycle("terminate", id, { confirm: id })),
    ];
    expect(runs.map((r) => r.code)).toStrictEqual([0, 0, 0, 0]);
    expect(runs.map((r) => r.out!.status)).toStrictEqual(["suspended", "active", "active", "terminated"]);
    for (const r of runs) {
      expect(Object.keys(r.out!)).toStrictEqual(["outcome", "companyId", "status", "scriptRunId"]);
      expect(r.lines).toStrictEqual([]);
    }
    expect(new Set(runs.map((r) => r.out!.scriptRunId)).size).toBe(4);
  });

  it("show prints exactly the seven fields and writes nothing", async () => {
    const id = await company();
    const before = await written(id);
    const shown = await cli(["show", "--company", id]);
    expect(shown.code).toBe(0);
    expect(shown.out).toStrictEqual({
      companyId: id,
      status: "active",
      isDemo: true,
      planCode: "standard",
      statusChangedAt: expect.any(String),
      terminatedAt: null,
      lifecycleVersion: 1,
    });
    expect(await written(id)).toStrictEqual(before);
  });
});

describe("the first CEO (Phase 2 §4.8, §5.8)", () => {
  const NAME = `${MARK}-person`;
  const BOTH_ROWS = `SELECT row_to_json(a)::text AS line FROM audit.audit_entries a WHERE company_id = $1
     UNION ALL SELECT row_to_json(e)::text FROM intelligence.event_outbox e WHERE company_id = $1`;

  it("is made with the company, invited, and named in identity only", async () => {
    const address = `${MARK}-${randomUUID()}@example.test`;
    const made = await cli(provision({ operator: "  Sam " }), {}, ceoLines(` ${NAME} `, address.toUpperCase(), address));
    expect(made.code).toBe(0);
    const { companyId, ceoUserId, scriptRunId } = made.out as Record<string, string>;
    expect(
      await owner(
        `SELECT u.display_name, u.status, u.created_by, r.role, a.email FROM identity.users u
           JOIN identity.user_roles r USING (company_id, user_id) JOIN identity.sign_in_addresses a USING (company_id, user_id)
          WHERE u.company_id = $1 AND u.user_id = $2`,
        [companyId, ceoUserId],
      ),
    ).toStrictEqual([
      { display_name: NAME, status: "invited", created_by: null, role: "ceo", email: address.toLowerCase() },
    ]);
    const entries = await owner<{ entry_type: string; metadata: unknown }>(
      "SELECT entry_type, metadata FROM audit.audit_entries WHERE company_id = $1 ORDER BY entry_type",
      [companyId],
    );
    const platformAdmin = { operator: "Sam", hostAccount: os.userInfo().username, scriptRunId, command: "provision" };
    expect(entries.map((entry) => entry.entry_type)).toStrictEqual(["tenant_provisioned", "user_created"]);
    for (const entry of entries) expect(entry.metadata).toStrictEqual({ platformAdmin });
    const stored = await owner<{ line: string }>(BOTH_ROWS, [companyId]);
    expect(stored.length).toBeGreaterThan(2);
    for (const text of [made.stdout, made.stderr, ...stored.map((row) => row.line)]) {
      expect(text.toLowerCase()).not.toMatch(/zqx[-_]leak/);
    }
  });

  it.each([
    ["no standard input", null, "A value was expected and none was given."],
    ["an end of input", "", "A value was expected and none was given."],
    ["an empty line", `${MARK}\n\n\n`, "A value was expected and none was given."],
    ["two different addresses", ceoLines("A", `${MARK}@example.test`, "other@example.test"), "The two e-mail addresses do not match."],
    ["an address that is not one", ceoLines("A", MARK), "Enter a valid email address."],
    ["a name of spaces", ceoLines("   ", "a@example.test"), "Enter a value."],
  ])("refuses %s before anything is opened", async (_case, input, message) => {
    const refused = await cli(provision(), { LEDGER_APP_DATABASE_URL: "" }, input);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(parsed(refused.stderr)).toStrictEqual([{ outcome: "refused", code: "VALIDATION_ERROR", message }]);
  });

  it("reads nothing when an option is already wrong", async () => {
    const input = Readable.from([Buffer.from(ceoLines("A", "a@example.test"))]);
    expect((await cli(provision({ currency: "gbp" }), {}, input)).code).toBe(1);
    expect(input.readableDidRead).toBe(false);
    expect((await cli(provision(), {}, input)).code).toBe(0);
    expect(input.readableDidRead).toBe(true);
  });

  it("creates no company when the address is already used", async () => {
    const lines = ceoLines(NAME, `${MARK}-${randomUUID()}@example.test`);
    expect((await cli(provision(), {}, lines)).code).toBe(0);
    const refused = await cli(provision(), {}, lines);
    expect(refused.code).toBe(3);
    expect(refused.stdout).toBe("");
    expect(refused.lines.slice(1)).toStrictEqual([
      refusal("ADDRESS_IN_USE", "That e-mail address cannot be used. Nothing was changed."),
    ]);
    expect(refused.stderr.toLowerCase()).not.toMatch(/zqx[-_]leak/);
    const id = refused.lines[0].companyId as string;
    expect(await written(id)).toStrictEqual({ companies: 0, audit: 0, events: 0 });
    expect(await owner(BOTH_ROWS, [id])).toStrictEqual([]);
  });
});

describe("one company per instance (D-18)", () => {
  const ONE = { LEDGER_TEST_SECOND_COMPANY: "" };
  const EXISTS = refusal(
    "COMPANY_EXISTS",
    "This system already holds a company. Nothing was changed. Each company has its own installation and database: set up a new one for the new company.",
  );
  const LOCK = "SELECT pg_advisory_xact_lock(hashtextextended('tenant.one_company', 0))";

  it("refuses a second company, taking the lock and then counting", async () => {
    await company();
    let refused!: Result;
    const sent = (await statementsDuring(pools.owner, async () => (refused = await cli(provision(), ONE)))).map(
      ({ text }) => text,
    );
    expect(refused.code).toBe(3);
    expect(refused.stdout).toBe("");
    expect(refused.lines.slice(1)).toStrictEqual([EXISTS]);
    const lock = sent.indexOf(LOCK);
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(sent[lock + 1]).toMatch(/^select count\(\*\)::int from "tenant"\."companies"$/i);
    expect(sent.filter((text) => /^insert/i.test(text))).toStrictEqual([]);
    expect(await written(refused.lines[0].companyId as string)).toStrictEqual({ companies: 0, audit: 0, events: 0 });
  });

  it("waits for another run's lock, and gives up after 5 seconds; the setting takes no lock", async () => {
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query(LOCK);
        const busy = await cli(provision(), ONE);
        expect(busy.code).toBe(5);
        expect(busy.lines.slice(1)).toStrictEqual([
          { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." },
        ]);
        expect((await cli(provision())).code).toBe(0);
      } finally {
        await client.query("ROLLBACK");
      }
    });
  });
});

describe("usage errors (exit 1)", () => {
  const id = randomUUID();
  it.each([
    ["no command", [], undefined],
    ["an unknown command", ["erase", "--company", id], undefined],
    ["a name from the object prototype", ["toString"], undefined],
    ["an unknown option", ["show", "--company", id, "--force"], undefined],
    ["another command's option", ["show", "--company", id, "--reason", "x"], undefined],
    ["--demo outside provision", ["show", "--company", id, "--demo"], undefined],
    ["an extra word", ["show", "--company", id, "now"], undefined],
    ["an option without a value", ["show", "--company"], undefined],
    ["a repeated option", ["show", "--company", id, "--company", id], undefined],
    ["a repeated --demo", [...provision(), "--demo", "--demo"], undefined],
    ["--name=value", ["show", `--company=${id}`], undefined],
    ["--demo=value", [...provision(), "--demo=true"], undefined],
    ["a bare --", ["show", "--company", id, "--"], undefined],
    ["a value that is a dash", lifecycle("suspend", id, { reason: "-" }), undefined],
    ["a value that starts with a dash", lifecycle("suspend", id, { reason: "-late" }), undefined],
    ["the first missing option, in table order", ["terminate", "--company", id], "--operator"],
    ["a missing --confirm", lifecycle("terminate", id), "--confirm"],
    ["a missing --company", ["show"], "--company"],
    ["a company that is a dash", ["show", "--company", "-"], "--company"],
    ["a company that is not a UUID", ["show", "--company", "acme"], "--company"],
    ["an empty company", ["show", "--company", ""], "--company"],
    ["a missing option before a bad company", ["suspend", "--company", "acme", "--reason", "x"], "--operator"],
  ])("refuses %s before anything is opened", async (_case, argv, option) => {
    // With no database URL, anything that reached the runtime would end with exit 2.
    const refused = await cli(argv as string[], { LEDGER_APP_DATABASE_URL: "" });
    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(parsed(refused.stderr)).toStrictEqual([USAGE(option as string | undefined)]);
  });
});

describe("invalid values (exit 1)", () => {
  it.each([
    ["name", { name: "" }, "--name"],
    ["plan", { plan: "Not A Plan" }, "--plan"],
    ["currency", { currency: "gbp" }, "--currency"],
    ["operator", { operator: "a<b" }, "--operator"],
  ])("refuses a bad provision %s before anything is opened", async (_case, changes, option) => {
    const refused = await cli(provision(changes), { LEDGER_APP_DATABASE_URL: "" });
    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(parsed(refused.stderr)).toStrictEqual([
      { outcome: "refused", code: "VALIDATION_ERROR", message: expect.any(String), option },
    ]);
  });

  it.each([
    ["--reason", { reason: "" }],
    ["--reason", { reason: "two\nlines" }],
    ["--operator", { operator: "" }],
  ])("refuses a bad %s on a lifecycle command and writes nothing", async (option, changes) => {
    const id = await company();
    const refused = await cli(lifecycle("suspend", id, changes as Record<string, string>));
    expect(refused.code).toBe(1);
    expect(refused.lines).toStrictEqual([
      { outcome: "refused", code: "VALIDATION_ERROR", message: expect.any(String), option },
    ]);
    expect(await written(id)).toStrictEqual({ companies: 1, audit: 1, events: 1 });
  });
});

describe("refusals by a use case (exit 3)", () => {
  async function expectRefused(argv: string[], code: string, message: string) {
    const refused = await cli(argv);
    expect(refused.code).toBe(3);
    expect(refused.stdout).toBe("");
    expect(refused.lines.filter((line) => line.outcome !== "started")).toStrictEqual([refusal(code, message)]);
    return refused;
  }
  const changePlan = (id: string, plan: string) => [
    "change-plan",
    ...flags({ operator: "Sam", company: id, plan, reason: "Agreed" }),
  ];

  it("has the fixed code and message for each", async () => {
    const id = await company();
    await expectRefused(["show", "--company", randomUUID()], "NOT_FOUND", "The company was not found.");
    await expectRefused(
      lifecycle("reactivate", id),
      "INVALID_TENANT_TRANSITION",
      "This change is not allowed for the company's current status.",
    );
    await expectRefused(changePlan(id, "no_such_plan"), "PLAN_NOT_FOUND", "The plan was not found.");
    await expectRefused(changePlan(id, "standard"), "SAME_PLAN", "The company is already on this plan.");
    await expectRefused(
      lifecycle("terminate", id, { confirm: id.toUpperCase() }),
      "CONFIRMATION_MISMATCH",
      "The confirmation does not match the company.",
    );
    expect(await written(id)).toStrictEqual({ companies: 1, audit: 1, events: 1 });

    expect((await cli(lifecycle("terminate", id, { confirm: id }))).code).toBe(0);
    await expectRefused(changePlan(id, await newPlan(true)), "TENANT_TERMINATED", "This account has been closed.");
  });

  it("refuses a plan that can no longer be assigned", async () => {
    const id = await company();
    await expectRefused(
      changePlan(id, await newPlan(false)),
      "PLAN_NOT_ASSIGNABLE",
      "This plan can no longer be assigned.",
    );
  });

  it("prints 'started' for a plan that turns out not to exist", async () => {
    const refused = await expectRefused(provision({ plan: "no_such_plan" }), "PLAN_NOT_FOUND", "The plan was not found.");
    expect(refused.lines[0]).toMatchObject({ outcome: "started" });
    expect(await written(refused.lines[0].companyId as string)).toStrictEqual({ companies: 0, audit: 0, events: 0 });
  });
});

describe("start-up failures (exit 2)", () => {
  const elsewhere = (change: (url: URL) => void) => {
    const url = new URL(appUrl);
    change(url);
    return url.toString();
  };
  it.each([
    ["no database URL", () => ""],
    ["the worker's role", () => workerUrl],
    ["the owner's role", () => ownerUrl],
    ["an unreachable server", () => elsewhere((url) => (url.port = "1"))],
    ["a remote host without TLS", () => elsewhere((url) => (url.hostname = "db.invalid"))],
  ])("fails on %s and prints no 'started'", async (_case, url) => {
    const failed = await cli(provision(), { LEDGER_APP_DATABASE_URL: url() });
    expect(failed.code).toBe(2);
    expect(failed.stdout).toBe("");
    expect(failed.lines).toStrictEqual([STARTUP]);
    expect(failed.stderr).not.toContain("postgres://");
    expect(failed.stderr).not.toContain("postgresql://");
  });
});

describe("failures once the runtime is open", () => {
  it("answers exit 5 when a row lock is not given within 5 seconds", async () => {
    const id = await company();
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR UPDATE", [id]);
        const started = Date.now();
        const busy = await cli(lifecycle("suspend", id));
        expect(Date.now() - started).toBeGreaterThan(4_500);
        expect(Date.now() - started).toBeLessThan(6_500);
        expect(busy.code).toBe(5);
        expect(busy.stdout).toBe("");
        expect(busy.lines).toStrictEqual([
          { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." },
        ]);
      } finally {
        await client.query("ROLLBACK");
      }
    });
    expect(await written(id)).toStrictEqual({ companies: 1, audit: 1, events: 1 });
  });

  it("answers exit 4 when the connection is lost during the transaction", async () => {
    const id = await company();
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR UPDATE", [id]);
        const running = cli(lifecycle("suspend", id));
        await vi.waitFor(async () => {
          const killed = await owner(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE application_name = 'ledger-script' AND datname = current_database() AND wait_event_type = 'Lock'`,
          );
          expect(killed).toHaveLength(1);
        }, { timeout: 4_000, interval: 50 });
        const lost = await running;
        expect(lost.code).toBe(4);
        expect(lost.stdout).toBe("");
        expect(lost.lines).toStrictEqual([INTERNAL]);
      } finally {
        await client.query("ROLLBACK");
      }
    });
  });

  /** Suspends a company while `atCommit` stands in for the sending of COMMIT. */
  async function suspendLosing(atCommit: (commit: SendingStatement) => void) {
    const id = await company();
    let commits = 0;
    let lost: Result | undefined;
    await statementsDuring(
      pools.owner,
      async () => {
        lost = await cli(lifecycle("suspend", id));
      },
      (statement) => {
        if (!/^\s*commit\b/i.test(statement.text)) return false;
        commits++;
        atCommit(statement);
        return true;
      },
    );
    expect(commits).toBe(1);
    expect(lost!.code).toBe(4);
    expect(lost!.stdout).toBe("");
    expect(lost!.lines).toStrictEqual([INTERNAL]);
    return (await cli(["show", "--company", id])).out!.status;
  }

  it("answers exit 4 when the connection is lost before COMMIT arrives, and show says unchanged", async () => {
    const status = await suspendLosing((commit) => {
      // The script's connection is the one application backend waiting inside a transaction.
      void owner(
        `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
          WHERE datname = current_database() AND usename = 'ledger_app' AND state = 'idle in transaction'`,
      ).then(commit.send, commit.send);
    });
    expect(status).toBe("active");
  });

  it("answers exit 4 when the reply to COMMIT is lost, and show says what was stored", async () => {
    const status = await suspendLosing((commit) => {
      commit.loseReply(Object.assign(new Error("Connection terminated unexpectedly"), { code: "ECONNRESET" }));
    });
    expect(status).toBe("suspended");
  });

  it("leaves no company behind when the audit entry fails after 'started'", async () => {
    const [{ columns }] = await owner<{ columns: string }>(
      `SELECT string_agg(column_name, ', ') AS columns FROM information_schema.column_privileges
        WHERE table_schema = 'audit' AND table_name = 'audit_entries' AND grantee = 'ledger_runtime'
          AND privilege_type = 'INSERT'`,
    );
    await owner("REVOKE INSERT ON audit.audit_entries FROM ledger_runtime");
    let failed: Result;
    try {
      failed = await cli(provision({ name: MARK }));
    } finally {
      await owner(`GRANT INSERT (${columns}) ON audit.audit_entries TO ledger_runtime`);
    }
    expect(failed.code).toBe(4);
    expect(failed.stdout).toBe("");
    expect(failed.lines).toStrictEqual([expect.objectContaining({ outcome: "started" }), INTERNAL]);
    expect(failed.stderr).not.toContain(MARK);
    const after = await cli(["show", "--company", failed.lines[0].companyId as string]);
    expect(after.code).toBe(3);
  });
});

describe("what is printed", () => {
  it("never holds a name, a reason, an operator or a word from the command line", async () => {
    const operator = `${MARK}-operator`;
    const made = await cli(provision({ operator, name: `${MARK}-name` }));
    const id = made.out!.companyId as string;
    const all = [
      made,
      await cli(lifecycle("suspend", id, { operator, reason: `${MARK}-reason` })),
      await cli(lifecycle("suspend", id, { operator, reason: `${MARK}-reason` })),
      await cli(lifecycle("terminate", id, { operator, reason: MARK, confirm: MARK })),
      await cli(["change-plan", ...flags({ operator, company: id, plan: "zqx_leak_7", reason: MARK })]),
      await cli(provision({ plan: MARK })),
      await cli(provision({ currency: MARK })),
      await cli(provision({ name: `${MARK}\n${MARK}` })),
      await cli([MARK]),
      await cli(["show", `--${MARK}`, id]),
      await cli(["show", "--company", id, MARK]),
      await cli(["show", "--company", MARK]),
    ];
    // Each command did what it was given here to do, so its output is the one meant to be searched.
    expect(all.map((r) => r.code)).toStrictEqual([0, 0, 3, 3, 3, 1, 1, 1, 1, 1, 1, 1]);
    for (const r of all) {
      expect((r.stdout + r.stderr).toLowerCase()).not.toMatch(/zqx[-_]leak/);
    }
  });
});

describe("the executable", () => {
  const script = fileURLToPath(new URL("./tenant.ts", import.meta.url));
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

  /** A child with only what is listed here: no VITEST, no .env (the folder is an empty one). */
  function spawn(argv: string[], env: Record<string, string> = {}, file = script, preload?: string): Result {
    const imports = ["--import", tsx];
    if (preload !== undefined) {
      const module = path.join(workDir, `preload-${randomUUID()}.mjs`);
      writeFileSync(module, preload);
      imports.push("--import", pathToFileURL(module).href);
    }
    const system = Object.fromEntries(
      ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]
        .filter((name) => process.env[name] !== undefined)
        .map((name) => [name, process.env[name]!]),
    );
    const child = spawnSync(process.execPath, [...imports, file, ...argv], {
      cwd: workDir,
      env: { ...system, NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl, ...env },
      encoding: "utf8",
      timeout: 60_000,
    });
    return result(child.status ?? -1, child.stdout, child.stderr);
  }

  it("prints one line and ends by itself", async () => {
    const id = await company();
    const shown = spawn(["show", "--company", id]);
    expect(shown.code).toBe(0);
    expect(shown.out).toMatchObject({ companyId: id, status: "active" });
    expect(shown.stderr).toContain('"dbRole":"ledger_app"');
  });

  // Node resolves the link for the module's own address and leaves it in process.argv.
  it("runs when it is started through a linked folder", () => {
    const link = path.join(workDir, "linked-scripts");
    symlinkSync(path.dirname(script), link, "junction");
    try {
      const refused = spawn([], {}, path.join(link, "tenant.ts"));
      expect(refused.code).toBe(1);
      expect(refused.lines).toStrictEqual([USAGE()]);
    } finally {
      unlinkSync(link);
    }
  });

  it("exits 2 for bad arguments with a bad configuration", () => {
    const failed = spawn(["erase"], { LEDGER_APP_DATABASE_URL: "" });
    expect(failed.code).toBe(2);
    expect(failed.lines).toStrictEqual([STARTUP]);
    expect(failed.stderr).toContain("LEDGER_APP_DATABASE_URL");
  });

  it("exits 4 on a rejection nothing handles, logged FATAL", () => {
    // Rejects as soon as the script has registered its handler.
    const preload = `
      const on = process.on;
      process.on = function (name, listener) {
        const result = on.call(this, name, listener);
        if (name === "unhandledRejection") setImmediate(() => Promise.reject(new Error("unhandled")));
        return result;
      };`;
    const crashed = spawn(["show", "--company", randomUUID()], {}, script, preload);
    expect(crashed.code).toBe(4);
    expect(crashed.stdout).toBe("");
    expect(crashed.lines).toStrictEqual([]);
    expect(crashed.stderr).toContain('"level":"FATAL"');
  });

  it("keeps only the allowlisted variables, and not the database URL", async () => {
    const id = await company();
    const report = path.join(workDir, "names.json");
    const preload = `
      import { writeFileSync } from "node:fs";
      process.on("exit", () => writeFileSync(${JSON.stringify(report)}, JSON.stringify(Object.keys(process.env))));`;
    const dropped = [
      "DATABASE_URL",
      "PGPASSWORD",
      "PGHOST",
      "LEDGER_MIGRATION_DATABASE_URL",
      "LEDGER_WORKER_DATABASE_URL",
      "JWT_PRIVATE_KEY",
      "JWT_PUBLIC_KEY",
      "PORTAL_JWT_SECRET",
      "SOME_OTHER_SECRET",
    ];
    const extra = Object.fromEntries(dropped.map((name) => [name, "unused"]));
    const shown = spawn(["show", "--company", id], { ...extra, NODE_EXTRA_CA_CERTS: "" }, script, preload);
    expect(shown.code).toBe(0);
    const names = (JSON.parse(readFileSync(report, "utf8")) as string[]).map((name) => name.toUpperCase());
    for (const name of [...dropped, "LEDGER_APP_DATABASE_URL"]) expect(names).not.toContain(name);
    expect(names).toContain("NODE_ENV");
    expect(names).toContain("NODE_EXTRA_CA_CERTS");
  });
});
