import { describe, expect, it, vi } from "vitest";
import type { DbPool } from "../db/client";
import { createLogger } from "../logging/logger";
import { buildRegistries, type ProcessKind } from "../registry/build-registries";
import { RegistryError } from "../registry/registry-error";
import type { ModuleDeps, ModuleRegistration } from "../registry/types";
import { stubTenantModule } from "../testing/stub-tenant-module";
import type { WorkerTask } from "./types";

// Phase 6 spec §4.1: what start-up refuses about periodic tasks. No database.

const pool: DbPool = {
  role: "ledger_worker",
  withClient: async () => {
    throw new Error("no database in this test");
  },
  end: async () => undefined,
};
const logger = createLogger({ service: "worker", level: "fatal", destination: { write: () => undefined } });

const task = (name: string, everyMs: number = 1000): WorkerTask => ({ name, everyMs, run: async () => undefined });
const withTasks = (name: string, ...tasks: WorkerTask[]): ModuleRegistration => ({ name, workerTasks: () => tasks });
const build = (modules: ModuleRegistration[], process: ProcessKind = "worker") =>
  buildRegistries({ modules: [...modules, stubTenantModule()], process, pool, logger, nodeEnv: "test" });

describe("worker tasks at start-up", () => {
  it("registers each task with its module, frozen", () => {
    const given = task("accounting.sweep", 60_000);
    const { workerTasks } = build([withTasks("accounting", given)]);
    expect(workerTasks.map((e) => [e.module, e.task.name, e.task.everyMs])).toEqual([["accounting", "accounting.sweep", 60_000]]);
    (given as { everyMs: number }).everyMs = 0;
    expect(workerTasks[0]!.task.everyMs).toBe(60_000);
    expect(Object.isFrozen(workerTasks[0]!.task)).toBe(true);
  });

  it("refuses two tasks of one name, within a module or across two", () => {
    expect(() => build([withTasks("accounting", task("accounting.send"), task("accounting.send"))])).toThrow(RegistryError);
    expect(() => build([withTasks("accounting", task("accounting.send")), withTasks("other", task("accounting.send"))])).toThrow(
      /already used/,
    );
  });

  it("refuses a task named like a subscriber", () => {
    const listener: ModuleRegistration = {
      name: "probe",
      producesEvents: [{ type: "Probed", jobRequired: false }],
      subscribers: () => [{ name: "probe.same", eventTypes: ["Probed"], tenantStatusPolicy: "any", handle: async () => undefined }],
    };
    expect(() => build([listener, withTasks("accounting", task("probe.same"))])).toThrow(/already used/);
  });

  it.each(["send", "Accounting.send", "accounting.", "", undefined])("refuses the name %j", (name) => {
    expect(() => build([withTasks("accounting", task(name as string))])).toThrow(RegistryError);
  });

  it.each([undefined, 0, -1, 1.5, Number.NaN, 2 ** 31, "1000"])("refuses the interval %j", (everyMs) => {
    const broken = { ...task("accounting.send"), everyMs: everyMs as number };
    expect(() => build([withTasks("accounting", broken)])).toThrow(/everyMs/);
  });

  it("builds no task in the API or a script", () => {
    const factory = vi.fn(() => [task("accounting.send")]);
    for (const process of ["api", "script"] as const) {
      expect(build([{ name: "accounting", workerTasks: factory }], process).workerTasks).toEqual([]);
    }
    expect(factory).not.toHaveBeenCalled();
  });

  it("gives the factory a runInTransaction that refuses: a task uses the job's", async () => {
    let deps: ModuleDeps | undefined;
    build([{ name: "accounting", workerTasks: (given) => ((deps = given), []) }]);
    await expect(deps!.runInTransaction({} as never, async () => undefined)).rejects.toThrow(/job\.runInTransaction/);
  });
});
