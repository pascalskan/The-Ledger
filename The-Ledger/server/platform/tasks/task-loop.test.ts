import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { assertLiveContext, type ExecutionContext } from "../context/execution-context";
import type { DbPool } from "../db/client";
import type { RunOptions, UnitOfWorkRunner } from "../db/unit-of-work";
import { ContextExpiredError, NestedUnitOfWorkError } from "../errors/platform-errors";
import { createLogger } from "../logging/logger";
import { createTaskLoop, TASK_LOCK_TIMEOUT_MS, TASK_STOP_TIMEOUT_MS, type TaskLoop } from "./task-loop";
import type { WorkerTask, WorkerTaskJob } from "./types";

// Phase 6 spec §4.1, without a database: a pool that answers the company read, and a runner that
// records what it was asked.

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

function world(companies: string[] = [A, B]) {
  const state = {
    checkedOut: 0,
    reads: 0,
    readFails: false,
    companies,
    /** What a company read waits for before it answers. */
    readHeld: undefined as Promise<void> | undefined,
  };
  const pool: DbPool = {
    role: "ledger_worker",
    async withClient(work) {
      state.checkedOut++;
      try {
        return await work({
          query: async (_sql: string, [after]: [string | null]) => {
            state.reads++;
            await state.readHeld;
            if (state.readFails) throw new Error("the database is away");
            const next = state.companies.find((id) => after === null || id > after);
            return { rows: next === undefined ? [] : [{ company_id: next }] };
          },
        } as never);
      } finally {
        state.checkedOut--;
      }
    },
    end: async () => undefined,
  };
  const units: { module: string; context: ExecutionContext; options: RunOptions | undefined }[] = [];
  const runner: UnitOfWorkRunner = {
    async run(module, context, work, options) {
      assertLiveContext(context);
      units.push({ module, context, options });
      return work({ context } as never);
    },
    forModule: () => {
      throw new Error("not used");
    },
  };
  const lines: string[] = [];
  const logger = createLogger({ service: "worker", level: "info", destination: { write: (c: string) => void lines.push(c) } });
  const loopOf = (tasks: WorkerTask[], stopTimeoutMs?: number): TaskLoop =>
    createTaskLoop({
      tasks: tasks.map((task) => ({ module: "probe", task })),
      pool,
      runner,
      logger,
      ...(stopTimeoutMs === undefined ? {} : { stopTimeoutMs }),
    });
  const messages = () => lines.map((line) => (JSON.parse(line) as { message: string }).message);
  return { state, units, loopOf, messages };
}

const task = (name: string, run: WorkerTask["run"], everyMs = 60_000): WorkerTask => ({ name, everyMs, run });

describe("one pass of a task", () => {
  it("runs each company in turn, with a system context and no causation, units bound to the module with a lock timeout", async () => {
    const w = world();
    const jobs: WorkerTaskJob[] = [];
    const loop = w.loopOf([
      task("probe.send", async (job) => {
        jobs.push(job);
        expect(w.units).toHaveLength(jobs.length - 1);
        await job.runInTransaction(job.context, async () => undefined);
      }),
    ]);

    await expect(loop.runOnce("probe.send")).resolves.toEqual({ ran: [A, B], failed: [] });
    expect(jobs.map((job) => job.companyId)).toEqual([A, B]);
    for (const job of jobs) {
      expect(job.context.companyId).toBe(job.companyId);
      expect(job.context.actor).toEqual({ kind: "system", component: "probe.send" });
      expect(job.context.causation).toBeNull();
      expect(job.context.runId).toBeDefined();
      expect(job.stopSignal.aborted).toBe(false);
    }
    expect(jobs[0]!.context.runId).not.toBe(jobs[1]!.context.runId);
    expect(w.units.map((u) => [u.module, u.options?.lockTimeoutMs])).toEqual([
      ["probe", TASK_LOCK_TIMEOUT_MS],
      ["probe", TASK_LOCK_TIMEOUT_MS],
    ]);
    expect(TASK_LOCK_TIMEOUT_MS).toBe(5000);
  });

  it("holds no connection while a run is between units", async () => {
    const w = world([A]);
    const held: number[] = [];
    await w.loopOf([task("probe.send", async () => void held.push(w.state.checkedOut))]).runOnce("probe.send");
    expect(held).toEqual([0]);
    expect(w.state.checkedOut).toBe(0);
  });

  it("opens one unit at a time", async () => {
    const w = world([A]);
    let second: unknown;
    await w.loopOf([
      task("probe.send", async (job) => {
        const gate = deferred();
        const first = job.runInTransaction(job.context, () => gate.promise);
        second = await job.runInTransaction(job.context, async () => "opened").catch((error: unknown) => error);
        gate.resolve();
        await first;
        await job.runInTransaction(job.context, async () => undefined);
      }),
    ]).runOnce("probe.send");
    expect(second).toBeInstanceOf(NestedUnitOfWorkError);
    expect(w.units).toHaveLength(2);
  });

  it("refuses a unit once the run has ended", async () => {
    const w = world([A]);
    let kept: WorkerTaskJob | undefined;
    await w.loopOf([task("probe.send", async (job) => void (kept = job))]).runOnce("probe.send");
    await expect(kept!.runInTransaction(kept!.context, async () => undefined)).rejects.toThrow(ContextExpiredError);
    expect(() => assertLiveContext(kept!.context)).toThrow(ContextExpiredError);
    expect(w.units).toHaveLength(0);
  });

  it("refuses an ended run's runInTransaction even with a later run's live context", async () => {
    const w = world();
    let earlier: WorkerTaskJob | undefined;
    let refusal: unknown;
    await w.loopOf([
      task("probe.send", async (job) => {
        if (earlier === undefined) return void (earlier = job);
        refusal = await earlier.runInTransaction(job.context, async () => "opened").catch((error: unknown) => error);
      }),
    ]).runOnce("probe.send");
    expect(refusal).toBeInstanceOf(ContextExpiredError);
    expect(w.units).toHaveLength(0);
  });

  it("waits for a unit the run did not await before the next company", async () => {
    const w = world();
    const gate = deferred();
    const started: string[] = [];
    let late: unknown;
    const passed = w.loopOf([
      task("probe.send", async (job) => {
        started.push(job.companyId);
        if (job.companyId !== A) return;
        void job.runInTransaction(job.context, async () => {
          await gate.promise;
          // Still live, although run has returned.
          late = assertLiveContext(job.context);
        }).catch((error: unknown) => (late = error));
      }),
    ]).runOnce("probe.send");
    await sleep(20);
    expect(started).toEqual([A]);
    gate.resolve();
    await expect(passed).resolves.toEqual({ ran: [A, B], failed: [A] });
    expect(late).toBeUndefined();
    expect(started).toEqual([A, B]);
    expect(w.messages()).toContain("Worker task returned with a unit still open");
  });

  it("does not leave a unit nobody awaited, failed or refused, unhandled", async () => {
    const w = world([A]);
    await w.loopOf([
      task("probe.send", async (job) => {
        void job.runInTransaction(job.context, async () => {
          await sleep(10);
          throw new Error("lock timeout");
        });
        void job.runInTransaction(job.context, async () => undefined);
      }),
    ]).runOnce("probe.send");
    // Vitest fails the run on an unhandled rejection, which is reported a turn later.
    await sleep(20);
    // Nobody saw the errors, so the log has them: the failed unit and the refused one.
    expect(w.messages().filter((m) => m === "A worker task's unit failed or was refused")).toHaveLength(2);
  });

  it("logs a run that throws and goes on to the next company", async () => {
    const w = world();
    const loop = w.loopOf([
      task("probe.send", async (job) => {
        if (job.companyId === A) throw new Error("broken");
      }),
    ]);
    await expect(loop.runOnce("probe.send")).resolves.toEqual({ ran: [A, B], failed: [A] });
    await expect(loop.runOnce("probe.send")).resolves.toEqual({ ran: [A, B], failed: [A] });
    expect(w.messages().filter((m) => m === "Worker task failed; it will run again")).toHaveLength(2);
  });

  it("never overlaps two passes", async () => {
    const w = world();
    let running = 0;
    let most = 0;
    const slow = async () => {
      most = Math.max(most, ++running);
      await sleep(10);
      running--;
    };
    const loop = w.loopOf([task("probe.send", slow), task("probe.sweep", slow)]);
    await Promise.all([loop.runOnce("probe.send"), loop.runOnce("probe.send"), loop.runOnce("probe.sweep")]);
    expect(most).toBe(1);
  });

  it("refuses a name nobody registered", async () => {
    await expect(world().loopOf([]).runOnce("probe.none")).rejects.toThrow(/No worker task/);
  });
});

describe("the loop", () => {
  it("runs a task at once and again only when its interval has passed, holding nothing while idle", async () => {
    const w = world([A]);
    let often = 0;
    let rarely = 0;
    const loop = w.loopOf([
      task("probe.often", async () => void often++, 10),
      task("probe.rarely", async () => void rarely++, 60_000),
    ]);
    loop.start();
    await expect.poll(() => often).toBeGreaterThan(2);
    expect(rarely).toBe(1);
    await loop.stop();
    const at = often;
    await sleep(40);
    expect(often).toBe(at);
    expect(w.state.checkedOut).toBe(0);
  });

  it("counts the interval from the end of a pass", async () => {
    const w = world([A]);
    const times: { from: number; to: number }[] = [];
    const loop = w.loopOf([
      task(
        "probe.slow",
        async () => {
          const from = performance.now();
          await sleep(60);
          times.push({ from, to: performance.now() });
        },
        50,
      ),
    ]);
    loop.start();
    await expect.poll(() => times.length).toBeGreaterThan(1);
    await loop.stop();
    expect(times[1]!.from - times[0]!.to).toBeGreaterThanOrEqual(45);
  });

  it("does nothing without tasks", async () => {
    const w = world();
    const loop = w.loopOf([]);
    loop.start();
    await sleep(10);
    await expect(loop.stop()).resolves.toEqual({ finished: true });
    expect(w.state.reads).toBe(0);
  });

  it("carries on after a failed company read", async () => {
    const w = world([A]);
    w.state.readFails = true;
    let runs = 0;
    const loop = w.loopOf([task("probe.send", async () => void runs++, 10)]);
    loop.start();
    await expect.poll(() => w.messages()).toContain("Worker task pass failed; it will run again");
    w.state.readFails = false;
    await expect.poll(() => runs).toBeGreaterThan(0);
    await loop.stop();
  });
});

describe("stop", () => {
  it("raises the signal, lets the step in hand finish and record, and starts nothing new", async () => {
    const w = world();
    const provider = deferred();
    const seen: string[] = [];
    const loop = w.loopOf([
      task("probe.send", async (job) => {
        seen.push(`call ${job.companyId}`);
        await provider.promise;
        seen.push(`signal ${String(job.stopSignal.aborted)}`);
        await job.runInTransaction(job.context, async () => void seen.push("recorded"));
      }),
      task("probe.sweep", async () => void seen.push("sweep")),
    ]);
    loop.start();
    await expect.poll(() => seen).toHaveLength(1);
    let stopped = false;
    const stopping = loop.stop().then((result) => ((stopped = true), result));
    await sleep(20);
    expect(stopped).toBe(false);
    provider.resolve();
    await expect(stopping).resolves.toEqual({ finished: true });
    expect(seen).toEqual([`call ${A}`, "signal true", "recorded"]);
  });

  it("starts nothing when the signal is raised during the company read", async () => {
    const w = world([A]);
    let runs = 0;
    const loop = w.loopOf([task("probe.send", async () => void runs++)]);
    const answer = deferred();
    w.state.readHeld = answer.promise;
    loop.start();
    await expect.poll(() => w.state.reads).toBe(1);
    const stopping = loop.stop();
    answer.resolve();
    await stopping;
    expect(runs).toBe(0);
  });

  it("gives up on a run that hangs, which can then open no unit", async () => {
    const w = world([A]);
    const hang = deferred();
    let late: { refusal: unknown } | undefined;
    let started = false;
    const loop = w.loopOf(
      [
        task("probe.send", async (job) => {
          started = true;
          await hang.promise;
          late = {
            refusal: await job.runInTransaction(job.context, async () => "opened").catch((error: unknown) => error),
          };
        }),
      ],
      50,
    );
    loop.start();
    await expect.poll(() => started).toBe(true);
    await expect(loop.stop()).resolves.toEqual({ finished: false });
    expect(w.messages()).toContain("A worker task did not finish in time; stopping without it");
    hang.resolve();
    await expect.poll(() => late).toBeDefined();
    expect(late!.refusal).toBeInstanceOf(ContextExpiredError);
    expect(w.units).toHaveLength(0);
  });

  it("waits longer than a provider call and its record by default", () => {
    expect(TASK_STOP_TIMEOUT_MS).toBeGreaterThan(30_000 + TASK_LOCK_TIMEOUT_MS);
  });

  it("leaves the loop usable afterwards", async () => {
    const w = world([A]);
    const loop = w.loopOf([task("probe.send", async () => undefined)]);
    await loop.stop();
    await expect(loop.runOnce("probe.send")).resolves.toEqual({ ran: [A], failed: [] });
  });
});
