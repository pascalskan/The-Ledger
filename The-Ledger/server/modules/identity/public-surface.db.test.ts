import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bind,
  buildRegistries,
  createExecutionContext,
  createLogger,
  createSystemContext,
  createTestPools,
  noProviderEmailTransport,
  toCompanyId,
  type ModuleRegistration,
  type TestPools,
  type UnitOfWork,
} from "../../platform/testing/index";
import { tenantModule } from "../tenant";
import { checkFirstCeoInput, createIdentityAdmin, type PlatformAdminRecord } from "./admin";
import {
  archivedWorkPort,
  createIdentityModule,
  getDisplayNames,
  getUserContext,
  getUserContexts,
  listActiveUsers,
} from "./index";
import { identityHarness, refusal } from "./use-case-harness.test";

// What other modules, the platform and the scripts get from the module (§4.9, §4.10). The script
// runtime's brand cannot be made from a module's test, so its check is stubbed.

const brand = vi.hoisted(() => ({ isScriptRuntimeContext: vi.fn() }));
vi.mock("../../platform", async (importOriginal) => ({ ...(await importOriginal<object>()), ...brand }));
beforeEach(() => {
  brand.isScriptRuntimeContext.mockReturnValue(true);
});

const h = identityHarness();
type Person = Awaited<ReturnType<typeof h.user>>;

const contextOf = (user: Person) =>
  createExecutionContext({
    companyId: toCompanyId(user.companyId),
    actor: { kind: "user", userId: user.userId, role: user.role },
  });
type Work = Parameters<ReturnType<typeof h.deps>["run"]>[1];
// The platform's own runner: a port refuses the unit object the harness's capture rebuilds.
const asUser = <T>(user: Person, work: Work) => h.portDeps().run(contextOf(user), work) as Promise<T>;
const asScript = <T>(companyId: string, work: Work) =>
  h.portDeps().run(createSystemContext(companyId, "identity-cli"), work) as Promise<T>;

describe("the public surface", () => {
  it("answers for the context's company only, names whatever the status, and no address", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo");
    const invited = await h.user(companyId, "worker", { active: false });
    const other = await h.user(await h.company(), "worker");
    const asked = [ceo.userId, invited.userId, other.userId, randomUUID(), "nonsense"];
    const [one, none, many, names] = await asUser<[unknown, unknown, unknown[], unknown[]]>(ceo, async (uow) => [
      await getUserContext(uow, invited.userId),
      await getUserContext(uow, other.userId),
      await getUserContexts(uow, asked),
      await getDisplayNames(uow, asked),
    ]);
    expect(one).toEqual({ userId: invited.userId, role: "worker", status: "invited" });
    expect(none).toBeNull();
    expect(many).toHaveLength(2);
    expect(names).toHaveLength(2);
    expect(names).toContainEqual({ userId: ceo.userId, displayName: "Ada" });
    await expect(asUser(ceo, (uow) => getUserContexts(uow, []))).resolves.toEqual([]);
    expect(await refusal(asUser(ceo, (uow) => getUserContexts(uow, Array.from({ length: 201 }, () => ceo.userId))))).toBe(
      "InvalidValueError",
    );
  });

  it("lists active users of the roles asked for, in pages, to a human only", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo");
    const workers = [await h.user(companyId, "worker"), await h.user(companyId, "worker")];
    await h.user(companyId, "worker", { active: false });
    const list = (query: Parameters<typeof listActiveUsers>[1]) =>
      asUser<{ userId: string }[]>(ceo, (uow) => listActiveUsers(uow, query));
    const ids = workers.map((worker) => worker.userId).sort();
    const first = await list({ roles: ["worker"], limit: 1 });
    expect(first).toEqual([{ userId: ids[0], role: "worker", displayName: "Ada" }]);
    const rest = await list({ roles: ["worker"], limit: 5000, afterUserId: ids[0] });
    expect(rest.map((user) => user.userId)).toEqual([ids[1]]);
    expect(await refusal(list({ roles: [], limit: 1 }))).toBe("InvalidValueError");
    expect(await refusal(list({ roles: ["worker"], limit: 0 }))).toBe("InvalidValueError");
    expect(
      await refusal(h.inUnit(companyId, (uow) => listActiveUsers(uow, { roles: ["worker"], limit: 1 }))),
    ).toBe("FORBIDDEN");
  });
});

describe("platform.userAuthority", () => {
  async function session(user: Person): Promise<string> {
    return h.inUnit(user.companyId, async (uow) => {
      const made = await h.deps().sessions.insertSession(uow, {
        userId: user.userId,
        lifecycleVersion: 1,
        absoluteExpiresAt: new Date(Date.now() + 3_600_000),
        mayReplaceAuthenticator: false,
      });
      return made.sessionId;
    });
  }

  it("reads the user's status, role and session, and knows only the user's own session", async () => {
    const companyId = await h.company();
    const pm = await h.user(companyId, "pm");
    const worker = await h.user(companyId, "worker");
    const mine = await session(pm);
    const check = (userId: string, sessionId: string) =>
      asScript(companyId, (uow) => h.authority().check(uow, userId, sessionId));
    await expect(check(pm.userId, mine)).resolves.toEqual({
      status: "active",
      role: "pm",
      session: { live: true, tenantLifecycleVersion: 1 },
    });
    await expect(check(worker.userId, mine)).resolves.toMatchObject({ session: null });
    await expect(check(pm.userId, "nonsense")).resolves.toMatchObject({ session: null });
    await expect(check(randomUUID(), mine)).resolves.toBeNull();
    await h.owner("UPDATE identity.sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE session_id = $1", [mine]);
    await expect(check(pm.userId, mine)).resolves.toMatchObject({ session: { live: false } });
  });

  it("confirms the acting user under a lock, and leaves a refused unit unable to commit", async () => {
    const companyId = await h.company();
    const pm = await h.user(companyId, "pm");
    await asUser(pm, async (uow) => {
      await h.authority().lockAndConfirm(uow, ["ceo", "pm"]);
      expect(await h.isUnlocked(pm.userId)).toBe(false);
    });
    const caught = asUser(pm, async (uow) => {
      await h.authority().lockAndConfirm(uow, ["ceo"]).catch(() => undefined);
    });
    expect(await refusal(caught)).toBe("FORBIDDEN");
    // A role changed since the token was made is refused, even when the list holds both.
    for (const [now, was] of [["pm", "ceo"], ["ceo", "pm"]] as const) {
      const moved = await h.user(companyId, now);
      const stale = { ...moved, role: was };
      expect(await refusal(asUser(stale, (uow) => h.authority().lockAndConfirm(uow, ["ceo", "pm"])))).toBe("FORBIDDEN");
      await asUser(moved, (uow) => h.authority().lockAndConfirm(uow, ["ceo", "pm"]));
    }
    // The token's role alone is not enough: the row's is asked.
    const claimed = { ...pm, role: "ceo" as const };
    expect(await refusal(asUser(claimed, (uow) => h.authority().lockAndConfirm(uow, ["ceo"])))).toBe("FORBIDDEN");
    await h.owner("UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1", [
      pm.userId,
    ]);
    expect(await refusal(asUser(pm, (uow) => h.authority().lockAndConfirm(uow, ["pm"])))).toBe("FORBIDDEN");
    expect(await refusal(asScript(companyId, (uow) => h.authority().lockAndConfirm(uow, ["pm"])))).toBe("FORBIDDEN");
  });
});

describe("admin", () => {
  const platformAdmin: PlatformAdminRecord = {
    operator: "Test operator",
    hostAccount: "host",
    scriptRunId: randomUUID(),
    command: "reset-two-factor",
    reason: "ticket 12",
  };
  const admin = createIdentityAdmin({ logger: createLogger({ service: "script", level: "fatal" }) });

  it("checks the first CEO's input with no context", () => {
    expect(() => checkFirstCeoInput({ name: "", email: "a@example.test" })).toThrow();
    expect(checkFirstCeoInput({ name: " Cy ", email: "A@Example.test" })).toMatchObject({
      email: { value: "a@example.test" },
    });
  });

  it("resets a CEO's two-factor sign-in, and only a CEO's", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo", { enrolled: true });
    const pm = await h.user(companyId, "pm", { enrolled: true });
    const reset = (userId: string) =>
      h.inUnit(companyId, (uow) => admin.resetTwoFactorByOperator(uow, { userId, platformAdmin }));
    const keys = () => h.inUnit(companyId, (uow) => admin.countTwoFactorKeys(uow));

    await expect(keys()).resolves.toEqual({
      keys: [{ keyId: "k1", users: 2, userIds: [ceo.userId, pm.userId].sort() }],
    });
    expect(await refusal(reset(pm.userId))).toBe("NotACeoError");
    await expect(reset(ceo.userId)).resolves.toEqual({ changed: true });
    expect(h.audit(companyId).at(-1)).toMatchObject({
      entryType: "two_factor_reset",
      metadata: { platformAdmin, revokedSessions: 0 },
    });
    await expect(reset(ceo.userId)).resolves.toEqual({ changed: false });
    await expect(keys()).resolves.toMatchObject({ keys: [{ users: 1, userIds: [pm.userId] }] });
  });

  it("refuses every other use case a context that is not the script's", async () => {
    brand.isScriptRuntimeContext.mockReturnValue(false);
    const companyId = await h.company();
    const input = { userId: randomUUID(), email: "a@example.test", name: "Cy", platformAdmin };
    for (const useCase of Object.values(admin) as ((uow: UnitOfWork, given: typeof input) => Promise<unknown>)[]) {
      expect(await refusal(h.inUnit(companyId, (uow) => useCase(uow, input)))).toBe("FORBIDDEN");
    }
  });
});

describe("the required ports (§4.14)", () => {
  let pools: TestPools;
  beforeAll(() => {
    pools = createTestPools();
  });
  afterAll(async () => {
    await pools.end();
  });
  const start = (identity: ModuleRegistration, providers: ModuleRegistration[] = []) => () =>
    buildRegistries({
      modules: [identity, tenantModule, ...providers],
      process: "worker",
      pool: pools.worker,
      logger: createLogger({ service: "worker", level: "fatal" }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    });
  const operational: ModuleRegistration = {
    name: "operational",
    providesPorts: [bind(archivedWorkPort, () => ({ describe: async () => Promise.reject(new Error("unused")) }))],
  };

  it("stops start-up without the provider a later phase requires, and starts with it", () => {
    expect(start(createIdentityModule())).not.toThrow();
    expect(start(createIdentityModule({ requireArchivedWork: true }))).toThrow("identity.archivedWork");
    expect(start(createIdentityModule({ requireArchivedEquipment: true }), [operational])).toThrow(
      "identity.archivedEquipment",
    );
    expect(start(createIdentityModule({ requireArchivedWork: true }), [operational])).not.toThrow();
  });
});
