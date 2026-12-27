import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Logger, UnitOfWork } from "../../platform";
import { checkProvisionInput } from "./admin";
import { provisionTenant, type ProvisionTenantInput } from "./application/provisioning-service";
import {
  CompanyAlreadyExistsError,
  InvalidValueError,
  NotAuthorisedError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SecondCompanyNotAllowedError,
} from "./domain/errors";

// UC-01 (Phase 1 spec §5.3, §7.1, §8) with fakes for the unit and the repository.

const brand = vi.hoisted(() => ({ isScriptRuntimeContext: vi.fn() }));
vi.mock("../../platform", async (importOriginal) => ({ ...(await importOriginal<object>()), ...brand }));

const companyId = randomUUID();
const scriptRunId = randomUUID();
const input: ProvisionTenantInput = {
  name: "  Acme Ltd ",
  planCode: "standard",
  defaultCurrency: "GBP",
  operator: { name: "Sam", hostAccount: "runner", scriptRunId, command: "provision" },
};

let done: [string, unknown?][];
let plan: { planId: string; code: string; isActive: boolean } | null;
let companies: number;
let databaseName: string;
const warn = vi.fn();
const logger = { warn } as unknown as Logger;

const write = (step: string) => async (_uow: unknown, row?: unknown) => {
  done.push([step, row]);
};
const repository = {
  lockInstanceProvisioning: write("lock"),
  countCompanies: async () => {
    done.push(["count"]);
    return companies;
  },
  currentDatabaseName: async () => {
    done.push(["database"]);
    return databaseName;
  },
  findPlanByCode: async () => {
    done.push(["findPlan"]);
    return plan;
  },
  insertCompany: write("company"),
  insertConfiguration: write("configuration"),
  insertSubscription: write("subscription"),
} as unknown as Parameters<typeof provisionTenant>[0]["repository"];

function unit(actor: object = { kind: "system", component: "tenant-cli" }): UnitOfWork {
  return {
    context: { companyId, actor, causation: null },
    audit: { append: async (entry: unknown) => void done.push(["audit", entry]) },
    events: { record: async (event: unknown) => void done.push(["event", event]) },
  } as unknown as UnitOfWork;
}
const run = (changes: object = {}, uow = unit(), allowSecondCompany?: boolean) =>
  provisionTenant({ logger, repository, allowSecondCompany }, uow, { ...input, ...changes });
const steps = () => done.map(([step]) => step);
const sent = (step: string) => done.find(([name]) => name === step)?.[1];

beforeEach(() => {
  brand.isScriptRuntimeContext.mockReturnValue(true);
  warn.mockClear();
  done = [];
  companies = 0;
  databaseName = "ledger";
  plan = { planId: randomUUID(), code: "standard", isActive: true };
});

describe("provisionTenant", () => {
  it("writes company, configuration, subscription, audit entry and event, in that order", async () => {
    expect(await run()).toEqual({ companyId, status: "active", planCode: "standard", isDemo: false });
    expect(steps()).toEqual(["lock", "count", "findPlan", "company", "configuration", "subscription", "audit", "event"]);
    expect(sent("company")).toEqual({ name: { value: "Acme Ltd" }, isDemo: false });
    expect(sent("configuration")).toEqual({ legalName: { value: "Acme Ltd" }, defaultCurrency: { value: "GBP" } });
    expect(sent("subscription")).toEqual({ planId: plan?.planId });
    expect(sent("audit")).toStrictEqual({
      entryType: "tenant_provisioned",
      sourceObjectType: "Company",
      sourceObjectId: companyId,
      newValue: {
        name: "Acme Ltd",
        status: "active",
        lifecycleVersion: 1,
        isDemo: false,
        planCode: "standard",
        defaultCurrency: "GBP",
      },
      metadata: { platformAdmin: { operator: "Sam", hostAccount: "runner", scriptRunId, command: "provision" } },
    });
    expect(sent("event")).toStrictEqual({
      eventType: "TenantProvisioned",
      sourceObjectType: "Company",
      sourceObjectId: companyId,
      payload: { companyId, isDemo: false, planCode: "standard", lifecycleVersion: 1 },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("makes a demo company only when asked, and says so everywhere", async () => {
    expect((await run({ isDemo: true })).isDemo).toBe(true);
    expect(sent("company")).toMatchObject({ isDemo: true });
    expect(sent("audit")).toMatchObject({ newValue: { isDemo: true } });
    expect(sent("event")).toMatchObject({ payload: { isDemo: true } });
  });

  it.each([undefined, false])("makes a real company when the demo flag is %s", async (isDemo) => {
    expect((await run({ isDemo })).isDemo).toBe(false);
    expect(sent("company")).toMatchObject({ isDemo: false });
  });

  it.each([null, "true", "", 0, 1, {}])("refuses a demo flag of the wrong type: %j, with no SQL", async (isDemo) => {
    await expect(run({ isDemo })).rejects.toEqual(
      expect.objectContaining({ name: "InvalidValueError", field: "isDemo", rule: "type" }),
    );
    expect(done).toEqual([]);
  });

  it("reads the demo flag after the currency and before the operator", async () => {
    const operator = { ...input.operator, name: "" };
    await expect(run({ defaultCurrency: "ZZZ", isDemo: "yes" })).rejects.toMatchObject({ field: "defaultCurrency" });
    await expect(run({ isDemo: "yes", operator })).rejects.toMatchObject({ field: "isDemo" });
  });

  it.each([
    ["unknown", null, PlanNotFoundError],
    ["inactive", { planId: randomUUID(), code: "standard", isActive: false }, PlanNotAssignableError],
  ])("writes nothing for an %s plan", async (_case, found, error) => {
    plan = found;
    await expect(run()).rejects.toThrow(error);
    expect(steps()).toEqual(["lock", "count", "findPlan"]);
  });

  // Unauthorised AND invalid: the authority check comes first.
  it.each([
    ["a CEO", { kind: "user", role: "ceo", userId: randomUUID() }, "user"],
    ["another system actor", { kind: "system", component: "identity.createInitialCeo" }, "identity.createInitialCeo"],
  ])("refuses %s before reading any value, and logs one WARN", async (_case, actor, component) => {
    await expect(run({ name: "", planCode: "!" }, unit(actor))).rejects.toThrow(NotAuthorisedError);
    expect(done).toEqual([]);
    expect(warn.mock.calls).toEqual([
      [{ component, command: "provision", companyId }, "Tenant administration refused"],
    ]);
  });

  const BAD = [
    ["name", { name: " " }],
    ["planCode", { planCode: "Standard" }],
    ["defaultCurrency", { defaultCurrency: "ZZZ" }],
    ["operator", { operator: { ...input.operator, name: "" } }],
  ] as const;

  // Every later value is bad as well, so the field reported shows the order.
  it.each(BAD.map(([field], index) => [field, index] as const))(
    "reports %s first, with no SQL, as checkProvisionInput does",
    async (field, index) => {
      const changes = Object.assign({}, ...BAD.slice(index).map(([, change]) => change)) as object;
      const refusal = expect.objectContaining({ name: "InvalidValueError", field });
      await expect(run(changes)).rejects.toEqual(refusal);
      expect(done).toEqual([]);
      expect(() => checkProvisionInput({ ...input, ...changes })).toThrow(refusal);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it("refuses an operator record that names another command", async () => {
    const changes = { operator: { ...input.operator, command: "suspend" as const } };
    await expect(run(changes)).rejects.toThrow(InvalidValueError);
    expect(done).toEqual([]);
  });

  it("checkProvisionInput accepts good values and returns nothing", () => {
    expect(checkProvisionInput(input)).toBeUndefined();
  });
});

describe("one company per instance (D-18)", () => {
  it.each([1, 2])("refuses when the instance holds %i, before looking for the plan", async (held) => {
    companies = held;
    plan = null;
    await expect(run()).rejects.toThrow(CompanyAlreadyExistsError);
    expect(steps()).toEqual(["lock", "count"]);
  });

  it("looks only after the values are found good", async () => {
    companies = 1;
    await expect(run({ name: "" })).rejects.toThrow(InvalidValueError);
    expect(done).toEqual([]);
  });

  it.each(["ledger_test", "ledger_mod_test"])("skips lock and count for a further company in %s", async (name) => {
    companies = 1;
    databaseName = name;
    await run({}, unit(), true);
    expect(steps()).toEqual(["database", "findPlan", "company", "configuration", "subscription", "audit", "event"]);
  });

  // With or without a company: a misplaced setting is found on an empty instance too.
  it.each([
    ["ledger", 0],
    ["ledger", 1],
    ["ledger_test_copy", 0],
    ["test", 1],
  ])("refuses the setting against the database %s holding %i", async (name, held) => {
    databaseName = name;
    companies = held;
    await expect(run({}, unit(), true)).rejects.toThrow(SecondCompanyNotAllowedError);
    expect(steps()).toEqual(["database"]);
  });
});
