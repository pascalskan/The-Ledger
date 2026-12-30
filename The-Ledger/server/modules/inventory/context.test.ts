import { describe, expect, it, vi } from "vitest";
import { ForbiddenError, type ExecutionContext } from "../../platform";
import { command, query, type InventoryDependencies } from "./application/context";

// §5.1 and §5.6: every command and query of this module goes through these two, and neither is a way
// in for the system or for a subscriber.

const CEO = "0b9d9d2e-6a0f-4f53-9a0a-000000000001";

const contexts = {
  "a system": { actor: { kind: "system", component: "worker" }, causation: null },
  "a subscriber": {
    actor: { kind: "system", component: "subscriber" },
    causation: { eventId: CEO, humanActorId: CEO },
  },
  "a person's caused": {
    actor: { kind: "user", userId: CEO, role: "ceo" },
    causation: { eventId: CEO, humanActorId: CEO },
  },
} as unknown as Record<string, ExecutionContext>;

describe.each([
  ["command", command],
  ["query", query],
] as const)("%s", (_name, run) => {
  it.each(Object.keys(contexts))("refuses %s context before it reads or opens anything", async (kind) => {
    const deps = { run: vi.fn(), authority: { lockAndConfirm: vi.fn() } };
    const parse = vi.fn();
    const work = vi.fn();
    await expect(
      run(deps as unknown as InventoryDependencies, contexts[kind]!, "moveStock", parse, work),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect([parse, deps.run, deps.authority.lockAndConfirm, work].map((spy) => spy.mock.calls.length)).toEqual([
      0, 0, 0, 0,
    ]);
  });
});
