import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import { Router } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildRegistries,
  ClientGoneError,
  createApiApp,
  createExecutionContext,
  createLogger,
  createSystemContext,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  ServiceBusyError,
  toCompanyId,
  type ExecutionContext,
  type ModuleDeps,
  type ModuleRegistration,
  type TestPools,
} from "../../platform/testing/index";
import { tenantModule } from "../tenant";
import { totpCode, totpStep } from "./domain/totp";
import { ceoReentryBounds, ceoReentryPort, createIdentityModule, type CeoReentry, type ReentryProof } from "./index";
import { fakeHash, fakeRequest, identityHarness, PASSWORD } from "./use-case-harness.test";

// The port `identity.ceoReentry` (Phase 5 §4.15), bound by the module as the API builds it and
// required by a module of this file's own, whose route runs a use case the way §4.15 says.

const ORIGIN = "http://localhost:5000";
const WRONG = "not the password at all";
const key = randomBytes(32);
// Only for the people it makes: its own module has Identity's routers taken out.
const h = identityHarness({ twoFactorKeys: [{ id: "k1", key }] });

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
let port: CeoReentry;
let probeDeps: ModuleDeps;
/** The module's clock runs this far ahead: each code asked for is a step that is not yet used. */
let ahead = 0;
/** Run between `compare` and the writing unit, and in the password engine. */
let between: (() => Promise<unknown>) | undefined;
let duringCompare: (() => Promise<void>) | undefined;
let compares = 0;
/** A proof the route confirms in place of its own: one a module had kept. */
let replayed: ReentryProof | undefined;
/** What the probe route saw. */
let seen: { body: unknown; proof: ReentryProof } | undefined;

const probeFields = z.strictObject({
  note: z.string(),
  currentPassword: ceoReentryBounds.currentPassword,
  code: ceoReentryBounds.code,
});

const probe: ModuleRegistration = {
  name: "probe",
  requiresPorts: [ceoReentryPort],
  apiRouters: {
    "/__reentry": (deps) => {
      probeDeps = deps;
      port = deps.ports.get(ceoReentryPort);
      const router = Router();
      router.post("/", async (req, res) => {
        const context = deps.contextOf(req);
        const { currentPassword, code } = probeFields.parse(req.body);
        const prepared = await deps.runInTransaction(context, (uow) => port.prepare(uow));
        const proof = await prepared.compare(req, { currentPassword, code });
        seen = { body: req.body, proof };
        await between?.();
        await deps.runInTransaction(context, (uow) => port.confirm(uow, replayed ?? proof));
        res.json({ data: {} });
      });
      return router;
    },
  },
};

const identity = () => createIdentityModule({ provideCeoReentry: true, clock: () => new Date(Date.now() + ahead) });

beforeAll(async () => {
  pools = createTestPools();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: ORIGIN,
      TWO_FACTOR_KEYS: `k1:${key.toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  const auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "fatal" });
  const registries = buildRegistries({
    modules: [identity(), tenantModule, probe],
    process: "api",
    pool: pools.app,
    logger,
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    passwordEngine: {
      threads: 1,
      // Slow enough on paper that the queue has its fewest places, 20.
      hashMs: 1000,
      hash: async (password) => fakeHash(password),
      compare: async (password, hash) => {
        compares += 1;
        await duringCompare?.();
        return fakeHash(password) === hash;
      },
    },
    appOrigin: ORIGIN,
    emailTransport: noProviderEmailTransport,
  });
  app = createApiApp({ config, logger, db: pools.app, auth, registries });
});
afterAll(async () => {
  await pools.end();
});

type Person = Awaited<ReturnType<typeof h.user>>;

const hmac = (secret: Uint8Array, data: Uint8Array) => createHmac("sha1", secret).update(data).digest();
/** A code of a step after every one asked for before. */
const freshCode = (person: Person) => {
  ahead += 30_000;
  return totpCode(person.secret, totpStep(new Date(Date.now() + ahead)), hmac);
};
/** Six digits that are none of the codes accepted now. */
const wrongCode = (person: Person) => {
  const step = totpStep(new Date(Date.now() + ahead));
  const right = [-2, -1, 0, 1, 2].map((offset) => totpCode(person.secret, step + offset, hmac));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((code) => !right.includes(code))!;
};

async function signIn(person: Person): Promise<string> {
  const post = (path: string, body: object) => supertest(app).post(`/api/v1/auth${path}`).set("Origin", ORIGIN).send(body);
  const first = await post("/login", { email: person.email, password: PASSWORD }).expect(200);
  const second = await post("/login/code", { challenge: first.body.data.challenge, code: freshCode(person) }).expect(200);
  return second.body.data.accessToken as string;
}

async function signedInCeo() {
  const ceo = await h.user(await h.company(), "ceo", { enrolled: true });
  return { ceo, token: await signIn(ceo) };
}

const call = (token: string, path: string, body: object) =>
  supertest(app).post(`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body);
const act = (token: string, proof: { currentPassword?: string; code?: string }) =>
  call(token, "/__reentry", { note: "kept", ...proof });
/** A §4.12 route of Identity's own: making another CEO. */
const createCeo = (token: string, proof: { currentPassword?: string; code?: string }) =>
  call(token, "/auth/users", { displayName: "Bea", email: `b${randomUUID()}@example.test`, role: "ceo", ...proof });

type Answer = Awaited<ReturnType<typeof act>>;
const told = (answer: Answer) => ({
  status: answer.status,
  code: answer.body.error?.code as unknown,
  message: answer.body.error?.message as unknown,
  retryAfter: answer.headers["retry-after"] !== undefined,
});

const reentryCount = async (person: Person) =>
  (await h.owner<{ n: number }>("SELECT reentry_count AS n FROM identity.credentials WHERE user_id = $1", [person.userId]))[0]!.n;
const acceptedStep = async (person: Person) =>
  (await h.owner<{ s: string }>("SELECT last_used_step AS s FROM identity.authenticators WHERE user_id = $1", [person.userId]))[0]!.s;

const userContext = (person: Person, role = person.role): ExecutionContext =>
  createExecutionContext({ companyId: toCompanyId(person.companyId), actor: { kind: "user", userId: person.userId, role } });
const prepareAs = (context: ExecutionContext) => probeDeps.runInTransaction(context, (uow) => port.prepare(uow));
const confirmAs = (context: ExecutionContext, proof: ReentryProof) =>
  probeDeps.runInTransaction(context, (uow) => port.confirm(uow, proof));

/** Holds the next comparisons until released. */
function holdEngine() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let started!: () => void;
  const reached = new Promise<void>((resolve) => (started = resolve));
  duringCompare = async () => {
    started();
    await gate;
  };
  return {
    reached,
    release() {
      duringCompare = undefined;
      release();
    },
  };
}

describe("identity.ceoReentry: the right password and code", () => {
  it("passes once, gives a proof that holds nothing, and drops the body", async () => {
    const { ceo, token } = await signedInCeo();
    const code = freshCode(ceo);
    await act(token, { currentPassword: PASSWORD, code }).expect(200);
    expect(seen!.body).toBeUndefined();
    expect(Reflect.ownKeys(seen!.proof)).toEqual([]);
    expect(Object.isFrozen(seen!.proof)).toBe(true);
    expect(await reentryCount(ceo)).toBe(0);
    // The same code again, here or in Identity's own routes.
    expect(told(await act(token, { currentPassword: PASSWORD, code }))).toMatchObject({ status: 403, code: "CODE_INCORRECT" });
    expect(told(await createCeo(token, { currentPassword: PASSWORD, code }))).toMatchObject({ code: "CODE_INCORRECT" });
  });

  it("drops the body before the request waits for its turn", async () => {
    const { ceo } = await signedInCeo();
    const prepared = await prepareAs(userContext(ceo));
    const first = fakeRequest();
    const second = fakeRequest();
    const engine = holdEngine();
    const running = prepared.compare(first.req, { currentPassword: WRONG, code: "000000" });
    await engine.reached;
    second.req.body = { currentPassword: PASSWORD, code: "000000" };
    const waiting = prepared.compare(second.req, { currentPassword: WRONG, code: "000000" });
    expect(second.req.body).toBeUndefined();
    const ended = Promise.allSettled([running, waiting]);
    engine.release();
    await ended;
  });
});

describe("identity.ceoReentry: refusals are those of Identity's own routes", () => {
  it("asks for a password and a code, and counts nothing", async () => {
    const { ceo, token } = await signedInCeo();
    for (const proof of [{}, { code: "000000" }, { currentPassword: PASSWORD }, { currentPassword: PASSWORD, code: "" }]) {
      const answer = told(await act(token, proof));
      expect(answer).toEqual(told(await createCeo(token, proof)));
      expect(answer.status).toBe(403);
    }
    expect(told(await act(token, {})).code).toBe("PASSWORD_REQUIRED");
    expect(told(await act(token, { currentPassword: PASSWORD })).code).toBe("CODE_REQUIRED");
    expect(await reentryCount(ceo)).toBe(0);
  });

  it("drops the body itself, before a refusal that compares nothing", async () => {
    const { ceo } = await signedInCeo();
    const prepared = await prepareAs(userContext(ceo));
    const { req } = fakeRequest();
    req.body = { currentPassword: PASSWORD };
    await expect(prepared.compare(req, { currentPassword: PASSWORD })).rejects.toMatchObject({ code: "CODE_REQUIRED" });
    expect(req.body).toBeUndefined();
  });

  it("is not blocked by the block sign-in puts on the CEO's address", async () => {
    const { ceo, token } = await signedInCeo();
    const login = () =>
      supertest(app).post("/api/v1/auth/login").set("Origin", ORIGIN).send({ email: ceo.email, password: WRONG });
    for (let attempt = 1; attempt <= 5; attempt += 1) await login();
    expect((await login()).status).toBe(429);
    await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }).expect(200);
  });

  it("blocks after five wrong passwords, on the re-entry count only, spending no code", async () => {
    const { ceo, token } = await signedInCeo();
    const step = await acceptedStep(ceo);
    const signInCount = await h.counted(ceo.email);
    const code = freshCode(ceo);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(told(await act(token, { currentPassword: WRONG, code }))).toMatchObject({ status: 403, code: "PASSWORD_INCORRECT" });
      expect(await reentryCount(ceo)).toBe(attempt);
    }
    const blocked = told(await act(token, { currentPassword: PASSWORD, code }));
    expect(blocked).toMatchObject({ status: 429, code: "TOO_MANY_ATTEMPTS", retryAfter: true });
    expect(told(await createCeo(token, { currentPassword: PASSWORD, code }))).toEqual(blocked);
    expect(await acceptedStep(ceo)).toBe(step);
    expect(await h.counted(ceo.email)).toBe(signInCount);
    await signIn(ceo);
  });

  it("refuses a wrong code and a recovery code, and locks after five wrong codes", async () => {
    const { ceo, token } = await signedInCeo();
    const made = await call(token, "/auth/me/two-factor/recovery-codes", { currentPassword: PASSWORD, code: freshCode(ceo) }).expect(200);
    const recovery = made.body.data.recoveryCodes[0] as string;
    const unused = () =>
      h.owner("SELECT 1 FROM identity.recovery_codes WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL", [ceo.userId]);
    const before = (await unused()).length;
    const wrong = told(await act(token, { currentPassword: PASSWORD, code: recovery }));
    expect(wrong).toMatchObject({ status: 403, code: "CODE_INCORRECT" });
    // Nor under its own name, past the types.
    const prepared = await prepareAs(userContext(ceo));
    const asRecovery = { currentPassword: PASSWORD, recoveryCode: recovery } as { currentPassword: string };
    await expect(prepared.compare(fakeRequest().req, asRecovery)).rejects.toMatchObject({ code: "CODE_REQUIRED" });
    expect((await unused()).length).toBe(before);
    // Anything that is not six digits is refused without being counted: five real guesses lock.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(told(await act(token, { currentPassword: PASSWORD, code: wrongCode(ceo) }))).toEqual(wrong);
    }
    const locked = told(await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }));
    expect(locked).toMatchObject({ status: 429, code: "TWO_FACTOR_LOCKED", retryAfter: true });
    expect(told(await createCeo(token, { currentPassword: PASSWORD, code: freshCode(ceo) }))).toEqual(locked);
  });

  it("refuses a held CEO whatever was sent, before and after the comparison", async () => {
    const { ceo, token } = await signedInCeo();
    const hold = () =>
      h.owner("UPDATE identity.authenticators SET changes_held_until = now() + interval '1 hour' WHERE user_id = $1", [ceo.userId]);
    between = hold;
    const late = told(await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }));
    between = undefined;
    expect(late).toMatchObject({ status: 403, code: "RECOVERY_WAIT" });
    const early = compares;
    expect(told(await act(token, {}))).toEqual(late);
    expect(told(await createCeo(token, { currentPassword: PASSWORD, code: freshCode(ceo) }))).toEqual(late);
    expect(compares).toBe(early);
  });

  it.each([
    ["password", "UPDATE identity.credentials SET password_hash = $2 WHERE user_id = $1", [fakeHash(WRONG)], "PASSWORD_INCORRECT"],
    ["authenticator", "UPDATE identity.authenticators SET confirmed_at = confirmed_at + interval '1 second' WHERE user_id = $1", [], "CODE_REQUIRED"],
  ])("refuses a %s changed between compare and confirm", async (_what, change, values, code) => {
    const { ceo, token } = await signedInCeo();
    between = () => h.owner(change, [ceo.userId, ...values]);
    const answer = told(await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }));
    between = undefined;
    expect(answer).toMatchObject({ status: 403, code });
  });
});

describe("identity.ceoReentry: who may call it", () => {
  it.each([
    ["is no longer a CEO", "UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1"],
    ["is archived", "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1"],
  ])("refuses at confirm a person who %s since the comparison", async (_what, change) => {
    const { ceo, token } = await signedInCeo();
    // A company keeps one active CEO, by the database's own rule.
    await h.user(ceo.companyId, "ceo", { enrolled: true });
    between = () => h.owner(change, [ceo.userId]);
    const answer = told(await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }));
    between = undefined;
    expect(answer).toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("takes only a proof it made, in the request that made it", async () => {
    const { ceo } = await signedInCeo();
    const other = await h.user(ceo.companyId, "ceo", { enrolled: true });
    const context = userContext(ceo);
    const prepared = await prepareAs(context);
    const proof = await prepared.compare(fakeRequest().req, { currentPassword: PASSWORD, code: freshCode(ceo) });
    for (const [under, given] of [[userContext(other), proof], [userContext(ceo), proof], [context, {}], [context, { ...proof }]] as const) {
      await expect(confirmAs(under, given)).rejects.toThrow("not a proof made in this request");
    }
    // Not used up by a confirmation: a writing unit may be run again.
    await confirmAs(context, proof);
    await confirmAs(context, proof);
  });

  it("refuses a proof kept from an earlier request of the same CEO", async () => {
    const { ceo, token } = await signedInCeo();
    await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) }).expect(200);
    replayed = seen!.proof;
    const answer = await act(token, { currentPassword: PASSWORD, code: freshCode(ceo) });
    replayed = undefined;
    expect(told(answer)).toMatchObject({ status: 500, code: "INTERNAL_ERROR" });
  });

  it("refuses a PM, a worker, a system context and caused work, and the unit cannot commit", async () => {
    const companyId = await h.company();
    const ceo = await h.user(companyId, "ceo", { enrolled: true });
    const pm = await h.user(companyId, "pm", { enrolled: true });
    const worker = await h.user(companyId, "worker");
    const system = createSystemContext(companyId, "identity-cli");
    // Only system work can carry causation: a user context with it cannot be made.
    const caused = createExecutionContext({
      companyId: toCompanyId(companyId),
      actor: system.actor,
      causation: { eventId: randomUUID(), humanActorId: ceo.userId },
    });
    for (const context of [userContext(pm), userContext(worker), system, caused]) {
      for (const use of [
        (uow: Parameters<CeoReentry["prepare"]>[0]) => port.prepare(uow),
        (uow: Parameters<CeoReentry["prepare"]>[0]) => port.confirm(uow, {}),
      ]) {
        let caught: unknown;
        const unit = probeDeps.runInTransaction(context, async (uow) => {
          await use(uow).catch((error: unknown) => (caught = error));
        });
        await expect(unit).rejects.toThrow();
        expect((caught as Error).name).toBe("HumanActorRequiredError");
      }
    }
    for (const person of [ceo, pm, worker]) expect(await reentryCount(person)).toBe(0);
  });

  it("refuses a context that says CEO for someone who is not an active one", async () => {
    const pm = await h.user(await h.company(), "pm", { enrolled: true });
    await expect(prepareAs(userContext(pm, "ceo"))).rejects.toMatchObject({ status: 403 });
  });
});

describe("identity.ceoReentry: the password queue", () => {
  it("lets a client that has gone leave, counting nothing and comparing nothing", async () => {
    const { ceo } = await signedInCeo();
    const prepared = await prepareAs(userContext(ceo));
    const engine = holdEngine();
    const before = compares;
    const running = prepared.compare(fakeRequest().req, { currentPassword: PASSWORD, code: freshCode(ceo) });
    await engine.reached;
    const second = fakeRequest();
    const waiting = prepared.compare(second.req, { currentPassword: PASSWORD, code: "000000" });
    const refused = expect(waiting).rejects.toBeInstanceOf(ClientGoneError);
    // Lets the second request join the queue, so it leaves from there.
    await new Promise(setImmediate);
    second.close();
    await refused;
    engine.release();
    await running;
    expect(compares).toBe(before + 1);
    expect(await reentryCount(ceo)).toBe(0);
  });

  it("answers a full queue as Identity's routes do", async () => {
    const { ceo, token } = await signedInCeo();
    const prepared = await prepareAs(userContext(ceo));
    const engine = holdEngine();
    const running = prepared.compare(fakeRequest().req, { currentPassword: PASSWORD, code: freshCode(ceo) });
    await engine.reached;
    const queued = Array.from({ length: 20 }, () => fakeRequest());
    const waiting = queued.map(({ req }) => prepared.compare(req, { currentPassword: PASSWORD, code: "000000" }));
    const ended = Promise.allSettled(waiting);
    await expect(prepared.compare(fakeRequest().req, { currentPassword: PASSWORD, code: "000000" })).rejects.toBeInstanceOf(
      ServiceBusyError,
    );
    const full = told(await act(token, { currentPassword: PASSWORD, code: "000000" }));
    expect(full).toMatchObject({ status: 503, code: "SERVICE_BUSY", retryAfter: true });
    expect(told(await createCeo(token, { currentPassword: PASSWORD, code: "000000" }))).toEqual(full);
    for (const one of queued) one.close();
    expect((await ended).every((one) => one.status === "rejected")).toBe(true);
    engine.release();
    await running;
    expect(await reentryCount(ceo)).toBe(0);
  });
});

describe("identity.ceoReentry: at start-up", () => {
  const start = (modules: ModuleRegistration[]) => () =>
    buildRegistries({
      modules,
      process: "worker",
      pool: pools.worker,
      logger: createLogger({ service: "worker", level: "fatal" }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      appOrigin: ORIGIN,
      emailTransport: noProviderEmailTransport,
    });

  it("is refused without a module that requires it, and missed when one does without the option", () => {
    expect(start([identity(), tenantModule])).toThrow("identity.ceoReentry");
    expect(start([createIdentityModule(), tenantModule, probe])).toThrow("identity.ceoReentry");
  });

  it("starts the worker, which creates the binding", () => {
    expect(start([identity(), tenantModule, { name: "probe", requiresPorts: [ceoReentryPort] }])).not.toThrow();
  });
});
