import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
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
  output(): string;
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
    ["--import", tsxLoader, ...(windows ? ["--import", RAISE_SIGTERM] : []), path.join(root, file)],
    {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH ?? "", ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...env },
      stdio: ["ignore", "pipe", "pipe", ...(windows ? (["ipc"] as const) : [])],
    },
  );
  let output = "";
  const onData = (chunk: Buffer) => (output += chunk.toString());
  spawned.stdout!.on("data", onData);
  spawned.stderr!.on("data", onData);
  const child: Child = {
    process: spawned,
    // "close", not "exit": by then all output has been read.
    exited: new Promise((resolve) => spawned.on("close", (code) => (live.delete(child), resolve(code)))),
    output: () => output,
  };
  live.add(child);
  return child;
}

/** Waits until the child's output matches. Throws, with the output, if it exits or takes too long. */
async function waitFor(child: Child, pattern: RegExp): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!pattern.test(child.output())) {
    const gone = child.process.exitCode !== null || child.process.signalCode !== null;
    if (gone || Date.now() > deadline) {
      throw new Error(`no ${pattern} from the child (${gone ? "it exited" : "timed out"}). Output:\n${child.output().slice(-2000)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** For an entry point that is expected to stop by itself. One that does not is killed, and is a failure. */
async function runToExit(
  file: string,
  env: Record<string, string>,
  waitMs = WAIT_MS,
): Promise<{ output: string; exitCode: number | null }> {
  const child = launch(file, env);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    kill(child);
  }, waitMs);
  const exitCode = await child.exited;
  clearTimeout(timer);
  if (timedOut) throw new Error(`${file} did not exit in ${waitMs} ms. Output:\n${child.output().slice(-2000)}`);
  return { output: child.output(), exitCode };
}

/** Asks the child to stop, as a host does, and returns its exit code. */
async function terminate(child: Child): Promise<number | null> {
  if (windows) child.process.send("stop");
  else child.process.kill("SIGTERM");
  return child.exited;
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

/** Backends can linger for a moment after their client goes: poll briefly. */
async function expectNoConnections(applicationName: string): Promise<void> {
  await expect
    .poll(
      () =>
        pools.owner.withClient(
          async (client) =>
            (await client.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND datname = current_database()", [applicationName]))
              .rows[0].n as number,
        ),
      { timeout: 5_000 },
    )
    .toBe(0);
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
    const answerFor = async (companyId: string) => {
      const token = await signPlatformToken({ sub: randomUUID(), company_id: companyId, role: "ceo", email: "ceo@example.test" }, platform);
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
    // an active company passes the check and finds no route; the others are stopped by it
    expect(await answerFor(await company("active"))).toEqual([404, "NOT_FOUND"]);
    expect(await answerFor(await company("suspended"))).toEqual([403, "TENANT_SUSPENDED"]);
    expect(await answerFor(randomUUID())).toEqual([401, "UNAUTHENTICATED"]);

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
    expect(fatal[0]!.variables).toEqual(["LEDGER_APP_DATABASE_URL", "JWT_PRIVATE_KEY", "JWT_PUBLIC_KEY", "PORTAL_JWT_SECRET"]);
    expect(outcome.output).not.toContain('"message":"serving"');
  });
});

describe("server/worker.ts", { timeout: SPAWN_TEST_TIMEOUT_MS }, () => {
  it("exits 1 with one FATAL line naming LEDGER_WORKER_DATABASE_URL when it is missing", async () => {
    const outcome = await runToExit("server/worker.ts", { NODE_ENV: "development" });
    expect(outcome.exitCode).toBe(1);
    const fatal = records(outcome.output).filter((l) => l.level === "FATAL");
    expect(fatal).toHaveLength(1);
    expect(fatal[0]!.variables).toEqual(["LEDGER_WORKER_DATABASE_URL"]);
  });

  it("starts in full mode with the registered modules, the owner's variables scrubbed, and stops on SIGTERM", async () => {
    const { worker, migration } = testDatabase();
    const child = launch("server/worker.ts", {
      NODE_ENV: "development",
      LEDGER_WORKER_DATABASE_URL: databaseUrl("worker"),
      OUTBOX_POLL_INTERVAL_MS: "100",
      // the owner's variables are present, as on Replit; the worker must never use them
      DATABASE_URL: `postgresql://${migration.user}:x@${migration.host}:${migration.port}/heliumdb`,
      PGUSER: migration.user,
    });
    await waitFor(child, /"message":"worker started"/);
    const started = records(child.output()).find((l) => l.message === "worker started");
    expect(started).toMatchObject({ service: "worker", subscribers: expect.any(Number) });
    expect(started!.instanceId).toMatch(/^.+:\d+:[0-9a-f]{8}$/);

    // let it poll, so a connection is open
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await terminate(child)).toBe(0);
    expect(child.output()).toContain('"message":"worker stopped"');
    expect(records(child.output()).filter((l) => l.level === "ERROR" || l.level === "FATAL")).toEqual([]);
    expect(child.output()).not.toContain(worker.password);
    await expectNoConnections("ledger-worker");
  });
});
