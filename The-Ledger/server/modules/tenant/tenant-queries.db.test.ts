import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bind,
  buildRegistries,
  createLogger,
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
  userAuthorityPort,
} from "../../platform/testing/index";
import type { CompanyStatus } from "./domain/company-status";
import { TenantNotActiveError, TenantNotFoundError } from "./domain/errors";
import { CompanyName, CurrencyCode, LegalName } from "./domain/values";
import { tenantStatusPort } from "../../platform";
import { assertTenantActive, getCompanyContact, getPlan, getTenantContext, tenantModule } from "./index";
import { tenantRepository as repository } from "./infrastructure/tenant-repository";
import { statementsDuring } from "../../scripts/tenant-statement-spy";

// UC-09 to UC-11 (Phase 1 spec §9, G1-38 and G1-39), as ledger_app and as ledger_worker. The
// worker reads the tables with what ledger_runtime is granted and no more.

let pools: TestPools;
let app: UnitOfWorkRunner;
let worker: UnitOfWorkRunner;

beforeAll(() => {
  pools = createTestPools();
  app = createUnitOfWorkRunner({ pool: pools.app });
  worker = createUnitOfWorkRunner({ pool: pools.worker });
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

const contextOf = (id: string) => createSystemContext(id, "tenant-cli");
const inUnit = <T>(id: string, work: (uow: UnitOfWork) => Promise<T>, runner = app) =>
  runner.run("tenant", contextOf(id), work);

async function newPlan(name: string, maxUsers: number) {
  const code = `p_${randomBytes(8).toString("hex")}`;
  const [row] = await owner<{ plan_id: string }>(
    `INSERT INTO tenant.plans (code, name, feature_flags, limits)
     VALUES ($1, $2, '{"exports": true}', jsonb_build_object('max_users', $3::int)) RETURNING plan_id`,
    [code, name, maxUsers],
  );
  return { planId: row.plan_id, code, name, featureFlags: { exports: true }, limits: { max_users: maxUsers } };
}

async function insert(uow: UnitOfWork, name: string, planId: string, isDemo = false): Promise<void> {
  await repository.insertCompany(uow, { name: new CompanyName(name), isDemo });
  await repository.insertConfiguration(uow, {
    legalName: new LegalName(name),
    defaultCurrency: new CurrencyCode("GBP"),
  });
  await repository.insertSubscription(uow, { planId });
}

async function company(name = "Acme", status: CompanyStatus = "active", isDemo = false) {
  const id = randomUUID();
  const { planId, ...planInfo } = await newPlan(`${name} plan`, name.length);
  await inUnit(id, (uow) => insert(uow, name, planId, isDemo));
  if (status !== "active") {
    await inUnit(id, async (uow) => {
      await repository.lockCompanyForLifecycle(uow);
      await repository.saveTransition(uow, status);
    });
  }
  const expected = {
    companyId: id,
    status,
    lifecycleVersion: status === "active" ? 1 : 2,
    isDemo,
    plan: planInfo,
    configuration: { legalName: name, defaultCurrency: "GBP" },
  };
  return { id, planId, expected };
}

/** The statements on tenant tables sent while `work` runs. */
async function tenantStatements(work: () => Promise<unknown>): Promise<string[]> {
  const sent = await statementsDuring(pools.owner, work);
  return sent.map(({ text }) => text).filter((text) => text.includes('"tenant".'));
}

describe("the company's contact, for a client of it (Phase 6a section 4.4)", () => {
  it("is the name, e-mail and phone of the unit's own company, and nothing else", async () => {
    const a = await company("Alpha");
    const b = await company("Bravo");
    await owner("UPDATE tenant.configurations SET contact_email = 'a@alpha.co', contact_phone = '0113 1' WHERE company_id = $1", [a.id]);
    expect(await inUnit(a.id, getCompanyContact)).toStrictEqual({ name: "Alpha", contactEmail: "a@alpha.co", contactPhone: "0113 1" });
    expect(await inUnit(b.id, getCompanyContact)).toStrictEqual({ name: "Bravo", contactEmail: null, contactPhone: null });
    await expect(inUnit(randomUUID(), getCompanyContact)).rejects.toThrow(TenantNotFoundError);
  });
});

const ROLES = [
  ["ledger_app", () => app],
  ["ledger_worker", () => worker],
] as const;

describe.each(ROLES)("the tenant queries as %s", (_role, runner) => {
  it("G1-39: answers for the company of the unit and for no other", async () => {
    const a = await company("Alpha", "active");
    const b = await company("Bravo Build", "suspended", true);
    for (const [mine, other] of [
      [a, b],
      [b, a],
    ]) {
      await inUnit(
        mine.id,
        async (uow) => {
          const asked = getTenantContext as (...args: unknown[]) => ReturnType<typeof getTenantContext>;
          expect(await asked(uow, other.id)).toStrictEqual(mine.expected);
          expect(await getPlan(uow)).toStrictEqual(mine.expected.plan);
        },
        runner(),
      );
    }
  });

  it.each(["active", "suspended", "terminated"] as const)("G1-38: assertTenantActive of a %s company", async (status) => {
    const { id, expected } = await company("Acme", status);
    await inUnit(
      id,
      async (uow) => {
        if (status === "active") await expect(assertTenantActive(uow)).resolves.toBeUndefined();
        else await expect(assertTenantActive(uow)).rejects.toEqual(new TenantNotActiveError(status));
        // Reports the status, and refuses nothing.
        expect(await getTenantContext(uow)).toStrictEqual(expected);
      },
      runner(),
    );
  });

  it("G1-38: a company with no row is not found, by every query", async () => {
    for (const query of [assertTenantActive, getTenantContext, getPlan] as ((uow: UnitOfWork) => Promise<unknown>)[]) {
      await expect(inUnit(randomUUID(), (uow) => query(uow), runner())).rejects.toThrow(TenantNotFoundError);
    }
  });

  it("reads once for any number of calls in a unit", async () => {
    const { id } = await company();
    const sent = await tenantStatements(() =>
      inUnit(
        id,
        async (uow) => {
          const [one, two] = await Promise.all([getTenantContext(uow), getTenantContext(uow)]);
          expect(two).toBe(one);
          expect(await getPlan(uow)).toBe(one.plan);
        },
        runner(),
      ),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(/for (share|no key update|update)/i);
  });
});

describe("G1-38: the probe's own write", () => {
  it.each(["active", "suspended"] as const)("happens only for an active company (%s)", async (status) => {
    const { id, planId } = await company("Acme", status);
    const next = await newPlan("Next", 1);
    const probe = inUnit(id, async (uow) => {
      await assertTenantActive(uow);
      await repository.lockForPlanChange(uow);
      await repository.saveSubscriptionPlan(uow, next.planId);
    });
    if (status === "active") await probe;
    else await expect(probe).rejects.toThrow(TenantNotActiveError);
    const [row] = await owner("SELECT plan_id FROM tenant.subscriptions WHERE company_id = $1", [id]);
    expect(row).toEqual({ plan_id: status === "active" ? next.planId : planId });
  });
});

describe("what a unit remembers", () => {
  it("is shared by another module's view of the same unit", async () => {
    const { id } = await company();
    let view: UnitOfWork | undefined;
    // A port call hands its implementation the caller's unit as the implementing module sees it.
    const registries = buildRegistries({
      modules: [
        { ...tenantModule, providesPorts: [] },
        {
          name: "probe",
          providesPorts: [
            bind(tenantStatusPort, () => ({
              getStatus: async (uow: UnitOfWork) => (await getTenantContext((view = uow))).status,
              getStatusAndVersion: async (uow: UnitOfWork) => getTenantContext(uow),
            })),
            bind(userAuthorityPort, () => ({ check: async () => null, lockAndConfirm: async () => {} })),
          ],
        },
      ],
      process: "api",
      pool: pools.app,
      logger: createLogger({ service: "api", level: "fatal" }),
      nodeEnv: "test",
    });
    let own: UnitOfWork | undefined;
    const sent = await tenantStatements(() =>
      registries.runner.run("tenant", contextOf(id), async (uow) => {
        own = uow;
        await getTenantContext(uow);
        await registries.platformPorts.tenantStatus().getStatus(uow);
      }),
    );
    expect(view).toBeDefined();
    expect(view).not.toBe(own);
    expect(sent).toHaveLength(1);
  });

  it("is not shared with another unit, even of the same context", async () => {
    const { id, expected } = await company();
    const next = await newPlan("Next", 9);
    const context = contextOf(id);
    const before = await app.run("tenant", context, getTenantContext);
    await inUnit(id, async (uow) => {
      await repository.lockForPlanChange(uow);
      await repository.saveSubscriptionPlan(uow, next.planId);
    });
    const after = await app.run("tenant", context, getTenantContext);
    expect(before).toStrictEqual(expected);
    expect(after.plan.code).toBe(next.code);
  });

  it.each([getTenantContext, getPlan])("is not answered from once the unit has closed (%o)", async (query) => {
    const { id } = await company();
    const closed = await inUnit(id, async (uow) => {
      await query(uow);
      return uow;
    });
    await expect(query(closed)).rejects.toMatchObject({ name: "UnitOfWorkClosedError" });
  });

  it("does not include a failed read", async () => {
    const id = randomUUID();
    const { planId } = await newPlan("Late", 1);
    await inUnit(id, async (uow) => {
      await expect(getTenantContext(uow)).rejects.toThrow(TenantNotFoundError);
      await insert(uow, "Late", planId);
      expect((await getTenantContext(uow)).configuration.legalName).toBe("Late");
    });
  });

  it("does not stand in for the status check", async () => {
    const { id } = await company();
    await inUnit(id, async (uow) => {
      await getTenantContext(uow);
      await repository.lockCompanyForLifecycle(uow);
      await repository.saveTransition(uow, "suspended");
      await expect(assertTenantActive(uow)).rejects.toThrow(TenantNotActiveError);
    });
  });

  it("cannot be changed by one caller for the next", async () => {
    const { id } = await company();
    const found = await inUnit(id, getTenantContext);
    for (const part of [found, found.plan, found.plan.featureFlags, found.plan.limits, found.configuration]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
  });
});
