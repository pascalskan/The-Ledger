import { describe, expect, it, vi } from "vitest";
import type { ExecutionContext, UnitOfWork } from "../../../platform";
import type { AccountingAdapter } from "../domain/providers";
import { createAccountingModule } from "../index";
import type { Dependencies } from "./context";
import { isTestDatabaseName, providerList } from "./provider-list";
import { createProviderUseCases } from "./providers";
import { createSettingsUseCases } from "./settings";

// The simulated switch (§4.2) asked of the use case itself, which no database outside `_test` can be asked.

const simulated: AccountingAdapter = {
  provider: "simulated",
  availability: "available",
  canUpdate: true,
  canVoid: false,
  send: async () => ({ outcome: "not_reached" }),
};

describe("the provider list", () => {
  const names = (given: AccountingAdapter | undefined, database: string) =>
    providerList(given, database).map((entry) => entry.provider);

  it("offers no real provider as available, and claims nothing they can do", () => {
    expect(providerList(undefined, "ledger_test")).toEqual(
      ["quickbooks", "xero", "freshbooks", "zoho"].map((provider) => ({
        provider,
        availability: "not_available",
        canUpdate: false,
        canVoid: false,
        simulated: false,
      })),
    );
  });
  it("lists the simulated one only with the option and a name ending in _test", () => {
    expect(names(simulated, "ledger_test")).toContain("simulated");
    for (const database of ["ledger", "ledger_test_x", "ledger_testing", "ledger_TEST"]) {
      expect(names(simulated, database), database).not.toContain("simulated");
    }
    expect(names(undefined, "ledger_test")).not.toContain("simulated");
    expect([isTestDatabaseName("heliumdb"), isTestDatabaseName("x_test")]).toEqual([false, true]);
  });
  it("says what the adapter says it can do", () => {
    expect(providerList(simulated, "x_test").at(-1)).toMatchObject({ canUpdate: true, canVoid: false, simulated: true });
  });
  it("the factory takes no other provider", () => {
    expect(() => createAccountingModule({ simulatedProvider: { ...simulated, provider: "xero" } })).toThrow();
  });
});

describe("the use case refuses the simulated provider outside a test database", () => {
  const context = {
    companyId: "11111111-1111-4111-8111-111111111111",
    actor: { kind: "user", userId: "22222222-2222-4222-8222-222222222222", role: "ceo" },
    causation: null,
  } as unknown as ExecutionContext;

  it("enabling and choosing it are refused, and nothing is written", async () => {
    const written = vi.fn();
    const deps = {
      run: async (_context: ExecutionContext, work: (uow: UnitOfWork) => Promise<unknown>) =>
        work({ context, audit: { append: written } } as unknown as UnitOfWork),
      authority: { lockAndConfirm: async () => {} },
      settings: {
        databaseName: async () => "ledger",
        lockProvidersExclusively: async () => {},
        read: async () => ({ version: 0, defaultProvider: null, sendFrom: null }),
        enabledProviders: async () => [],
        write: written,
        setEnabled: written,
      },
      simulated,
      now: () => new Date(),
    } as unknown as Dependencies;
    const providers = createProviderUseCases(deps);
    await expect(providers.enable(context, "simulated", {})).rejects.toMatchObject({ code: "PROVIDER_NOT_AVAILABLE" });
    await expect(providers.setDefault(context, "simulated", {})).rejects.toMatchObject({ code: "PROVIDER_NOT_ENABLED" });
    expect((await providers.list(context)).map((entry) => entry.provider)).not.toContain("simulated");
    expect(written).not.toHaveBeenCalled();
  });
});

describe("the use cases refuse anyone but the CEO themselves, not the route alone", () => {
  it("before anything is opened", async () => {
    const run = vi.fn();
    const deps = { run } as unknown as Dependencies;
    const [providers, settings] = [createProviderUseCases(deps), createSettingsUseCases(deps)];
    for (const role of ["pm", "worker", "client"]) {
      const context = { actor: { kind: "user", userId: "u", role }, causation: null } as unknown as ExecutionContext;
      for (const asked of [
        providers.list(context),
        providers.enable(context, "simulated", {}),
        providers.disable(context, "simulated", {}),
        providers.setDefault(context, "simulated", {}),
        settings.read(context),
        settings.change(context, {}),
      ]) {
        await expect(asked).rejects.toMatchObject({ status: 403 });
      }
    }
    expect(run).not.toHaveBeenCalled();
  });
});
