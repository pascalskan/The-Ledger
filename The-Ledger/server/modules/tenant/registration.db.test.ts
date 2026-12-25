import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createLogger,
  createSystemContext,
  createTestPools,
  RegistryError,
  type ModuleRegistration,
  type Registries,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { tenantModule } from "./index";

// The catalogue registration (Phase 1 spec §8.5), through the platform's own start-up checks and
// writers.

const AUDIT = [
  "tenant_provisioned",
  "tenant_suspended",
  "tenant_reactivated",
  "tenant_terminated",
  "tenant_plan_changed",
  "tenant_configuration_updated",
];
const EVENTS = [
  "TenantProvisioned",
  "TenantSuspended",
  "TenantReactivated",
  "TenantTerminated",
  "TenantConfigurationUpdated",
  "TenantPlanChanged",
];

let pools: TestPools;
let registries: Registries;

const build = (modules: ModuleRegistration[]) =>
  buildRegistries({
    modules,
    process: "script",
    pool: pools.app,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
  });

beforeAll(() => {
  pools = createTestPools();
  registries = build([tenantModule]);
});
afterAll(async () => {
  await pools.end();
});

const inUnit = <T>(module: string, work: (uow: UnitOfWork) => Promise<T>) =>
  registries.runner.run(module, createSystemContext(randomUUID(), "tenant-cli"), work);

const entry = (entryType: string) => ({ entryType, sourceObjectType: "Company", sourceObjectId: randomUUID() });
const event = (eventType: string) => ({
  eventType,
  sourceObjectType: "Company",
  sourceObjectId: randomUUID(),
  payload: {},
});

describe("tenant catalogue registration", () => {
  it("registers six audit types and six event types, owned by tenant, needing no job", () => {
    const owned = { owner: "tenant", jobRequired: false };
    expect(Object.fromEntries(registries.auditCatalogue)).toEqual(Object.fromEntries(AUDIT.map((type) => [type, owned])));
    expect(Object.fromEntries(registries.eventCatalogue)).toEqual(Object.fromEntries(EVENTS.map((type) => [type, owned])));
  });

  it("registers no routers, ports or subscribers yet", () => {
    expect(Object.keys(tenantModule).sort()).toEqual(["auditEntryTypes", "name", "producesEvents"]);
  });

  it("lets the tenant module write every one of its types", async () => {
    await inUnit("tenant", async (uow) => {
      for (const type of AUDIT) await uow.audit.append(entry(type));
      for (const type of EVENTS) await uow.events.record(event(type));
    });
  });

  it.each(AUDIT)("refuses another module writing %s", async (type) => {
    await expect(inUnit("probe", (uow) => uow.audit.append(entry(type)))).rejects.toThrow('owned by module "tenant"');
  });

  it.each(EVENTS)("refuses another module recording %s", async (type) => {
    await expect(inUnit("probe", (uow) => uow.events.record(event(type)))).rejects.toThrow('owned by module "tenant"');
  });

  it.each([
    ["an audit type", { auditEntryTypes: [{ type: "tenant_provisioned", jobRequired: false }] }],
    ["an event type", { producesEvents: [{ type: "TenantProvisioned", jobRequired: false }] }],
  ])("refuses start-up when a second module claims %s", (_case, types) => {
    expect(() => build([tenantModule, { name: "probe", ...types }])).toThrow(RegistryError);
  });
});
