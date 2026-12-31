import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build as esbuild } from "esbuild";
import express from "express";
import type { Request } from "express";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createErrorHandler } from "../errors/error-handler";
import { ClientGoneError, ServiceBusyError } from "../errors/platform-errors";
import { createLogger } from "../logging/logger";
import type { PasswordTurn } from "../registry/capabilities";
import { passwordWorkerBuild } from "../../../script/build";
import { createPasswordThreads } from "./password-threads";
import { createPasswords, PASSWORD_TURN_LIMIT_MS, type PasswordEngine, type PasswordService, type PasswordsOptions } from "./passwords";

// PA2-12, G2-223 to G2-225, and the queue rules of Phase 0 §4.11.3(g).

const MARKER = "marker-password-4f9c";
const folder = mkdtempSync(path.join(os.tmpdir(), "ledger-passwords-"));
const flag = path.join(folder, "broken");

/** A stand-in thread whose password names its misbehaviour. */
const faulty = path.join(folder, "faulty-worker.cjs");
writeFileSync(
  faulty,
  `const { parentPort } = require("node:worker_threads");
if (require("node:fs").existsSync(${JSON.stringify(flag)})) process.exit(1);
parentPort.on("message", ({ id, password, hash }) => {
  if (password.startsWith("throw")) throw new Error(password);
  if (password.startsWith("exit")) process.exit(1);
  if (password.startsWith("hang")) { for (;;) {} }
  if (password.startsWith("slow")) return setTimeout(() => parentPort.postMessage({ id, result: true }), 2000);
  if (password.startsWith("says-failed")) return parentPort.postMessage({ id, failed: true });
  if (password === "environment") return parentPort.postMessage({ id, result: JSON.stringify(Object.keys(process.env)) });
  if (password === "truthy") return parentPort.postMessage({ id, result: "true" });
  parentPort.postMessage({ id, result: hash === undefined ? "hashed" : password === "right" });
});
`,
);

function capture() {
  const lines: string[] = [];
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (c: string) => void lines.push(c) } });
  return { lines, logger, messages: () => lines.map((l) => JSON.parse(l).message as string) };
}

const services: PasswordService[] = [];
function service(options: Omit<PasswordsOptions, "logger"> = {}) {
  const log = capture();
  const made = createPasswords({ logger: log.logger, ...options });
  services.push(made);
  return { ...made, ...log };
}

afterEach(async () => {
  vi.useRealTimers();
  if (existsSync(flag)) unlinkSync(flag);
  await Promise.all(services.splice(0).map((s) => s.close()));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const caught = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected a failure");
    },
    (error: unknown) => error as Error,
  );

describe("real threads (G2-223)", { timeout: 60_000 }, () => {
  it("hashes at cost 12, then compares right, wrong and with no hash", async () => {
    const { passwords, start, messages } = service({ threads: 2 });
    await start();
    const hash = await passwords.withTurn(undefined, (turn) => turn.hash(MARKER));
    expect(hash).toMatch(/^\$2b\$12\$/);
    const compare = (password: string, against: string | null) => passwords.withTurn(undefined, (turn) => turn.compare(password, against));
    await expect(compare(MARKER, hash)).resolves.toBe(true);
    await expect(compare("wrong", hash)).resolves.toBe(false);
    await expect(compare(MARKER, null)).resolves.toBe(false);
    expect(messages().filter((m) => m === "password_thread_failed")).toEqual([]);
  });
});

describe("a failing thread (G2-223, G2-225)", { timeout: 60_000 }, () => {
  const threadOptions = { file: faulty, jobLimitMs: 2000 };

  it.each(["throw", "exit", "hang", "says-failed"])("%s: SERVICE_BUSY, never true, and the next job works", async (fault) => {
    const { passwords, start, lines, messages } = service({ threads: 1, threadOptions });
    await start();
    const compare = (password: string) => passwords.withTurn(undefined, (turn) => turn.compare(password, "h"));
    const error = await caught(compare(`${fault}:${MARKER}`));
    expect(error).toBeInstanceOf(ServiceBusyError);
    expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toContain(MARKER);
    expect(error.cause).toBeUndefined();
    await expect(compare("right")).resolves.toBe(true);
    expect(messages().filter((m) => m === "password_thread_failed")).toHaveLength(fault === "says-failed" ? 0 : 1);
    expect(lines.join("")).not.toContain(MARKER);
  });

  it("answers true for the boolean true alone", async () => {
    const { passwords } = service({ threads: 1, threadOptions });
    await expect(passwords.withTurn(undefined, (turn) => turn.compare("truthy", "h"))).resolves.toBe(false);
  });

  it("gives a thread an empty environment", async () => {
    const { passwords } = service({ threads: 1, threadOptions });
    await expect(passwords.withTurn(undefined, (turn) => turn.hash("environment"))).resolves.toBe("[]");
  });

  it("tries to replace at most once a second while that fails, and recovers", async () => {
    const { passwords, start, messages } = service({ threads: 1, threadOptions });
    await start();
    writeFileSync(flag, "");
    const compare = (password: string) => passwords.withTurn(undefined, (turn) => turn.compare(password, "h"));
    const failures = () => messages().filter((m) => m === "password_thread_failed").length;
    const from = performance.now();
    await expect(compare("exit")).rejects.toBeInstanceOf(ServiceBusyError);
    // The job's failure, the replacement made at once, and then the next one, a second after that:
    // however slow the host, the third cannot come sooner.
    await vi.waitFor(() => expect(failures()).toBeGreaterThanOrEqual(3), { timeout: 20_000, interval: 20 });
    expect(performance.now() - from).toBeGreaterThanOrEqual(900);
    unlinkSync(flag);
    await vi.waitFor(async () => expect(await compare("right")).toBe(true), { timeout: 10_000, interval: 200 });
  });

  it("no thread can start: start rejects, and a turn is SERVICE_BUSY without calling work", async () => {
    const { passwords, start } = service({ threads: 2, threadOptions: { file: path.join(folder, "missing.cjs") } });
    await expect(start()).rejects.toThrow("No password thread");
    const work = vi.fn(async () => undefined);
    await expect(passwords.withTurn(undefined, work)).rejects.toBeInstanceOf(ServiceBusyError);
    expect(work).not.toHaveBeenCalled();
  });
});

describe("a job that waited for its thread", { timeout: 60_000 }, () => {
  it("is refused at its limit without ending the thread, which finishes before it takes another", async () => {
    const log = capture();
    const pool = createPasswordThreads({ size: 1, logger: log.logger, file: faulty, jobLimitMs: 3000 });
    try {
      await pool.start();
      const first = pool.run({ password: "slow one", hash: "h" }).answer;
      // Taken only when the first ends, at 2 s: its limit passes at 3 s, the thread's at 5 s.
      const second = pool.run({ password: "slow two", hash: "h" });
      let over = false;
      void second.ended.then(() => (over = true));
      await expect(first).resolves.toBe(true);
      await expect(second.answer).rejects.toThrow("Password work failed");
      await settle();
      expect(over).toBe(false); // the caller has its answer, the thread is still on the job
      await second.ended;
      await expect(pool.run({ password: "right", hash: "h" }).answer).resolves.toBe(true);
      expect(log.messages()).not.toContain("password_thread_failed");
    } finally {
      await pool.close();
    }
  });
});

describe("a turn lasts as long as a thread's work", () => {
  it("answers the caller at the job's limit and grants the next turn only when the thread is done", async () => {
    let end!: () => void;
    const runs: string[] = [];
    const createThreads: PasswordsOptions["createThreads"] = () => ({
      start: async () => ({ hashMs: 200, decoy: "d" }),
      run: ({ password }) => {
        runs.push(password);
        // The first job is refused at its limit while its thread works on.
        return password === "late"
          ? { answer: Promise.reject(new Error("limit")), ended: new Promise<void>((resolve) => (end = resolve)) }
          : { answer: Promise.resolve(true), ended: Promise.resolve() };
      },
      working: () => true,
      close: async () => undefined,
    });
    const { passwords } = service({ threads: 1, createThreads });
    await expect(passwords.withTurn(undefined, (turn) => turn.compare("late", "h"))).rejects.toBeInstanceOf(ServiceBusyError);
    const next = passwords.withTurn(undefined, (turn) => turn.compare("next", "h"));
    await settle();
    await settle();
    expect(runs).toEqual(["late"]);
    end();
    await expect(next).resolves.toBe(true);
    expect(runs).toEqual(["late", "next"]);
  });
});

describe("a turn's ceiling", () => {
  const never = () => new Promise<never>(() => undefined);
  const expiredWarnings = (messages: string[]) => messages.filter((m) => m === "password_turn_expired").length;

  it("two works that never settle give up their turns at 30 s, and a third call works", async () => {
    const { passwords, start, messages } = service({ engine: { threads: 2, hashMs: 200, hash: async () => "hashed", compare: async () => true } });
    await start();
    vi.useFakeTimers();
    const stuck = [caught(passwords.withTurn(undefined, never)), caught(passwords.withTurn(undefined, never))];
    await vi.advanceTimersByTimeAsync(PASSWORD_TURN_LIMIT_MS - 1);
    expect(expiredWarnings(messages())).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    for (const one of stuck) expect(await one).toBeInstanceOf(ServiceBusyError);
    expect(expiredWarnings(messages())).toBe(2);
    await expect(passwords.withTurn(undefined, (turn) => turn.hash("p"))).resolves.toBe("hashed");
  });

  it("a job running at the ceiling keeps the turn until it ends, and the turn is released once", async () => {
    const { engine, held } = heldEngine();
    const { passwords, start } = service({ engine });
    await start();
    vi.useFakeTimers();
    let kept!: PasswordTurn;
    let fail!: (error: Error) => void;
    const first = caught(
      passwords.withTurn(undefined, async (turn) => {
        kept = turn;
        void turn.compare("p", "h");
        await new Promise<never>((_, reject) => (fail = reject));
      }),
    );
    await vi.advanceTimersByTimeAsync(PASSWORD_TURN_LIMIT_MS);
    expect(await first).toBeInstanceOf(ServiceBusyError);
    await expect(kept.compare("p", "h")).rejects.toThrow("one job");

    const second = passwords.withTurn(undefined, (turn) => turn.compare("p", "h"));
    await vi.advanceTimersByTimeAsync(0);
    expect(held).toHaveLength(1); // the running job still has the one turn
    held[0]!(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(held).toHaveLength(2);
    // A late rejection of the expired work is handled and releases nothing more.
    fail(new Error("late"));
    const third = passwords.withTurn(undefined, (turn) => turn.compare("p", "h"));
    await vi.advanceTimersByTimeAsync(0);
    expect(held).toHaveLength(2);
    held[1]!(true);
    await vi.advanceTimersByTimeAsync(0);
    held[2]!(true);
    await expect(Promise.all([second, third])).resolves.toEqual([true, true]);
  });
});

/** An engine whose jobs wait until released. */
function heldEngine(threads = 1, hashMs = 200) {
  const held: ((result: boolean) => void)[] = [];
  const engine: PasswordEngine = {
    threads,
    hashMs,
    hash: async () => "hashed",
    compare: () => new Promise<boolean>((resolve) => held.push(resolve)),
  };
  return { engine, held };
}

function fakeRequest() {
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableFinished: false, closed: false });
  const drop = () => {
    res.destroyed = true;
    res.closed = true;
    res.emit("close");
  };
  return { req: { res } as unknown as Request, res, drop };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("the password_queue_full line", () => {
  /** One thread, held: one turn at work and every waiting place taken. */
  async function full() {
    const { engine } = heldEngine();
    const made = service({ engine });
    await made.start();
    vi.useFakeTimers();
    const clients = Array.from({ length: 41 }, () => fakeRequest());
    for (const client of clients) void made.passwords.withTurn(client.req, (turn) => turn.compare("p", "h")).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    const refuse = () => caught(made.passwords.withTurn(undefined, async () => undefined));
    const written = () => made.lines.map((l) => JSON.parse(l)).filter((l) => l.message === "password_queue_full");
    return { ...made, clients, refuse, written };
  }

  it("is written when the queue refuses, with no request data", async () => {
    const { refuse, written } = await full();
    expect(written()).toEqual([]);
    expect(await refuse()).toBeInstanceOf(ServiceBusyError);
    expect(written()).toEqual([
      expect.objectContaining({ level: "WARN", suppressed: 0 }),
    ]);
    expect(Object.keys(written()[0]).sort()).toEqual(["level", "message", "service", "suppressed", "timestamp"]);
  });

  it("is written when a wait ends", async () => {
    const { written } = await full();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(written()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(written()).toEqual([expect.objectContaining({ suppressed: 0 })]); // once, for forty waits that ended
  });

  it("is written at most once a minute: nothing at 59 s, again at 61 s with the number held back", async () => {
    const { refuse, written } = await full();
    let at = 5_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => at);
    try {
      await refuse();
      at += 59_000;
      await refuse();
      expect(written()).toEqual([expect.objectContaining({ suppressed: 0 })]);
      at += 2_000;
      await refuse();
      expect(written()).toEqual([
        expect.objectContaining({ suppressed: 0 }),
        expect.objectContaining({ suppressed: 1 }),
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it("is not written for a client that leaves the queue (G2-227)", async () => {
    const { clients, written } = await full();
    for (const client of clients.slice(1)) client.drop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(written()).toEqual([]);
  });
});

describe("the queue", () => {
  it("holds 40 waiters for one thread at 200 ms, refuses one more, and serves in order", async () => {
    const { engine, held } = heldEngine();
    const { passwords, messages } = service({ engine });
    const order: number[] = [];
    const turns = Array.from({ length: 41 }, (_, i) =>
      passwords.withTurn(undefined, (turn) => {
        order.push(i);
        return turn.compare("p", "h");
      }),
    );
    await settle();
    const work = vi.fn(async () => undefined);
    await expect(passwords.withTurn(undefined, work)).rejects.toBeInstanceOf(ServiceBusyError);
    expect(work).not.toHaveBeenCalled();
    expect(order).toEqual([0]);
    for (let i = 0; i < 41; i++) {
      held[i]!(true);
      await settle();
    }
    await expect(Promise.all(turns)).resolves.toHaveLength(41);
    expect(order).toEqual(Array.from({ length: 41 }, (_, i) => i));
    expect(messages()).not.toContain("password_threads_slow");
  });

  it("refuses a waiter after 10 seconds, without calling its work", async () => {
    const { engine, held } = heldEngine();
    const { passwords, start } = service({ engine });
    await start();
    vi.useFakeTimers();
    const first = passwords.withTurn(undefined, (turn) => turn.compare("p", "h"));
    await vi.advanceTimersByTimeAsync(0);
    const work = vi.fn(async () => undefined);
    const second = caught(passwords.withTurn(undefined, work));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await second).toBeInstanceOf(ServiceBusyError);
    held[0]!(true);
    await first;
    expect(work).not.toHaveBeenCalled();
  });

  it("on a slow host keeps 20 places, waits longer and warns once", async () => {
    const { engine } = heldEngine(1, 1000);
    const { passwords, start, messages } = service({ engine });
    await start();
    await start();
    expect(messages().filter((m) => m === "password_threads_slow")).toHaveLength(1);
    // Never answered: on a loaded host its 30 seconds can end while the file still runs.
    void passwords.withTurn(undefined, (turn) => turn.compare("p", "h")).catch(() => undefined);
    await settle();
    const waiting = Array.from({ length: 20 }, () => passwords.withTurn(undefined, async () => undefined));
    for (const one of waiting) one.catch(() => undefined);
    await expect(passwords.withTurn(undefined, async () => undefined)).rejects.toBeInstanceOf(ServiceBusyError);
  });

  it("on a slow host a waiter is still queued at 10 seconds and refused at 25", async () => {
    const { engine, held } = heldEngine(1, 1000);
    const { passwords, start } = service({ engine });
    await start();
    vi.useFakeTimers();
    const first = passwords.withTurn(undefined, (turn) => turn.compare("p", "h"));
    await vi.advanceTimersByTimeAsync(0);
    let outcome: unknown = "queued";
    const second = passwords.withTurn(undefined, async () => "ran").catch((error: unknown) => (outcome = error));
    await vi.advanceTimersByTimeAsync(24_999);
    expect(outcome).toBe("queued");
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(outcome).toBeInstanceOf(ServiceBusyError);
    held[0]!(true);
    await first;
  });

  it("a turn does one job; a second call, or a call after it ended, starts none", async () => {
    const compare = vi.fn(async () => true);
    const { passwords } = service({ engine: { threads: 1, hashMs: 200, hash: async () => "x", compare } });
    let kept!: { compare(p: string, h: string): Promise<boolean> };
    await passwords.withTurn(undefined, async (turn) => {
      kept = turn;
      await turn.compare("p", "h");
      await expect(turn.compare("p", "h")).rejects.toThrow("one job");
      await expect(turn.hash("p")).rejects.toThrow("one job");
    });
    await expect(kept.compare("p", "h")).rejects.toThrow("one job");
    await passwords.withTurn(undefined, async (turn) => {
      kept = turn;
    });
    await expect(kept.compare("p", "h")).rejects.toThrow("one job");
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("releases the turn when work throws, and keeps it while an unawaited job runs", async () => {
    const { engine, held } = heldEngine();
    const { passwords } = service({ engine });
    await expect(
      passwords.withTurn(undefined, async () => {
        throw new Error("lock timeout");
      }),
    ).rejects.toThrow("lock timeout");
    await passwords.withTurn(undefined, async (turn) => void turn.compare("p", "h"));
    const next = vi.fn(async () => "ran");
    const waiting = passwords.withTurn(undefined, next);
    await settle();
    expect(next).not.toHaveBeenCalled();
    held[0]!(true);
    await expect(waiting).resolves.toBe("ran");
  });

  it("turns any engine failure into SERVICE_BUSY with nothing of the password", async () => {
    const { passwords } = service({
      engine: {
        threads: 1,
        hashMs: 200,
        hash: async (p) => {
          throw new Error(p);
        },
        compare: async () => true,
      },
    });
    const error = await caught(passwords.withTurn(undefined, (turn) => turn.hash(MARKER)));
    expect(error).toBeInstanceOf(ServiceBusyError);
    expect(`${error.message} ${error.stack}`).not.toContain(MARKER);
  });

  it("drops a waiter whose response closes: no work, and its place is free", async () => {
    const { engine, held } = heldEngine(1, 1000);
    const { passwords } = service({ engine });
    // Never answered: on a loaded host its 30 seconds can end while the file still runs.
    void passwords.withTurn(undefined, (turn) => turn.compare("p", "h")).catch(() => undefined);
    await settle();
    const gone = fakeRequest();
    const work = vi.fn(async () => undefined);
    const dropped = caught(passwords.withTurn(gone.req, work));
    const others = Array.from({ length: 19 }, () => passwords.withTurn(undefined, async () => undefined));
    await settle();
    gone.drop();
    expect(await dropped).toBeInstanceOf(ClientGoneError);
    const taken = vi.fn(async () => undefined);
    const last = passwords.withTurn(undefined, taken); // takes the freed twentieth place
    held[0]!(true);
    await Promise.all([...others, last]);
    expect(work).not.toHaveBeenCalled();
    expect(taken).toHaveBeenCalled();
    expect(gone.res.listenerCount("close")).toBe(0);
  });

  it("refuses a request that has already closed, and never drops a caller with no request", async () => {
    const { engine, held } = heldEngine();
    const { passwords } = service({ engine });
    const closed = fakeRequest();
    closed.drop();
    const work = vi.fn(async () => undefined);
    await expect(passwords.withTurn(closed.req, work)).rejects.toBeInstanceOf(ClientGoneError);
    expect(work).not.toHaveBeenCalled();
    // Never answered: on a loaded host its 30 seconds can end while the file still runs.
    void passwords.withTurn(undefined, (turn) => turn.compare("p", "h")).catch(() => undefined);
    await settle();
    const noRequest = passwords.withTurn(undefined, async () => "served");
    held[0]!(true);
    await expect(noRequest).resolves.toBe("served");
    await expect(passwords.withTurn({} as Request, work)).rejects.toThrow("response");
  });

  it("the error handler answers SERVICE_BUSY with Retry-After, and says nothing of a gone client", async () => {
    const log = capture();
    const app = express();
    app.get("/busy", () => {
      throw new ServiceBusyError();
    });
    app.get("/gone", (_req, res, next) => {
      next(new ClientGoneError());
      expect(res.headersSent).toBe(false);
      res.status(299).end(); // the handler wrote nothing, so this still can
    });
    app.use(createErrorHandler(log.logger));
    const busy = await request(app).get("/busy");
    expect([busy.status, busy.headers["retry-after"], busy.body.error.code]).toEqual([503, "5", "SERVICE_BUSY"]);
    log.lines.length = 0;
    expect((await request(app).get("/gone")).status).toBe(299);
    expect(log.lines).toEqual([]);
  });
});

describe("the thread file and the process (G2-224, G2-225)", { timeout: 120_000 }, () => {
  const source = path.resolve("server/platform/auth/password-worker.cjs");

  it("requires node:worker_threads and bcryptjs only", () => {
    const required = [...readFileSync(source, "utf8").matchAll(/require\(([^)]*)\)|\bimport\b/g)].map((m) => m[1]);
    expect(required).toEqual(['"node:worker_threads"', '"bcryptjs"']);
  });

  const program = (from: string) => `
import { createPasswords } from ${JSON.stringify(from)};
async function main() {
  const { passwords } = createPasswords({ logger: { warn() {} }, threads: 2 });
  const hash = await passwords.withTurn(undefined, (turn) => turn.hash("a password"));
  process.stdout.write(String(await passwords.withTurn(undefined, (turn) => turn.compare("a password", hash))));
}
main();
`;

  it("a process that starts only the threads ends by itself", async () => {
    const script = path.join(folder, "only-threads.mts");
    writeFileSync(script, program(pathToFileURL(path.resolve("server/platform/auth/passwords.ts")).href));
    const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let errors = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (errors += chunk));
    // "close" and not "exit": only then has everything it wrote been read. Killed at the limit, the code is null.
    const code = await new Promise<number | null>((resolve) => {
      const limit = setTimeout(() => child.kill(), 100_000);
      child.on("close", (exit) => {
        clearTimeout(limit);
        resolve(exit);
      });
    });
    expect([code, out], errors).toEqual([0, "true"]);
  });

  it("works bundled, from password-worker.cjs beside the bundle and with no node_modules", async () => {
    const entry = path.join(folder, "entry.mts");
    writeFileSync(entry, program(path.resolve("server/platform/auth/passwords.ts").replace(/\\/g, "/")));
    const dist = path.join(folder, "dist");
    const shared = { platform: "node" as const, bundle: true, format: "cjs" as const, logLevel: "silent" as const, nodePaths: [path.resolve("node_modules")] };
    await esbuild({ ...shared, entryPoints: [entry], outfile: path.join(dist, "index.cjs") });
    // The worker as the production build makes it, written here instead of into dist/.
    expect(passwordWorkerBuild.entryPoints).toEqual(["server/platform/auth/password-worker.cjs"]);
    await esbuild({
      ...passwordWorkerBuild,
      nodePaths: shared.nodePaths,
      logLevel: "silent",
      outfile: path.join(dist, "password-worker.cjs"),
    });
    const run = spawnSync(process.execPath, [path.join(dist, "index.cjs")], { cwd: dist, encoding: "utf8", timeout: 60_000 });
    expect([run.status, run.stdout]).toEqual([0, "true"]);
    expect(passwordWorkerBuild.outfile).toBe("dist/password-worker.cjs");
  });
});

describe("a limited share of the queue (PA6a-08)", () => {
  const busy = async (promise: Promise<unknown>) => expect(await caught(promise)).toBeInstanceOf(ServiceBusyError);
  const compare = (passwords: PasswordService["passwords"], req?: Request) =>
    passwords.withTurn(req, (turn) => turn.compare("p", "h"));

  it("holds at most its places, waiting or working, and leaves the rest of the queue alone", async () => {
    const { engine, held } = heldEngine(1);
    const made = service({ engine });
    await made.start();
    const portal = made.limited(5);
    // made together, before anything has been awaited
    const calls = Array.from({ length: 5 }, () => compare(portal));
    await busy(compare(portal));
    const staff = compare(made.passwords);
    await settle();
    expect(held).toHaveLength(1);
    for (let done = 0; done < 6; done += 1) {
      held.shift()!(true);
      await settle();
    }
    await expect(Promise.all([...calls, staff])).resolves.toEqual(Array(6).fill(true));
    // every place came back
    const again = Array.from({ length: 5 }, () => compare(portal));
    for (let done = 0; done < 5; done += 1) {
      await settle();
      held.shift()!(false);
    }
    await expect(Promise.all(again)).resolves.toEqual(Array(5).fill(false));
  });

  it("keeps a place while a job is still working after the caller has gone on", async () => {
    const { engine, held } = heldEngine(1);
    const made = service({ engine });
    await made.start();
    const portal = made.limited(1);
    // the work returns without waiting for its job
    await portal.withTurn(undefined, async (turn) => void turn.compare("p", "h"));
    await busy(compare(portal));
    held.shift()!(true);
    await settle();
    const next = compare(portal);
    await settle();
    held.shift()!(true);
    await expect(next).resolves.toBe(true);
  });

  it("gets its place back from a waiter that leaves and from a wait that ends", async () => {
    const { engine, held } = heldEngine(1);
    const made = service({ engine });
    await made.start();
    vi.useFakeTimers();
    const working = compare(made.passwords);
    const portal = made.limited(1);
    const client = fakeRequest();
    const left = caught(compare(portal, client.req));
    await vi.advanceTimersByTimeAsync(0);
    client.drop();
    expect(await left).toBeInstanceOf(ClientGoneError);
    const waited = caught(compare(portal));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waited).toBeInstanceOf(ServiceBusyError);
    const last = compare(portal);
    await vi.advanceTimersByTimeAsync(0);
    held.shift()!(true);
    await vi.advanceTimersByTimeAsync(0);
    held.shift()!(true);
    await expect(Promise.all([working, last])).resolves.toEqual([true, true]);
  });
});
