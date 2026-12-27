import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  readTestDatabaseInputs,
  type ModuleRegistration,
  type OutgoingEmail,
  type TestPools,
} from "../../platform/testing/index";
import { tenantModule } from "../tenant";
import { newToken } from "./application/context";
import { totpCode, totpStep } from "./domain/totp";
import { createIdentityModule } from "./index";
import { fakeHash, identityHarness, PASSWORD } from "./use-case-harness.test";

// The routes of §6 over HTTP, on the registration the API builds and as ledger_app.

const ORIGIN = "http://localhost:5000";
const key = randomBytes(32);
const h = identityHarness({ twoFactorKeys: [{ id: "k1", key }] });

let pools: TestPools;
let app: ReturnType<typeof createApiApp>;
/** The same app, on a clock five minutes on. */
let later: ReturnType<typeof createApiApp>;
/** An app whose WARN lines are kept. */
let listened: ReturnType<typeof createApiApp>;
const warned: string[] = [];
const LATER_MS = 5 * 60_000;
const sent: OutgoingEmail[] = [];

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
  const quiet = createLogger({ service: "api", level: "fatal" });
  const build = (identity: ModuleRegistration, logger = quiet) => buildRegistries({
    modules: [identity, tenantModule],
    process: "api",
    pool: pools.app,
    logger,
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    passwordEngine: {
      threads: 1,
      hashMs: 10,
      hash: async (password) => fakeHash(password),
      compare: async (password, hash) => fakeHash(password) === hash,
    },
    appOrigin: ORIGIN,
    emailTransport: { send: async (message) => void sent.push(message) },
  });
  const appOn = (identity: ModuleRegistration, logger = quiet) =>
    createApiApp({ config, logger, db: pools.app, auth, registries: build(identity, logger) });
  app = appOn(createIdentityModule());
  later = appOn(createIdentityModule({ clock: () => new Date(Date.now() + LATER_MS) }));
  listened = appOn(
    createIdentityModule(),
    createLogger({ service: "api", level: "warn", destination: { write: (line) => void warned.push(line) } }),
  );
});
afterAll(async () => {
  await pools.end();
});

type Person = Awaited<ReturnType<typeof h.user>>;

const post = (path: string, body?: object, origin: string | null = ORIGIN) => {
  const call = supertest(app).post(`/api/v1/auth${path}`);
  if (origin !== null) call.set("Origin", origin);
  return body === undefined ? call : call.send(body);
};
/** `later` asks for the next code: one that signed the person in is not accepted again. */
const appCode = (person: Person, later = 0) =>
  totpCode(person.secret, totpStep(new Date()) + later, (secret, data) =>
    createHmac("sha1", secret).update(data).digest(),
  );
const cookies = (response: { headers: Record<string, unknown> }) =>
  (response.headers["set-cookie"] as string[] | undefined) ?? [];
const cookieOf = (response: { headers: Record<string, unknown> }) => cookies(response)[0]!.split(";")[0]!;
const CLEARED = "ledger_refresh=; Max-Age=0; Path=/api/v1/auth/refresh; HttpOnly; Secure; SameSite=Strict";

/** Signs a person in as they would: by an e-mailed code for a worker, the app for the others. */
async function signIn(person: Person) {
  const first = await post("/login", { email: person.email, password: PASSWORD }).expect(200);
  const last = sent.at(-1);
  const code = person.role === "worker" && last?.kind === "sign_in_code" ? last.code : appCode(person);
  const second = await post("/login/code", { challenge: first.body.data.challenge, code }).expect(200);
  return { token: second.body.data.accessToken as string, cookie: cookieOf(second), answer: second };
}

const as = (token: string) => ({
  get: (path: string) => supertest(app).get(`/api/v1/auth${path}`).set("Authorization", `Bearer ${token}`),
  post: (path: string, body?: object) => {
    const call = supertest(app).post(`/api/v1/auth${path}`).set("Authorization", `Bearer ${token}`);
    return body === undefined ? call : call.send(body);
  },
});

const enrolled = async (companyId: string, role: "ceo" | "pm") => h.user(companyId, role, { enrolled: true });

/** A company with a CEO who is signed in. */
async function signedInCeo() {
  const companyId = await h.company();
  const ceo = await enrolled(companyId, "ceo");
  return { companyId, ceo, ...(await signIn(ceo)) };
}

const CEO_ONLY: readonly (readonly ["get" | "post", string])[] = [
  ["get", "/users"],
  ["post", "/users"],
  ["get", "/users/:id"],
  ["post", "/users/:id/role"],
  ["post", "/users/:id/deactivate"],
  ["get", "/users/:id/reactivation"],
  ["post", "/users/:id/reactivate"],
  ["post", "/users/:id/two-factor/reset"],
  ["post", "/users/:id/sessions/revoke"],
  ["post", "/users/:id/invitation"],
];
const APP_ONLY = ["/me/two-factor/replace", "/me/two-factor/replace/confirm", "/me/two-factor/recovery-codes"];
const PUBLIC_REQUIRED = [
  "/login",
  "/login/code",
  "/login/code/resend",
  "/two-factor/setup",
  "/two-factor/setup/confirm",
  "/refresh",
  "/refresh/logout",
];

describe("the role of a signed-in route (§6.3)", () => {
  it("refuses the wrong role before it looks at the path or the body", async () => {
    const companyId = await h.company();
    const pm = await signIn(await enrolled(companyId, "pm"));
    const worker = await signIn(await h.user(companyId, "worker"));
    for (const [method, path] of CEO_ONLY) {
      for (const person of [pm, worker]) {
        const call = as(person.token)[method](path.replace(":id", "not-a-uuid"), { nonsense: true });
        expect([path, (await call).status]).toEqual([path, 403]);
      }
    }
    for (const path of APP_ONLY) {
      expect([path, (await as(worker.token).post(path, { nonsense: true })).status]).toEqual([path, 403]);
    }
  });

  it("needs a token, and answers HEAD and an unknown path as not found", async () => {
    await supertest(app).get("/api/v1/auth/me").expect(401);
    const { token } = await signedInCeo();
    await supertest(app).head("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(404);
    await as(token).get("/nothing").expect(404);
  });

  it("answers a user id that is none as not found, for a CEO", async () => {
    const { token } = await signedInCeo();
    for (const [method, path] of CEO_ONLY.filter(([, path]) => path.includes(":id"))) {
      const call = as(token)[method](path.replace(":id", "not-a-uuid"), { role: "pm" });
      expect([path, (await call).status]).toEqual([path, 404]);
    }
  });
});

describe("the public routes", () => {
  it("require the application's origin, and the reset routes refuse only another", async () => {
    for (const path of PUBLIC_REQUIRED) {
      expect([path, (await post(path, {}, null)).status]).toEqual([path, 403]);
      expect([path, (await post(path, {}, "https://elsewhere.test")).status]).toEqual([path, 403]);
    }
    for (const path of ["/password-reset", "/password-reset/confirm"]) {
      expect([path, (await post(path, {}, "https://elsewhere.test")).status]).toEqual([path, 403]);
      expect([path, (await post(path, {}, null)).status]).toEqual([path, 400]);
    }
  });

  it("answer a body of the wrong shape with fixed sentences and no value", async () => {
    const sentence = "Send the request details as JSON.";
    for (const call of [post("/login"), post("/login", {}), post("/login/code", {})]) {
      expect((await call.expect(400)).body.error.details).toEqual({ body: [sentence] });
    }
    const unknown = await post("/login", { email: "a@b.test", password: PASSWORD, extra: "value-1" }).expect(400);
    expect(unknown.body.error.details).toEqual({ body: ["The request contains a field that is not allowed."] });
    const long = await post("/login", { email: "a@b.test", password: "p".repeat(257) }).expect(400);
    expect(long.body.error.details).toEqual({ password: ["This password is too long."] });
    const bad = await post("/login", { email: "value-2", password: PASSWORD }).expect(400);
    expect(bad.body.error.details).toEqual({ email: ["Enter a valid email address."] });
    for (const body of [{ challenge: "c" }, { challenge: "c", code: "1", recoveryCode: "2" }]) {
      expect((await post("/login/code", body).expect(400)).body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("answer a reset request the same for an address with no account", async () => {
    const response = await post("/password-reset", { email: `${randomUUID()}@example.test` }, null).expect(202);
    expect(response.body).toEqual({ data: { message: "If the address has an account, a link will be sent." } });
  });

  it("sign in by the two steps, the refresh token only ever in the cookie", async () => {
    const { answer, ceo, companyId } = await signedInCeo();
    expect(answer.body).toEqual({
      data: {
        accessToken: expect.any(String),
        expiresIn: 900,
        user: { userId: ceo.userId, companyId, role: "ceo", displayName: "Ada" },
      },
    });
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(cookies(answer)).toEqual([
      expect.stringMatching(
        /^ledger_refresh=[^;]+; Max-Age=\d+; Path=\/api\/v1\/auth\/refresh; HttpOnly; Secure; SameSite=Strict$/,
      ),
    ]);
  });

  it("refresh, and clear the cookie only when the session has ended", async () => {
    const { cookie } = await signedInCeo();
    const next = await post("/refresh").set("Cookie", cookie).expect(200);
    expect(next.body.data).not.toHaveProperty("refresh");
    expect(cookieOf(next)).not.toBe(cookie);
    const superseded = await post("/refresh").set("Cookie", cookie).expect(409);
    expect(superseded.body.error.code).toBe("REFRESH_SUPERSEDED");
    expect(cookies(superseded)).toEqual([]);

    const out = await post("/refresh/logout").set("Cookie", cookieOf(next)).expect(204);
    expect(cookies(out)).toEqual([CLEARED]);
    const ended = await post("/refresh").set("Cookie", cookieOf(next)).expect(401);
    expect(ended.body.error).toMatchObject({
      code: "UNAUTHENTICATED",
      message: "Your session has ended. Sign in again.",
    });
    expect(cookies(ended)).toEqual([CLEARED]);
    expect(cookies(await post("/refresh/logout").expect(204))).toEqual([CLEARED]);
  });

  it("say when to try again, where the specification does", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await post("/login", { email: worker.email, password: "wrong password here" }).expect(401);
    }
    const blocked = await post("/login", { email: worker.email, password: PASSWORD }).expect(429);
    expect(blocked.body.error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(blocked.headers["retry-after"]).toBe("900");
  });
});

describe("the module's clock (§4.13)", () => {
  it("decides which code is the current one", async () => {
    const ceo = await enrolled(await h.company(), "ceo");
    const first = await supertest(later)
      .post("/api/v1/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: ceo.email, password: PASSWORD })
      .expect(200);
    const submit = (code: string) =>
      supertest(later)
        .post("/api/v1/auth/login/code")
        .set("Origin", ORIGIN)
        .send({ challenge: first.body.data.challenge, code });
    await submit(appCode(ceo)).expect(403);
    await submit(appCode(ceo, LATER_MS / 30_000)).expect(200);
  });
});

const newSecret = (base32: string) => {
  const bits = [...base32].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"));
  return Buffer.from(bits.join("").match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
};

async function linkToken(person: Person, purpose: "reset" | "two_factor"): Promise<string> {
  const { token, hash } = newToken(person.companyId);
  await h.inUnit(person.companyId, (uow) =>
    h.deps().links.insertLinkToken(uow, {
      userId: person.userId,
      purpose,
      tokenHash: hash,
      addressHash: createHash("sha256").update(person.email).digest(),
    }),
  );
  return token.reveal();
}

describe("the success answers not shown above (§6.2)", () => {
  it("send a site worker another code", async () => {
    const worker = await h.user(await h.company(), "worker");
    const first = await post("/login", { email: worker.email, password: PASSWORD }).expect(200);
    await h.owner(
      "UPDATE identity.credentials SET email_code_last_send_at = now() - interval '2 minutes' WHERE user_id = $1",
      [worker.userId],
    );
    const again = await post("/login/code/resend", { challenge: first.body.data.challenge }).expect(200);
    expect(again.body).toEqual({ data: { next: "email_code", challenge: expect.any(String) } });
    expect(again.body.data.challenge).not.toBe(first.body.data.challenge);
  });

  it("set up an authenticator, sign in and give the ten codes once", async () => {
    const ceo = await h.user(await h.company(), "ceo");
    const setupToken = await linkToken(ceo, "two_factor");
    const shown = await post("/two-factor/setup", { setupToken, password: PASSWORD }).expect(200);
    expect(shown.body).toEqual({ data: { secret: expect.any(String), otpauthUri: expect.any(String) } });
    const code = appCode({ ...ceo, secret: newSecret(shown.body.data.secret) });
    const done = await post("/two-factor/setup/confirm", { setupToken, password: PASSWORD, code }).expect(200);
    expect(Object.keys(done.body.data).sort()).toEqual(["accessToken", "expiresIn", "recoveryCodes", "user"]);
    expect(done.body.data.recoveryCodes).toHaveLength(10);
    expect(cookies(done)).toHaveLength(1);
    expect(JSON.stringify(done.body)).not.toContain(cookieOf(done).split("=")[1]);
  });

  it("set a password by a link: 204, or the next step for a role with no authenticator yet", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const done = await post("/password-reset/confirm", {
      token: await linkToken(worker, "reset"),
      password: "a brand new password",
    }).expect(204);
    expect(cookies(done)).toEqual([]);
    const pm = await h.user(companyId, "pm");
    const next = await post("/password-reset/confirm", {
      token: await linkToken(pm, "reset"),
      password: "a brand new password",
    }).expect(200);
    expect(next.body).toEqual({ data: { next: "two_factor_setup", setupToken: expect.any(String) } });
  });

  it.each([{}, { password: "" }, { password: 7 }])("answer %o at a set password with the rule's sentence", async (given) => {
    const response = await post("/password-reset/confirm", { token: "t", ...given }).expect(400);
    expect(response.body.error.details).toEqual({ password: ["Enter a password of at least 12 characters."] });
  });

  it("replace an authenticator, then make new recovery codes", async () => {
    const { token, ceo } = await signedInCeo();
    const shown = await as(token)
      .post("/me/two-factor/replace", { currentPassword: PASSWORD, code: appCode(ceo, 1) })
      .expect(200);
    expect(shown.body).toEqual({ data: { secret: expect.any(String), otpauthUri: expect.any(String) } });
    const replaced = { ...ceo, secret: newSecret(shown.body.data.secret) };
    const done = await as(token).post("/me/two-factor/replace/confirm", { code: appCode(replaced) }).expect(200);
    expect(Object.keys(done.body.data)).toEqual(["recoveryCodes"]);
    expect(done.body.data.recoveryCodes).toHaveLength(10);
    const fresh = await as(token)
      .post("/me/two-factor/recovery-codes", { currentPassword: PASSWORD, code: appCode(replaced, 1) })
      .expect(200);
    expect(fresh.body.data.recoveryCodes).toHaveLength(10);
    expect(fresh.body.data.recoveryCodes).not.toEqual(done.body.data.recoveryCodes);
  });

  it("reset a project manager's two-factor sign-in", async () => {
    const { token, ceo, companyId } = await signedInCeo();
    const pm = await enrolled(companyId, "pm");
    await as(token)
      .post(`/users/${pm.userId}/two-factor/reset`, { currentPassword: PASSWORD, code: appCode(ceo, 1) })
      .expect(204);
  });
});

describe("the public routes and the router", () => {
  it("are built on one set of dependencies: one log limit between them", async () => {
    const companyId = await h.company();
    const ceo = await enrolled(companyId, "ceo");
    const call = (path: string) => supertest(listened).post(`/api/v1/auth${path}`).set("Origin", ORIGIN);
    // The public route writes the line once.
    const address = `${randomUUID()}@example.test`;
    await call("/password-reset").send({ email: address }).expect(202);
    await call("/password-reset").send({ email: address }).expect(202);
    // The router's refusal of the same kind, inside the minute, is then counted and not written.
    const first = await call("/login").send({ email: ceo.email, password: PASSWORD }).expect(200);
    const signedIn = await call("/login/code")
      .send({ challenge: first.body.data.challenge, code: appCode(ceo) })
      .expect(200);
    const bearer = `Bearer ${signedIn.body.data.accessToken as string}`;
    const made = await call("/users")
      .set("Authorization", bearer)
      .send({ displayName: "Bo", email: `${randomUUID()}@example.test`, role: "worker" })
      .expect(201);
    await call(`/users/${made.body.data.userId}/invitation`).set("Authorization", bearer).expect(429);
    expect(warned.filter((line) => line.includes("link_limit_reached"))).toHaveLength(1);
  });
});

describe("the CEO's routes", () => {
  it("make, show, change, archive and reactivate a user", async () => {
    const { token, ceo } = await signedInCeo();
    const address = `${randomUUID()}@example.test`;
    const made = await as(token).post("/users", { displayName: "Bo", email: address, role: "worker" }).expect(201);
    const { userId } = made.body.data;
    expect(made.body.data).toEqual({
      userId,
      displayName: "Bo",
      email: address,
      role: "worker",
      status: "invited",
      createdAt: expect.any(String),
      activatedAt: null,
      deactivatedAt: null,
      twoFactorEnabled: false,
      canReactivate: false,
    });
    const shown = await as(token).get(`/users/${userId}`).expect(200);
    expect(shown.body.data).toEqual({ ...made.body.data, addressHistory: [] });
    const list = await as(token).get("/users?limit=10").expect(200);
    expect(list.body.data.map((user: { userId: string }) => user.userId).sort()).toEqual([ceo.userId, userId].sort());
    expect(list.body.pagination).toBeDefined();
    const again = await as(token).post(`/users/${userId}/invitation`).expect(429);
    expect(again.body.error.code).toBe("INVITATION_LIMIT");
    expect(Number(again.headers["retry-after"])).toBeGreaterThan(0);

    const changed = await as(token)
      .post(`/users/${userId}/role`, { role: "pm", currentPassword: PASSWORD, code: appCode(ceo, 1) })
      .expect(200);
    expect(changed.body.data).toMatchObject({ userId, role: "pm" });
    await as(token).post(`/users/${userId}/sessions/revoke`).expect(204);
    const cancelled = await as(token).post(`/users/${userId}/deactivate`).expect(200);
    expect(cancelled.body.data).toMatchObject({ userId, status: "deactivated", canReactivate: false });
  });

  it("archive a user who had signed in, show the check and reactivate them", async () => {
    const { token, ceo, companyId } = await signedInCeo();
    const { userId } = await h.user(companyId, "pm");
    const archived = await as(token).post(`/users/${userId}/deactivate`).expect(200);
    expect(archived.body.data).toMatchObject({ userId, status: "deactivated", canReactivate: true });
    const check = await as(token).get(`/users/${userId}/reactivation`).expect(200);
    expect(check.body.data).toMatchObject({ role: "pm", work: { available: false } });
    const back = await as(token)
      .post(`/users/${userId}/reactivate`, { role: "worker", currentPassword: PASSWORD, code: appCode(ceo, 1) })
      .expect(200);
    expect(back.body.data).toMatchObject({ userId, role: "worker", status: "invited" });
  });

  it("answer the refusals of §6.4", async () => {
    const { token, ceo } = await signedInCeo();
    const own = await as(token).post("/users", { displayName: "Bo", email: ceo.email, role: "pm" }).expect(409);
    expect(own.body.error.code).toBe("ADDRESS_IN_USE");
    const needed = await as(token).post(`/users/${ceo.userId}/two-factor/reset`, {}).expect(403);
    expect(needed.body.error.code).toBe("OPERATOR_ONLY");
    const last = await as(token).post(`/users/${ceo.userId}/deactivate`, {}).expect(409);
    expect(last.body.error.code).toBe("LAST_ACTIVE_CEO");
    await as(token).get(`/users/${randomUUID()}`).expect(404);
  });

  it("refuses a body of another type at deactivate, which would read as none", async () => {
    const { token, companyId } = await signedInCeo();
    const worker = await h.user(companyId, "worker");
    await as(token).post(`/users/${worker.userId}/deactivate`).set("Content-Type", "text/plain").send("x").expect(400);
  });

  it.each(["role", "deactivate"] as const)("answers a CEO's own %s with the account as they left it", async (change) => {
    const { token, ceo, companyId } = await signedInCeo();
    await enrolled(companyId, "ceo");
    const proof = { currentPassword: PASSWORD, code: appCode(ceo, 1) };
    const body = change === "role" ? { role: "pm", ...proof } : proof;
    const response = await as(token).post(`/users/${ceo.userId}/${change}`, body).expect(200);
    expect(response.body.data).toMatchObject(
      change === "role" ? { userId: ceo.userId, role: "pm" } : { userId: ceo.userId, status: "deactivated" },
    );
  });
});

describe("a signed-in person's own routes", () => {
  it("show who they are and end their sessions", async () => {
    const companyId = await h.company();
    const worker = await h.user(companyId, "worker");
    const { token, cookie } = await signIn(worker);
    const me = await as(token).get("/me").expect(200);
    expect(me.body.data).toEqual({
      userId: worker.userId,
      companyId,
      role: "worker",
      displayName: "Ada",
      twoFactorEnabled: false,
    });
    const two = await as(token).get("/me/two-factor").expect(200);
    expect(two.body.data).toEqual({ enabled: false, required: false, recoveryCodesLeft: 0 });
    const revoked = await as(token).post("/sessions/revoke-all").expect(204);
    expect(cookies(revoked)).toEqual([CLEARED]);
    await as(token).get("/me").expect(401);
    await post("/refresh").set("Cookie", cookie).expect(401);
  });

  it("need the password for new recovery codes, and replace the authenticator", async () => {
    const { token, ceo } = await signedInCeo();
    const missing = await as(token).post("/me/two-factor/recovery-codes", {}).expect(403);
    expect(missing.body.error.code).toBe("PASSWORD_REQUIRED");
    await as(token).post("/me/two-factor/recovery-codes").expect(400);
    const wrong = await as(token)
      .post("/me/two-factor/replace", { currentPassword: "wrong password here", code: appCode(ceo, 1) })
      .expect(403);
    expect(wrong.body.error.code).toBe("PASSWORD_INCORRECT");
    const none = await as(token).post("/me/two-factor/replace", { currentPassword: PASSWORD }).expect(403);
    expect(none.body.error.code).toBe("CODE_REQUIRED");
    await as(token).post("/me/two-factor/replace/confirm", {}).expect(400);
  });
});
