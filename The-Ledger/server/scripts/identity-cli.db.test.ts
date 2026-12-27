import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestPools, readTestDatabaseInputs, seedCompanies, type TestPools } from "../platform/testing/index";
import { statementsDuring, type SendingStatement } from "./tenant-statement-spy";

// The command line of the identity script (Phase 2 spec §5.8): what it reads, what it answers and
// what it never prints. The use cases' own rules are tested in the module.

const OPERATOR = "Op ZQX-7";
const REASON = "TICKET-ZQX-41";

let pools: TestPools;
let appUrl: string;
let workDir: string;

beforeAll(() => {
  appUrl = readTestDatabaseInputs().appTestUrl!;
  pools = createTestPools();
  workDir = mkdtempSync(path.join(os.tmpdir(), "identity-cli-"));
});
afterAll(async () => {
  await pools.end();
  rmSync(workDir, { recursive: true, force: true });
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

async function company(status: "active" | "suspended" = "active"): Promise<string> {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Acme Ltd', 'GBP')", [
    companyId,
  ]);
  await owner(
    "INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1, plan_id FROM tenant.plans WHERE code = 'standard'",
    [companyId],
  );
  if (status !== "active") {
    await owner(
      `UPDATE tenant.companies SET status = $2, status_changed_at = now(), lifecycle_version = lifecycle_version + 1
        WHERE company_id = $1`,
      [companyId, status],
    );
  }
  return companyId;
}

/** An account as another route would have left it. */
async function account(companyId: string, role: "ceo" | "worker", state: "active" | "invited" = "active") {
  const userId = randomUUID();
  const email = `zqx-${state}-${userId.slice(0, 8)}@example.test`;
  await pools.owner.withClient(async (client) => {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
       VALUES ($1, $2, 'Zelda Zqx', $3::text, CASE WHEN $3::text = 'active' THEN now() END)`,
      [companyId, userId, state],
    );
    await client.query("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [
      companyId,
      userId,
      role,
    ]);
    await client.query("INSERT INTO identity.sign_in_addresses (company_id, user_id, email) VALUES ($1, $2, $3)", [
      companyId,
      userId,
      email,
    ]);
    await client.query("COMMIT");
  });
  return { userId, email };
}

const address = () => `zqx-${randomUUID().slice(0, 12)}@example.test`;
const ceoLines = (email: string, again = email) => `Zelda Zqx\n${email}\n${again}\n`;

const parsed = (text: string) =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

function result(code: number, stdout: string, stderr: string) {
  const out = parsed(stdout);
  expect(out.length).toBeLessThanOrEqual(1);
  // Never a name, an address, the operator or the reason.
  expect(stdout + stderr).not.toMatch(/zqx|zelda/i);
  return { code, stderr, lines: parsed(stderr).filter((line) => "outcome" in line), out: out[0] };
}

async function cli(argv: string[], input?: string, env: Record<string, string> = {}) {
  let stdout = "";
  let stderr = "";
  // The runner installs once per process, so each call loads the script and the platform afresh.
  vi.resetModules();
  const { run } = await import("./identity");
  const code = await run(argv, {
    env: { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl, ...env },
    ...(input === undefined ? {} : { stdin: Readable.from([Buffer.from(input)]) }),
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
  });
  return result(code, stdout, stderr);
}

const command = (name: string, companyId: string, ...more: string[]) => [
  name,
  "--operator",
  OPERATOR,
  "--company",
  companyId,
  ...more,
];
const reason = ["--reason", REASON];
const refusal = (code: string, message: string, option?: string) => ({
  outcome: "refused",
  code,
  message,
  ...(option === undefined ? {} : { option }),
});
const audit = (companyId: string) =>
  owner<{ entry_type: string; metadata: Record<string, unknown> } & Record<string, unknown>>(
    `SELECT entry_type, actor_id, actor_role, causation_event_id, causation_actor_id, metadata FROM audit.audit_entries
      WHERE company_id = $1 ORDER BY sequence_no`,
    [companyId],
  );

describe("the script as it is run", () => {
  const require_ = createRequire(import.meta.url);
  const script = fileURLToPath(new URL("./identity.ts", import.meta.url));

  /** A real process: no VITEST, no .env (it starts in an empty folder), input through a pipe. */
  function spawn(argv: string[], input = "") {
    const env: Record<string, string> = { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: appUrl };
    for (const name of ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
      if (process.env[name] !== undefined) env[name] = process.env[name]!;
    }
    const loader = pathToFileURL(require_.resolve("tsx")).href;
    const child = spawnSync(process.execPath, ["--import", loader, script, ...argv], {
      cwd: workDir,
      env,
      input,
      encoding: "utf8",
      timeout: 60_000,
    });
    return result(child.status!, child.stdout, child.stderr);
  }

  it("makes the first CEO from piped lines, under its own context", async () => {
    const companyId = await company();
    const email = address();
    const made = spawn(command("create-first-ceo", companyId), ceoLines(email));
    expect(made.code).toBe(0);
    const { scriptRunId } = made.out as { scriptRunId: string };
    expect(made.out).toEqual({ outcome: "ok", companyId, scriptRunId, userId: expect.any(String) });
    expect(made.lines).toEqual([{ outcome: "started", command: "create-first-ceo", companyId, scriptRunId }]);
    const entries = await audit(companyId);
    expect(entries.map((entry) => entry.entry_type)).toContain("user_created");
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actor_id: null,
        actor_role: "system",
        causation_event_id: null,
        causation_actor_id: null,
        metadata: {
          platformAdmin: { operator: OPERATOR, hostAccount: os.userInfo().username, scriptRunId, command: "create-first-ceo" },
        },
      });
    }
  }, 90_000);

  // §5.8's check before first use: the questions come before anything is looked up.
  it("asks before it finds that there is no such company", () => {
    const none = "00000000-0000-0000-0000-000000000000";
    const refused = spawn(command("create-first-ceo", none), ceoLines(address()));
    expect(refused.code).toBe(3);
    expect(refused.lines.at(-1)).toEqual(refusal("NOT_FOUND", "The company was not found."));
  }, 90_000);
});

describe("each command", () => {
  it("creates, lists, corrects, resends, unblocks, replaces and counts keys", async () => {
    const companyId = await company();
    const first = await cli(command("create-first-ceo", companyId), ceoLines(address()));
    const userId = (first.out as { userId: string }).userId;
    const listed = await cli(command("list-ceos", companyId));
    expect(listed.out).toMatchObject({
      ceos: [{ userId, status: "invited", createdAt: expect.any(String), activatedAt: null }],
    });
    expect(Object.keys((listed.out as { ceos: object[] }).ceos[0]!).sort()).toEqual([
      "activatedAt",
      "createdAt",
      "status",
      "userId",
    ]);
    const next = address();
    for (const [argv, input] of [
      [command("correct-address", companyId, "--user", userId, ...reason), `${next}\n ${next.toUpperCase()} \n`],
      [command("resend-invitation", companyId, "--user", userId), undefined],
      [command("clear-block", companyId, "--user", userId), undefined],
    ] as const) {
      const done = await cli([...argv], input);
      expect([argv[0], done.code, Object.keys(done.out!)]).toEqual([argv[0], 0, ["outcome", "companyId", "scriptRunId"]]);
    }
    const replaced = await cli(
      command("create-recovery-ceo", companyId, ...reason, "--replace", userId.toUpperCase()),
      ceoLines(address()),
    );
    expect(replaced.out).toMatchObject({ replacedUserId: userId, userId: expect.any(String) });
    expect((await cli(command("two-factor-keys", companyId))).out).toMatchObject({ keys: [] });
    const entries = await audit(companyId);
    expect(entries.find((entry) => entry.entry_type === "user_address_corrected")!.metadata).toMatchObject({
      platformAdmin: { command: "correct-address", reason: REASON },
    });
  });

  it("archives and resets, saying whether anything changed", async () => {
    const companyId = await company();
    const stays = await account(companyId, "ceo");
    const goes = await account(companyId, "ceo");
    const reset = command("reset-two-factor", companyId, "--user", goes.userId, ...reason);
    expect((await cli(reset)).out).toMatchObject({ outcome: "ok", changed: false });
    const archive = command("deactivate-user", companyId, "--user", goes.userId, ...reason);
    expect((await cli(archive)).out).toMatchObject({ changed: true });
    expect((await cli(archive)).out).toMatchObject({ changed: false });
    const last = await cli(command("deactivate-user", companyId, "--user", stays.userId, ...reason));
    expect([last.code, last.lines.at(-1)]).toEqual([
      3,
      refusal("LAST_ACTIVE_CEO", "A company must keep at least one active CEO. Nothing was changed."),
    ]);
  });
});

// `cli` and `result` already refuse any output holding a typed name or address.
describe("a fault", () => {
  const INTERNAL = { outcome: "failed", code: "INTERNAL_ERROR", message: "An unexpected error occurred." };

  it("is exit 4 when the connection is lost during the transaction", async () => {
    const companyId = await company();
    const invited = await account(companyId, "ceo", "invited");
    const next = address();
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE", [invited.userId]);
        const running = cli(command("correct-address", companyId, "--user", invited.userId, ...reason), `${next}\n${next}\n`);
        await vi.waitFor(
          async () => {
            const killed = await owner(
              `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                WHERE application_name = 'ledger-script' AND datname = current_database() AND wait_event_type = 'Lock'`,
            );
            expect(killed).toHaveLength(1);
          },
          { timeout: 4_000, interval: 50 },
        );
        const lost = await running;
        expect([lost.code, lost.out, lost.lines.at(-1)]).toEqual([4, undefined, INTERNAL]);
      } finally {
        await client.query("ROLLBACK");
      }
    });
    expect(await audit(companyId)).toEqual([]);
  }, 30_000);

  /** Makes a first CEO while `atCommit` stands in for the sending of COMMIT; returns what was stored. */
  async function createLosing(atCommit: (commit: SendingStatement) => void) {
    const companyId = await company();
    let commits = 0;
    let lost: Awaited<ReturnType<typeof cli>> | undefined;
    await statementsDuring(
      pools.owner,
      async () => {
        lost = await cli(command("create-first-ceo", companyId), ceoLines(address()));
      },
      (statement) => {
        if (!/^\s*commit\b/i.test(statement.text)) return false;
        commits += 1;
        atCommit(statement);
        return true;
      },
    );
    expect(commits).toBe(1);
    expect([lost!.code, lost!.out, lost!.lines.at(-1)]).toEqual([4, undefined, INTERNAL]);
    return owner("SELECT 1 FROM identity.users WHERE company_id = $1", [companyId]);
  }

  it("is exit 4 when the connection is lost before COMMIT arrives, with nothing stored", async () => {
    const stored = await createLosing((commit) => {
      void owner(
        `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
          WHERE datname = current_database() AND usename = 'ledger_app' AND state = 'idle in transaction'`,
      ).then(commit.send);
    });
    expect(stored).toHaveLength(0);
  });

  it("is exit 4 when the reply to COMMIT is lost, with the account stored", async () => {
    const stored = await createLosing((commit) => {
      commit.loseReply(Object.assign(new Error("Connection terminated unexpectedly"), { code: "ECONNRESET" }));
    });
    expect(stored).toHaveLength(1);
  });
});

describe("a refusal", () => {
  it("is one fixed line and exit 3", async () => {
    const companyId = await company();
    const ceo = await account(companyId, "ceo");
    const worker = await account(companyId, "worker");
    const gone = await account(companyId, "worker", "active");
    await cli(command("deactivate-user", companyId, "--user", gone.userId, ...reason));
    const suspended = await company("suspended");

    const cases: [string[], string | undefined, string, string][] = [
      [command("create-first-ceo", companyId), ceoLines(address()), "CEO_EXISTS", "This company already has a CEO. Nothing was changed."],
      [command("create-recovery-ceo", companyId, ...reason), ceoLines(ceo.email), "ADDRESS_IN_USE", "That e-mail address cannot be used. Nothing was changed."],
      [command("create-recovery-ceo", companyId, ...reason), ceoLines(gone.email), "ADDRESS_ARCHIVED", "That address belongs to an archived account. Reactivate that account, or use another address. Nothing was changed."],
      [command("reset-two-factor", companyId, "--user", worker.userId, ...reason), undefined, "NOT_A_CEO", "The company's CEO resets this user. Nothing was changed."],
      [command("create-recovery-ceo", companyId, ...reason, "--replace", worker.userId), ceoLines(address()), "NOT_A_CEO", "That user is not a CEO. Nothing was changed."],
      [command("resend-invitation", companyId, "--user", ceo.userId), undefined, "NOT_INVITED", "This user is not waiting for an invitation."],
      [command("clear-block", companyId, "--user", gone.userId), undefined, "USER_DEACTIVATED", "This account is archived. Nothing was changed."],
      [command("clear-block", companyId, "--user", randomUUID()), undefined, "NOT_FOUND", "The user was not found."],
      [command("clear-block", companyId, "--user", "not-an-id"), undefined, "NOT_FOUND", "The user was not found."],
      [command("create-first-ceo", suspended), ceoLines(address()), "TENANT_SUSPENDED", "This account is suspended."],
      [command("list-ceos", randomUUID()), undefined, "NOT_FOUND", "The company was not found."],
      [command("two-factor-keys", randomUUID()), undefined, "NOT_FOUND", "The company was not found."],
    ];
    const terminated = await company();
    await owner(
      `UPDATE tenant.companies SET status = 'terminated', status_changed_at = now(), terminated_at = now(),
         lifecycle_version = lifecycle_version + 1 WHERE company_id = $1`,
      [terminated],
    );
    const left = await account(companyId, "ceo");
    await cli(command("deactivate-user", companyId, "--user", left.userId, ...reason));
    const archived = "This account is archived. Nothing was changed.";
    cases.push(
      [command("create-first-ceo", terminated), ceoLines(address()), "TENANT_TERMINATED", "This account has been closed."],
      [command("reset-two-factor", companyId, "--user", left.userId, ...reason), undefined, "USER_DEACTIVATED", archived],
      [command("create-recovery-ceo", companyId, ...reason, "--replace", left.userId), ceoLines(address()), "USER_DEACTIVATED", archived],
    );
    for (const [argv, input, code, message] of cases) {
      const answer = await cli(argv, input);
      expect([argv[0], code, answer.code, answer.lines.at(-1), answer.out]).toEqual([
        argv[0],
        code,
        3,
        refusal(code, message),
        undefined,
      ]);
    }
  });

  it("is exit 5 and writes nothing while another holds the row", async () => {
    const companyId = await company();
    const ceo = await account(companyId, "ceo");
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE", [ceo.userId]);
        const answer = await cli(command("clear-block", companyId, "--user", ceo.userId));
        expect([answer.code, answer.out, answer.lines.at(-1)]).toEqual([
          5,
          undefined,
          { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." },
        ]);
      } finally {
        await client.query("ROLLBACK");
      }
    });
    expect(await audit(companyId)).toEqual([]);
  }, 30_000);

  it("stops at a resend over the limit", async () => {
    const companyId = await company();
    const invited = await account(companyId, "ceo", "invited");
    const resend = command("resend-invitation", companyId, "--user", invited.userId);
    let answer = await cli(resend);
    for (let tries = 0; answer.code === 0 && tries < 20; tries += 1) answer = await cli(resend);
    expect([answer.code, answer.lines.at(-1)]).toEqual([
      3,
      refusal("INVITATION_LIMIT", "Too many links have been requested for this address. Nothing was sent. Try again later."),
    ]);
  });
});

describe("at a terminal", () => {
  const who = (name: string) => [`${name} CEO's name:`, `${name} CEO's e-mail address:`, "Type the e-mail address again:"];
  const id = "3f1f0c52-0000-4000-8000-000000000001";

  it.each([
    ["create-first-ceo", [], who("First")],
    ["create-recovery-ceo", reason, who("New")],
    ["correct-address", ["--user", id, ...reason], ["New e-mail address:", "Type the e-mail address again:"]],
  ] as const)("%s asks its questions and echoes nothing", async (name, more, questions) => {
    const raw: boolean[] = [];
    const typed = questions.length === 3 ? ["Zelda Zqx", "zqx@example.test", "zqx@example.test"] : ["zqx@example.test", "zqx@example.test"];
    const stdin = Object.assign(Readable.from([Buffer.from(typed.map((line) => `${line}\r`).join(""))]), {
      isTTY: true,
      setRawMode: (on: boolean) => void raw.push(on),
    });
    let stderr = "";
    vi.resetModules();
    const { run } = await import("./identity");
    const code = await run(command(name, id, ...more), {
      env: { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: "" },
      stdin,
      stdout: { write: () => undefined },
      stderr: { write: (text) => (stderr += text) },
    });
    // The questions come before the database is looked for.
    expect(code).toBe(2);
    expect(stderr.startsWith(questions.map((question) => `${question} \n`).join(""))).toBe(true);
    expect(stderr).not.toMatch(/zqx|zelda/i);
    expect(raw).toEqual([true, false]);
  });
});

describe("what is refused before anything is opened", () => {
  const id = "3f1f0c52-0000-4000-8000-000000000001";
  const noDatabase = { LEDGER_APP_DATABASE_URL: "" };
  const usage = (option?: string) => refusal("USAGE_ERROR", "The command or its options are not valid.", option);
  const invalid = (message: string, option?: string) => refusal("VALIDATION_ERROR", message, option);

  it.each([
    ["no command", [], usage()],
    ["an unknown command", ["erase"], usage()],
    ["a name as an option", [...command("create-first-ceo", id), "--name", "Zelda"], usage()],
    ["an inline value", ["list-ceos", `--company=${id}`, "--operator", OPERATOR], usage()],
    ["a repeated option", [...command("list-ceos", id), "--operator", OPERATOR], usage()],
    ["no operator", ["list-ceos", "--company", id], usage("--operator")],
    ["no reason", command("deactivate-user", id, "--user", id), usage("--reason")],
    ["a company that is no id", command("list-ceos", "acme"), usage("--company")],
    ["--replace elsewhere", command("list-ceos", id, "--replace", id), usage()],
    ["a reason with an address", command("deactivate-user", id, "--user", id, "--reason", "for zqx@example.test"), invalid("This text contains characters that are not allowed.", "--reason")],
    ["an empty reason", command("deactivate-user", id, "--user", id, "--reason", " "), invalid("Enter a value.", "--reason")],
    ["a long operator", ["list-ceos", "--company", id, "--operator", "z".repeat(101)], invalid("This text is too long.", "--operator")],
  ])("%s", async (_name, argv, line) => {
    const answer = await cli(argv, undefined, noDatabase);
    expect([answer.code, answer.lines]).toEqual([1, [line]]);
  });

  it.each([
    ["no input at all", undefined, "A value was expected and none was given."],
    ["an empty line", "Zelda Zqx\n\n", "A value was expected and none was given."],
    ["a line too long", `${"z".repeat(1025)}\n`, "A value may have at most 1024 characters."],
    ["two addresses that differ", ceoLines("zqx@example.test", "zqy@example.test"), "The two e-mail addresses do not match."],
    ["a bad address", ceoLines("zqx-at-example"), "Enter a valid email address."],
    ["a name that is only spaces", "   \nzqx@example.test\nzqx@example.test\n", "Enter a value."],
  ])("%s", async (_name, input, message) => {
    const answer = await cli(command("create-first-ceo", id), input, noDatabase);
    expect([answer.code, answer.lines]).toEqual([1, [invalid(message)]]);
  });

  it("a bad new address", async () => {
    const answer = await cli(command("correct-address", id, "--user", id, ...reason), "zqx\nzqx\n", noDatabase);
    expect([answer.code, answer.lines]).toEqual([1, [invalid("Enter a valid email address.")]]);
  });

  it("answers a database it cannot use with exit 2", async () => {
    const answer = await cli(command("list-ceos", id), undefined, noDatabase);
    expect([answer.code, answer.lines.map((line) => line.code)]).toEqual([2, ["STARTUP_FAILED"]]);
  });
});
