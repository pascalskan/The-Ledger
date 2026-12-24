import { describe, expect, it, vi } from "vitest";
import { createScriptLogger, installCrashHandlers } from "./index";

describe("the script logger and crash handlers (A3c)", () => {
  it("logs as the script service", () => {
    const lines: string[] = [];
    createScriptLogger("info", { write: (chunk: string) => void lines.push(chunk) }).info("hello");
    expect(JSON.parse(lines[0]!)).toMatchObject({ service: "script", message: "hello" });
  });

  it("the handlers installed through system/ exit through the wrapper's injected exit, which makes it 4", () => {
    const codes: number[] = [];
    let trigger!: (kind: "unhandledRejection" | "uncaughtException", reason: unknown) => void;
    const lines: string[] = [];
    const logger = createScriptLogger("info", { write: (chunk: string) => void lines.push(chunk) });
    const exit = vi.fn(() => void codes.push(4));
    installCrashHandlers(logger, exit, (handler) => (trigger = handler));
    trigger("uncaughtException", new Error("boom"));
    expect(codes).toEqual([4]);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: "FATAL", service: "script" });
  });
});
