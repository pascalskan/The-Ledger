import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { signPlatformToken } from "../auth/jwt";
import { importAuthKeys } from "../auth/keys";
import { createTestPools, loadApiConfig, testDatabase, type TestPools } from "../testing";
import { testKeyEnv } from "../testing/test-env";

// Spawned-process smoke tests: the REAL server/index.ts and server/worker.ts, with the real
// module registry, start (or exit) as expected. They run with an empty working directory, so no
// .env is read, and with a minimal environment.

const root = process.cwd();
// absolute, because the children run in another working directory
const tsxLoader = pathToFileURL(path.join(root, "node_modules", "tsx", "dist", "esm", "index.mjs")).href;
// Windows cannot deliver SIGTERM to a child: the parent asks over IPC, and the child raises the
// event in its own process, so the entry point's own handler runs.
const windows = process.platform === "win32";
const RAISE_SIGTERM = 'data:text/javascript,process.on("message", () => process.emit("SIGTERM"))';

/** Longer than the waits below, so a slow start reports the child's output, not a bare timeout. */
const SPAWN_TEST_TIMEOUT_MS = 90_000;
const WAIT_MS = 40_000;

interface Child {
  readonly process: ChildProcess;
  readonly exited: Promise<number | null>;
  /** What the child has written, with every secret of its environment taken out. */
  output(): string;
  /** The names of the variables whose secret the child has written. */
  leaked(): string[];
}

const SECRET_VARIABLE = /(_URL|PRIVATE_KEY|_SECRET|PASSWORD)$/;

/**
 * Every form in which the secret in one variable could turn up: the value, its JSON escaping, each
 * line of a PEM key, and a URL's password on its own, both encoded and decoded.
 */
function secretForms(value: string): string[] {
  const forms = [value, JSON.stringify(value).slice(1, -1)];
  if (value.includes("\n")) forms.push(...value.split("\n").filter((line) => line.length >= 16 && !line.startsWith("-----")));
  if (URL.canParse(value)) {
    const { password } = new URL(value);
    forms.push(password, decodeURIComponent(password));
  }
  return forms.filter((form) => form !== "");
}

/** Every child that has not exited. Emptied after each test, whatever the test's outcome. */
const live = new Set<Child>();

function kill(child: Child): void {
  if (windows) spawnSync("taskkill", ["/PID", String(child.process.pid), "/T", "/F"]);
  else child.process.kill("SIGKILL");
}

// A failed or timed-out test must not leave a child behind: a stray worker would go on consuming
// other tests' events.
afterEach(async () => {
  await Promise.all(
    [...live].map((child) => {
      kill(child);
      return child.exited;
    }),
  );
});

/**
 * Starts an entry point as ONE process (`node --import tsx file.ts`, not the tsx CLI, which
 * starts a second node process that a kill of the parent would leave running on Linux).
 */
function launch(file: string, env: Record<string, string>): Child {
  const spawned = spawn(
    process.execPath,
    ["--import", tsxLoader, ...(windows ? ["--import", RAISE_SIGTERM] : []), path.resolve(root, file)],
    {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH ?? "", ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...env },
      stdio: ["ignore", "pipe", "pipe", ...(windows ? (["ipc"] as const) : [])],
    },
  );
  // The raw text stays in here: a failing assertion prints whatever it was given.
  let raw = "";
  const secrets = Object.entries(env)
    .filter(([name]) => SECRET_VARIABLE.test(name))
    .flatMap(([name, value]) => secretForms(value).map((form) => ({ name, form })))
    .sort((a, b) => b.form.length - a.form.length);
  const onData = (chunk: Buffer) => (raw += chunk.toString());
  spawned.stdout!.on("data", onData);
  spawned.stderr!.on("data", onData);
  const child: Child = {
    process: spawned,
    // "close", not "exit": by then all output has been read.
    exited: new Promise((resolve) => spawned.on("close", (code) => (live.delete(child), resolve(code)))),
    output: () => secrets.reduce((text, { form }) => text.split(form).join("[redacted]"), raw),
    leaked: () => [...new Set(secrets.filter(({ form }) => raw.includes(form)).map(({ name }) => name))].sort(),
  };
  live.add(child);
  return child;
}

/** The end of the child's output, for an error message. Secrets are removed before the cut. */
const tail = (child: Child) => child.output().slice(-2000);

/** Waits until the child's output matches. Throws, with the output, if it exits or takes too long. */
async function waitFor(child: Child, pattern: RegExp, waitMs = WAIT_MS): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (!pattern.test(child.output())) {
    const gone = child.process.exitCode !== null || child.process.signalCode !== null;
    if (gone || Date.now() > deadline) {
      throw new Error(`no ${pattern} from the child (${gone ? "it exited" : "timed out"}). Output:\n${tail(child)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The child's exit code. A child that does not exit in time is killed, and that is a failure. */
async function exitCodeWithin(child: Child, waitMs: number): Promise<number | null> {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    kill(child);
  }, waitMs);
  const exitCode = await child.exited;
  clearTimeout(timer);
  if (timedOut) throw new Error(`the child did not exit in ${waitMs} ms. Output:\n${tail(child)}`);
  return exitCode;
}

/** For an entry point that is expected to stop by itself. */
async function runToExit(file: string, env: Record<string, string>, waitMs = WAIT_MS) {
  const child = launch(file, env);
  const exitCode = await exitCodeWithin(child, waitMs);
  return { exitCode, output: child.output() };
}

/** Asks the child to stop, as a host does, and returns its exit code. */
async function terminate(child: Child, waitMs = WAIT_MS): Promise<number | null> {
  if (windows) child.process.send("stop");
  else child.process.kill("SIGTERM");
  return exitCodeWithin(child, waitMs);
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const records = (output: string) =>
  output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, any>);

function databaseUrl(role: "app" | "worker"): string {
  const settings = testDatabase()[role];
  return `postgresql://${settings.user}:${encodeURIComponent(settings.password)}@${settings.host}:${settings.port}/${settings.database}`;
}

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

function openConnections(applicationName: string): Promise<number> {
  return pools.owner.withClient(
    async (client) =>
      (await client.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND datname = current_database()", [applicationName]))
        .rows[0].n as number,
  );
}

/** Backends can linger for a moment after their client goes: poll briefly. */
async function expectNoConnections(applicationName: string): Promise<void> {
  await expect.poll(() => openConnections(applicationName), { timeout: 5_000 }).toBe(0);
}

describe("server/index.ts", { timeout: SPAWN_TEST_TIMEOUT_MS }, () => {
  it("starts in frontend-only mode with no configuration, serving /health", async () => {
    const port = await freePort();
    const child = launch("server/index.ts", { NODE_ENV: "development", PORT: String(port) });
    await waitFor(child, /"message":"serving"/);
    const lines = records(child.output());
    expect(lines.filter((l) => l.level === "WARN")).toHaveLength(1);
    expect(lines.find((l) => l.message === "serving")).toMatchObject({ port, mode: "frontend_only" });
  });

  it("starts in full mode, and the registered tenant module answers the status check", async () => {
    const keys = testKeyEnv();
    const port = await freePort();
    const env = { NODE_ENV: "development", PORT: String(port), LEDGER_APP_DATABASE_URL: databaseUrl("app"), ...keys };
    const child = launch("server/index.ts", env);
    await waitFor(child, /"message":"serving"/);
    expect(records(child.output()).find((l) => l.message === "serving")).toMatchObject({ port, mode: "full" });

    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect([health.status, await health.json()]).toEqual([200, { status: "ok", mode: "full" }]);

    const config = loadApiConfig(env, { appDir: os.tmpdir() });
    if (config.mode !== "full") throw new Error("expected full mode");
    const { platform } = await importAuthKeys(config);
    const answerFor = async (companyId: string, user = { sub: randomUUID(), sid: randomUUID() }) => {
      const token = await signPlatformToken({ ...user, company_id: companyId, role: "ceo", email: "ceo@example.test" }, platform);
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/nothing-here`, { headers: { authorization: `Bearer ${token}` } });
      return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
    };
    const company = async (status: "active" | "suspended") => {
      const id = randomUUID();
      await pools.owner.withClient((c) =>
        c.query("INSERT INTO tenant.companies (company_id, name, status) VALUES ($1, 'Entry point test company', $2)", [id, status]),
      );
      return id;
    };
    /** An active CEO with a live session, so that the registered identity module lets the request pass. */
    const signedIn = async (companyId: string) => {
      const user = { sub: randomUUID(), sid: randomUUID() };
      await pools.owner.withClient(async (c) => {
        await c.query(
          "INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at) VALUES ($1, $2, 'Entry point CEO', 'active', now())",
          [user.sub, companyId],
        );
        await c.query("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, 'ceo')", [companyId, user.sub]);
        await c.query(
          `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
           SELECT $1, company_id, $2, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $3`,
          [user.sid, user.sub, companyId],
        );
      });
      return user;
    };
    // an active company passes the status check, and its signed-in user the authority check, so the
    // request reaches the routes; a user that does not exist, and the other companies, do not
    const active = await company("active");
    expect(await answerFor(active, await signedIn(active))).toEqual([404, "NOT_FOUND"]);
    expect(await answerFor(active)).toEqual([401, "UNAUTHENTICATED"]);
    expect(await answerFor(await company("suspended"))).toEqual([403, "TENANT_SUSPENDED"]);
    expect(await answerFor(randomUUID())).toEqual([401, "UNAUTHENTICATED"]);

    expect(child.leaked()).toEqual([]);
    // The API has no shutdown handler yet: it is ended, and must leave nothing behind.
    kill(child);
    await child.exited;
    await expectNoConnections("ledger-api");
  });

  it("exits 1 with one FATAL line naming the four backend variables when production has none", async () => {
    const outcome = await runToExit("server/index.ts", { NODE_ENV: "production" });
    expect(outcome.exitCode).toBe(1);
    const fatal = records(outcome.output).filter((l) => l.level === "FATAL");
    expect(fatal).toHaveLength(1);
    expect(fatal[0]!.variables).toEqual(["LEDGER_APP_DATABASE_URL", "JWT_PRIVATE_KEY", "JWT_PUBLIC_KEY", "PORTAL_JWT_SECRET", "APP_ORIGIN", "TWO_FACTOR_KEYS"]);
    expect(outcome.output).not.toContain('"message":"serving"');
  });
});

describe("server/worker.ts", { timeout: SPAWN_TEST_TIMEOUT_MS }, () => {
  it("exits 1 with one FATAL line naming LEDGER_WORKER_DATABASE_URL when it is missing", async () => {
    const outcome = await runToExit("server/worker.ts", { NODE_ENV: "development" });
    expect(outcome.exitCode).toBe(1);
    const fatal = records(outcome.output).filter((l) => l.level === "FATAL");
    expect(fatal).toHaveLength(1);
    expect(fatal[0]!.variables).toEqual(["LEDGER_WORKER_DATABASE_URL", "APP_ORIGIN"]);
  });

  it("starts in full mode with the registered modules, the owner's variables scrubbed, and stops on SIGTERM", async () => {
    const { migration } = testDatabase();
    const child = launch("server/worker.ts", {
      NODE_ENV: "development",
      LEDGER_WORKER_DATABASE_URL: databaseUrl("worker"),
      APP_ORIGIN: "http://localhost:5000",
      OUTBOX_POLL_INTERVAL_MS: "100",
      // the owner's variables are present, as on Replit; the worker must never use them
      DATABASE_URL: `postgresql://${migration.user}:not-the-owners-password@${migration.host}:${migration.port}/heliumdb`,
      PGUSER: migration.user,
    });
    await waitFor(child, /"message":"worker started"/);
    const started = records(child.output()).find((l) => l.message === "worker started");
    expect(started).toMatchObject({ service: "worker", subscribers: expect.any(Number), tasks: expect.any(Number) });
    expect(started!.instanceId).toMatch(/^.+:\d+:[0-9a-f]{8}$/);

    // it is polling: its connection is what stopping has to close
    await expect.poll(() => openConnections("ledger-worker"), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(await terminate(child)).toBe(0);
    expect(child.output()).toContain('"message":"worker stopped"');
    expect(records(child.output()).filter((l) => l.level === "ERROR" || l.level === "FATAL")).toEqual([]);
    expect(child.leaked()).toEqual([]);
    await expectNoConnections("ledger-worker");
  });
});

describe("the helpers of this file", { timeout: SPAWN_TEST_TIMEOUT_MS }, () => {
  let folder: string;
  let script: string;
  beforeAll(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "ledger-entry-points-"));
    script = path.join(folder, "prints-its-secrets.mjs");
    // writes its secrets in several forms, ignores SIGTERM and never exits
    writeFileSync(
      script,
      `const { LEDGER_APP_DATABASE_URL: url, JWT_PRIVATE_KEY: key, PORTAL_JWT_SECRET: secret } = process.env;
       process.on("SIGTERM", () => {});
       const password = new URL(url).password;
       console.log([url, password, decodeURIComponent(password), key, key.split("\\n")[1], secret, JSON.stringify(process.env)].join("\\n"));
       console.log("ready");
       setInterval(() => {}, 1000);`,
    );
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  // made-up values: if this test fails, what it prints is harmless
  const env = {
    LEDGER_APP_DATABASE_URL: "postgresql://someone:made%40up-password@127.0.0.1:1/nowhere_test",
    JWT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nbWFkZS11cC1rZXktbGluZS1vbmU\n-----END PRIVATE KEY-----\n",
    PORTAL_JWT_SECRET: "made-up-portal-secret",
  };
  const fragments = ["made%40up-password", "made@up-password", "bWFkZS11cC1rZXktbGluZS1vbmU", "made-up-portal-secret"];

  async function messageOf(failing: Promise<unknown>): Promise<string> {
    return failing.then(
      () => {
        throw new Error("expected a failure");
      },
      (error: Error) => error.message,
    );
  }

  function expectNoSecret(message: string): void {
    expect(message).toContain("ready");
    expect(message).toContain("[redacted]");
    for (const fragment of fragments) expect(message).not.toContain(fragment);
  }

  it("waitFor and terminate fail without printing a secret, and say which variables leaked", async () => {
    const child = launch(script, env);
    await waitFor(child, /ready/);
    expect(child.leaked()).toEqual(["JWT_PRIVATE_KEY", "LEDGER_APP_DATABASE_URL", "PORTAL_JWT_SECRET"]);
    expectNoSecret(await messageOf(waitFor(child, /never written/, 200)));
    const stopped = await messageOf(terminate(child, 2_000));
    expect(stopped).toContain("did not exit in 2000 ms");
    expectNoSecret(stopped);
  });

  it("runToExit fails on a child that does not exit, without printing a secret", async () => {
    const message = await messageOf(runToExit(script, env, 8_000));
    expect(message).toContain("did not exit in 8000 ms");
    expectNoSecret(message);
  });
});
