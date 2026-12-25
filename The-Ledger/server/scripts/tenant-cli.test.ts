import { describe, expect, it, vi } from "vitest";
import { NotAuthorisedError } from "../modules/tenant/admin";
import { run } from "./tenant";

// Errors a real database does not give on demand, given to the command by a runtime that only
// fails (Phase 1 spec §5.4).

const failure = vi.hoisted(() => ({ unit: undefined as unknown, close: undefined as unknown }));

vi.mock("../platform/system/index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform/system/index")>()),
  openScriptRuntime: async () => ({
    dbRole: "ledger_app",
    logger: { info: () => undefined, warn: () => undefined },
    createContext: () => ({}),
    runInTransactionAs: async () => {
      if (failure.unit !== undefined) throw failure.unit;
      return { companyId: "shown" };
    },
    close: async () => {
      if (failure.close !== undefined) throw failure.close;
    },
  }),
}));

async function show() {
  let stdout = "";
  let stderr = "";
  const code = await run(["show", "--company", "0b9f7a52-6c6e-4a55-9d0a-3f8f1d1c2a10"], {
    env: { NODE_ENV: "test", LEDGER_APP_DATABASE_URL: "postgres://ledger_app:x@localhost:1/unused" },
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
  });
  const lines = stderr
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => "outcome" in line);
  return { code, stdout, lines };
}

/** `error` under `levels` wrappers, each the cause of the next. */
const wrapped = (error: unknown, levels: number): unknown =>
  levels === 0 ? error : new Error("wrapped", { cause: wrapped(error, levels - 1) });
const lockTimeout = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });

describe("what a failed unit of work ends with", () => {
  it.each([0, 1, 3])("reads a lock timeout %i levels down as busy", async (levels) => {
    failure.unit = wrapped(lockTimeout, levels);
    const { code, lines } = await show();
    expect(code).toBe(5);
    expect(lines).toStrictEqual([
      { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." },
    ]);
  });

  it("does not look further than three levels", async () => {
    failure.unit = wrapped(lockTimeout, 4);
    expect((await show()).code).toBe(4);
  });

  it("refuses a use case that is not authorised", async () => {
    failure.unit = new NotAuthorisedError();
    const { code, lines } = await show();
    expect(code).toBe(3);
    expect(lines).toStrictEqual([{ outcome: "refused", code: "FORBIDDEN", message: "You are not authorised to do this." }]);
  });

  it("keeps the result when the pool does not close", async () => {
    failure.unit = undefined;
    failure.close = new Error("stuck");
    const { code, stdout } = await show();
    expect(code).toBe(0);
    expect(stdout).toBe('{"companyId":"shown"}\n');
  });
});
