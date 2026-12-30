import { describe, expect, it, vi } from "vitest";
import type { ModuleDeps } from "../../platform";
import { createInventoryModule } from "./index";

// §4.17 promises one `WARN` line a minute for an account: so one limit log, whichever router asks.

describe("the module's routers", () => {
  it("are built on one set of dependencies", () => {
    const find = vi.fn(() => ({}));
    const deps = { ports: { get: find }, logger: {}, runInTransaction: vi.fn() } as unknown as ModuleDeps;
    const routers = Object.values(createInventoryModule().apiRouters!);
    for (const build of routers) build(deps);
    expect([routers.length, find.mock.calls.length]).toEqual([2, 1]);
  });
});
